import type {
  ChatAttachment,
  MessageId,
  ModelSelection,
  OrchestrationMessageContext,
  ProjectId,
  RunId,
  UploadChatAttachment,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { msg } from "gt-react-native";
import { stripAttachmentOnlyBootstrapPrompt } from "@t3tools/shared/composerContextReferences";
import {
  collectComposerInlineTokens,
  restoreTrailingTokenSpace,
} from "@t3tools/shared/composerInlineTokens";
import { markdownMathRanges } from "@t3tools/shared/markdownMath";
import { collectComposerModelMentions } from "@t3tools/client-runtime/composer-model-mentions";
import {
  makeQueuedRunEditStore,
  type QueuedRunsAtom,
} from "@t3tools/client-runtime/queued-run-edit";

import {
  moveDraftLinkPreviews,
  seedPublicLinkCards,
} from "../features/threads/personal/linkPreviewDrafts";
import { m } from "../i18n/messages";
import { referencedComposerContext, uploadedComposerContext } from "../lib/composerContext";
import { appAtomRegistry } from "./atom-registry";
import { abortComposerDraftOperations } from "./composerDraftOperations";
import { queuedEditDraftKey } from "./queued-edit-draft-key";
import { setThreadComposerError } from "./thread-composer-error";
import {
  clearComposerDraft,
  markComposerQueuedEditAttachmentRemoved,
  markComposerQueuedEditDraft,
  recoverComposerQueuedEditDraft,
  removeComposerDraftAttachment,
  setComposerDraftContext,
  setComposerDraftText,
  updateComposerDraftSettings,
} from "./use-composer-drafts";

export interface QueuedRunEdit {
  readonly modelSelection?: ModelSelection;
  readonly followsThreadSelection?: boolean;
  readonly runId: RunId;
  readonly messageId: MessageId;
  readonly originalText: string;
  /** Includes files whose chips the user deleted; read `keptQueuedEditAttachments` instead. */
  readonly existingAttachments: ReadonlyArray<ChatAttachment>;
  readonly context?: OrchestrationMessageContext;
}

const queuedRunEdits = makeQueuedRunEditStore<QueuedRunEdit>({
  registry: appAtomRegistry,
  label: "mobile-queued-run-edits",
});

export { queuedEditDraftKey } from "./queued-edit-draft-key";

export const getQueuedRunEdit = queuedRunEdits.get;

/** A paste into an edit reuses these instead of copying them, so a failed copy cannot lose one. */
export function queuedEditAttachmentIds(draftKey: string): ReadonlySet<string> {
  for (const [threadKey, edit] of Object.entries(appAtomRegistry.get(queuedRunEdits.atom))) {
    if (queuedEditDraftKey(threadKey, edit.runId) === draftKey)
      return new Set(edit.existingAttachments.map((attachment) => attachment.id));
  }
  return new Set();
}

export const isQueuedRunEditSaving = (threadKey: string): boolean =>
  appAtomRegistry.get(queuedRunEdits.savingAtom)[threadKey] === true;

/**
 * The draft a sheet opened for `requestedKey` should edit now: a queued edit's
 * draft only while that edit is still open, else the thread's own draft.
 */
export function activeComposerDraftKey(
  threadKey: string,
  requestedKey: string,
  edit: QueuedRunEdit | null,
): string {
  if (requestedKey === threadKey) return threadKey;
  return edit !== null && queuedEditDraftKey(threadKey, edit.runId) === requestedKey
    ? requestedKey
    : threadKey;
}

export function useQueuedRunEdit(threadKey: string | null): QueuedRunEdit | null {
  const edits = useAtomValue(queuedRunEdits.atom);
  return threadKey === null ? null : (edits[threadKey] ?? null);
}

function recoverQueuedEdit(threadKey: string, edit: QueuedRunEdit) {
  const draftKey = queuedEditDraftKey(threadKey, edit.runId);
  // The started message keeps its own attachments, so their chips must not follow the edit back.
  const startedContextIds = new Set(
    edit.context?.records.flatMap((record) => ("attachmentId" in record ? [record.contextId] : [])),
  );
  const recovery = recoverComposerQueuedEditDraft(draftKey, threadKey, startedContextIds);
  if (recovery === "composer") moveDraftLinkPreviews(draftKey, threadKey);
  else seedPublicLinkCards(draftKey, []);
  return recovery;
}

function exitQueuedRunEdit(threadKey: string, edit: QueuedRunEdit): void {
  const recovery = recoverQueuedEdit(threadKey, edit);
  if (recovery === "clean") return;
  setThreadComposerError(
    threadKey,
    recovery === "composer"
      ? m(msg("That message already started. Your edit is back in the composer."))
      : recovery === "separate"
        ? m(msg("That message already started. Your edit is saved separately in Unsent."))
        : m(msg("That message already started, so the edit was discarded.")),
  );
}

/** `runs` is the thread's runs; the edit ends when its run leaves the queue. */
export function beginQueuedRunEdit(
  threadKey: string,
  edit: QueuedRunEdit,
  runs: QueuedRunsAtom,
  projectId?: ProjectId,
): void {
  const previous = getQueuedRunEdit(threadKey);
  if (previous?.runId === edit.runId) return;
  if (previous) recoverQueuedEdit(threadKey, previous);
  // The composer moves off the thread draft, so a paste or pick still running for it is dropped.
  abortComposerDraftOperations(threadKey);
  const draftKey = queuedEditDraftKey(threadKey, edit.runId);
  const originalText = restoreTrailingTokenSpace(
    stripAttachmentOnlyBootstrapPrompt(edit.originalText),
    (text) => [
      ...collectComposerInlineTokens(text, { findMath: markdownMathRanges }),
      ...collectComposerModelMentions(text).filter((mention) =>
        /\s/u.test(text[mention.end] ?? ""),
      ),
    ],
  );
  clearComposerDraft(draftKey);
  setComposerDraftText(draftKey, originalText);
  if (edit.modelSelection && !edit.followsThreadSelection)
    updateComposerDraftSettings(draftKey, { modelSelection: edit.modelSelection });
  const { publicLinkCards, ...draftContext } = edit.context ?? { version: 1 as const, records: [] };
  seedPublicLinkCards(draftKey, publicLinkCards ?? []);
  setComposerDraftContext(draftKey, edit.context ? draftContext : undefined);
  markComposerQueuedEditDraft(draftKey, threadKey, projectId);
  queuedRunEdits.begin(
    threadKey,
    { ...edit, originalText },
    { runs, onRunLeftQueue: exitQueuedRunEdit },
  );
}

export function removeQueuedRunEditAttachment(threadKey: string, attachmentId: string): void {
  const edit = getQueuedRunEdit(threadKey);
  if (!edit || !edit.existingAttachments.some((attachment) => attachment.id === attachmentId))
    return;
  markComposerQueuedEditAttachmentRemoved(queuedEditDraftKey(threadKey, edit.runId));
  // Its chip goes too, or the saved message keeps a reference to an attachment it no longer has.
  removeComposerDraftAttachment(queuedEditDraftKey(threadKey, edit.runId), attachmentId);
  queuedRunEdits.update(threadKey, (edit) => ({
    ...edit,
    existingAttachments: edit.existingAttachments.filter(
      (attachment) => attachment.id !== attachmentId,
    ),
  }));
}

export function endQueuedRunEdit(
  threadKey: string,
  options?: { readonly deferAttachmentCleanup?: boolean },
): void {
  const edit = getQueuedRunEdit(threadKey);
  if (edit === null) return;
  const draftKey = queuedEditDraftKey(threadKey, edit.runId);
  seedPublicLinkCards(draftKey, []);
  clearComposerDraft(draftKey, options);
  queuedRunEdits.end(threadKey);
}

/**
 * Claims the open edit for a save; while it runs, the save's result decides the
 * edit's fate. Null when there is no edit or a save is already in flight.
 */
export const startQueuedRunEditSave = queuedRunEdits.startSave;

const attachmentIdsInContext = (context: OrchestrationMessageContext | undefined) =>
  new Set(
    context?.records.flatMap((record) => ("attachmentId" in record ? [record.attachmentId] : [])),
  );

// The composer reads the kept list on every keystroke; the edit's own text never changes.
const startedChipIds = new WeakMap<QueuedRunEdit, ReadonlySet<string>>();

/**
 * A server file that had a chip in the original text is dropped while the draft's context holds
 * no record for it, as a draft drops its own files, and kept again once such a record is back.
 * Images outlive their chips, as in a draft and on web.
 */
export function keptQueuedEditAttachments(
  edit: QueuedRunEdit,
  draftContext: OrchestrationMessageContext | undefined,
): ReadonlyArray<ChatAttachment> {
  let started = startedChipIds.get(edit);
  if (started === undefined) {
    started = attachmentIdsInContext(referencedComposerContext(edit.originalText, edit.context));
    startedChipIds.set(edit, started);
  }
  const live = attachmentIdsInContext(draftContext);
  const kept = edit.existingAttachments.filter(
    (attachment) =>
      attachment.type !== "file" || !started.has(attachment.id) || live.has(attachment.id),
  );
  // Keep the array identity while nothing is dropped so the strip sees no change.
  return kept.length === edit.existingAttachments.length ? edit.existingAttachments : kept;
}

/** Attachments replace wholesale; resend kept server attachments with uploads in composer order. */
export function resolveQueuedEditPayload(input: {
  readonly edit: QueuedRunEdit;
  readonly draftContext: OrchestrationMessageContext | undefined;
  readonly draftAttachments: ReadonlyArray<{ readonly id: string }>;
  readonly uploaded: ReadonlyArray<ChatAttachment | UploadChatAttachment>;
}): {
  readonly attachments: ReadonlyArray<ChatAttachment | UploadChatAttachment>;
  readonly context: OrchestrationMessageContext | undefined;
} {
  const attachments = [
    ...keptQueuedEditAttachments(input.edit, input.draftContext),
    ...input.uploaded,
  ];
  const rebound = uploadedComposerContext(
    input.draftContext,
    input.draftAttachments,
    input.uploaded,
  );
  const hadPublicLinkCards = (input.edit.context?.publicLinkCards?.length ?? 0) > 0;
  if (rebound === undefined) {
    // Omitting context on an edit keeps the saved copy, including any dismissed cards.
    return { attachments, context: hadPublicLinkCards ? { version: 1, records: [] } : undefined };
  }
  const liveIds = new Set(
    attachments.flatMap((attachment) =>
      "id" in attachment && attachment.id ? [attachment.id] : [],
    ),
  );
  const records = rebound.records.filter(
    (record) => !("attachmentId" in record) || liveIds.has(record.attachmentId),
  );
  return {
    attachments,
    context:
      records.length > 0 || rebound.publicLinkCards?.length || hadPublicLinkCards
        ? { ...rebound, records }
        : undefined,
  };
}
