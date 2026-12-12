import {
  OrchestrationDispatchCommandError,
  OrchestrationV2DispatchCommandError,
  ThreadId,
  type MessageId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useGT } from "gt-react";
import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import {
  composerDraftHasUserContent,
  useComposerDraftStore,
  useComposerThreadDraft,
  type ComposerThreadTarget,
} from "../../composerDraftStore";
import { newMessageId } from "~/lib/utils";
import { readAttachmentUpload, releaseDraftAttachments } from "../../lib/attachmentUploadQueue";
import { cloneComposerImageForRetry, type ComposerSendSnapshot } from "../ChatView.logic";
import { Button } from "../ui/button";
import { toastManager } from "../ui/toast";
import { serializeComposerImages } from "./composerImagePersistence";

type SavedDraftKind = "failed" | "saved";
type RetryResult = "sent" | "rejected" | "uncertain";
export type ComposerRecoveryRetry = (target: ScopedThreadRef) => Promise<RetryResult>;
const retries = new Map<string, { run: ComposerRecoveryRetry; pending: boolean }>();
export const isDefinitiveComposerSendRejection = Schema.is(
  Schema.Union([OrchestrationDispatchCommandError, OrchestrationV2DispatchCommandError]),
);

const recoveryPrefix = (thread: ScopedThreadRef) =>
  `composer-recovery:${encodeURIComponent(thread.threadId)}:`;

function recoveryRef(thread: ScopedThreadRef, kind: SavedDraftKind, id: MessageId) {
  return scopeThreadRef(
    thread.environmentId,
    ThreadId.make(`${recoveryPrefix(thread)}${kind}:${id}`),
  );
}

export function retainFailedComposerSend(
  thread: ScopedThreadRef,
  messageId: MessageId,
  snapshot: ComposerSendSnapshot,
  retry?: ComposerRecoveryRetry,
) {
  const target = recoveryRef(thread, "failed", messageId);
  if (retry) retries.set(scopedThreadKey(target), { run: retry, pending: false });
  const store = useComposerDraftStore.getState();
  const images = snapshot.images.map(cloneComposerImageForRetry);
  const files = snapshot.files.map((file) => {
    const upload = readAttachmentUpload(file.id);
    return upload?.status === "ready" && upload.environmentId === thread.environmentId
      ? {
          ...file,
          uploadedAttachmentId: upload.attachmentId,
          uploadEnvironmentId: upload.environmentId,
        }
      : file;
  });
  store.retainComposerContent(target, {
    prompt: snapshot.draftText,
    images,
    files,
    terminalContexts: snapshot.terminalContexts,
    previewAnnotations: snapshot.previewAnnotations,
    reviewComments: snapshot.reviewComments,
    threadContexts: snapshot.threadContexts,
    environmentContexts: snapshot.environmentContexts,
    replyTo: snapshot.replyTo,
  });
  persistRecoveryImages(target);
}

function persistRecoveryImages(target: ScopedThreadRef) {
  const store = useComposerDraftStore.getState();
  const draft = store.getComposerDraft(target);
  if (!draft || draft.images.length === 0) return;
  const { images, persistedAttachments } = draft;
  void serializeComposerImages(images, persistedAttachments).then((attachments) =>
    store.appendPersistedAttachments(target, images, attachments),
  );
}

export function useRecoverableComposerDrafts(thread: ScopedThreadRef) {
  const prefix = `${thread.environmentId}:${recoveryPrefix(thread)}`;
  return useComposerDraftStore(
    useShallow((state) =>
      Object.keys(state.draftsByThreadKey).filter((key) => key.startsWith(prefix)),
    ),
  );
}

function recoverableComposerDraftInfo(thread: ScopedThreadRef, key: string) {
  const localId = key.slice(thread.environmentId.length + 1);
  return {
    ref: scopeThreadRef(thread.environmentId, ThreadId.make(localId)),
    failed: localId.startsWith(`${recoveryPrefix(thread)}failed:`),
  };
}

export function useFailedComposerRecovery(thread: ScopedThreadRef, keys: ReadonlyArray<string>) {
  const prefix = `${thread.environmentId}:${recoveryPrefix(thread)}failed:`;
  const key = keys.findLast((key) => key.startsWith(prefix));
  const preview = useComposerDraftStore((state) => {
    const draft = key === undefined ? undefined : state.draftsByThreadKey[key];
    return draft?.prompt.trim() || draft?.images[0]?.name || draft?.files[0]?.name;
  });
  if (key === undefined) return null;
  return { key, ref: recoverableComposerDraftInfo(thread, key).ref, preview };
}

export function restoreRecoverableComposerDraft(
  thread: ScopedThreadRef,
  target: ComposerThreadTarget,
  saved: ScopedThreadRef,
) {
  const store = useComposerDraftStore.getState();
  if (!composerDraftHasUserContent(store.getComposerDraft(saved))) return null;
  const recoveryKey = scopedThreadKey(saved);
  if (retries.get(recoveryKey)?.pending) return null;
  retries.delete(recoveryKey);
  if (composerDraftHasUserContent(store.getComposerDraft(target))) {
    const alternate = recoveryRef(thread, "saved", newMessageId());
    store.moveComposerContent(target, alternate);
    persistRecoveryImages(alternate);
  }
  store.moveComposerContent(saved, target);
  return store.getComposerDraft(target);
}

export function ComposerRecoveryNotice({
  thread,
  recoveryKey,
  disabled,
  onRestore,
}: {
  thread: ScopedThreadRef;
  recoveryKey: string;
  disabled: boolean;
  onRestore: (target: ScopedThreadRef) => void;
}) {
  const gt = useGT();
  const { ref, failed } = recoverableComposerDraftInfo(thread, recoveryKey);
  const draft = useComposerThreadDraft(ref);
  const preview = draft.prompt.trim() || draft.images[0]?.name || draft.files[0]?.name;
  const [retryState, setRetryState] = useState<"idle" | "pending" | "uncertain">("idle");
  const retry = retries.get(recoveryKey);
  const onRetry = async () => {
    const current = retries.get(recoveryKey);
    if (!current || current.pending) return;
    current.pending = true;
    setRetryState("pending");
    const result = await current.run(ref);
    current.pending = false;
    if (result === "sent") {
      retries.delete(recoveryKey);
      releaseDraftAttachments([...draft.images, ...draft.files]);
      for (const image of draft.images) {
        if (image.previewUrl.startsWith("blob:")) URL.revokeObjectURL(image.previewUrl);
      }
      useComposerDraftStore.getState().clearComposerContent(ref);
      return;
    }
    if (result === "uncertain") retries.delete(recoveryKey);
    setRetryState(result === "uncertain" ? "uncertain" : "idle");
    toastManager.add({
      type: "error",
      title: result === "uncertain" ? gt`Message may not have been sent` : gt`Message not sent`,
    });
  };
  return (
    <div
      className="mb-1 flex min-w-0 items-center justify-between gap-2 px-2 text-xs text-muted-foreground"
      data-chat-composer-recovery=""
    >
      {preview ? <span className="truncate">{preview}</span> : null}
      <div className="ms-auto flex shrink-0 items-center gap-1">
        <Button
          type="button"
          size="xs"
          variant={retry ? "ghost-muted" : "outline"}
          disabled={disabled || retryState === "pending"}
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => onRestore(ref)}
        >
          {failed ? gt`Restore failed message` : gt`Restore saved draft`}
        </Button>
        {retry && retryState !== "uncertain" ? (
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={disabled || retryState === "pending"}
            onPointerDown={(event) => event.preventDefault()}
            onClick={() => void onRetry()}
          >
            {retryState === "pending" ? gt`Retrying…` : gt`Retry failed message`}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
