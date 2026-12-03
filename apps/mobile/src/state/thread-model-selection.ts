import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type ModelSelection,
  type ThreadId,
} from "@t3tools/contracts";

import { Atom } from "effect/reactivity";
import { withSupportedResponseSpeed } from "../lib/providerOptions";
import { scopedThreadKey } from "../lib/scopedEntities";
import * as Dialog from "../components/ui/Dialog";
import { msg } from "gt-react-native";
import { m } from "../i18n/messages";
import { appAtomRegistry } from "./atom-registry";
import { activeComposerDraftKey, getQueuedRunEdit, isQueuedRunEditSaving } from "./queued-run-edit";
import { serverEnvironment } from "./server";
import { readEnvironmentScope } from "./session";
import { environmentThreadShells, threadEnvironment } from "./threads";
import {
  releaseComposerDraftModelSelection,
  updateComposerDraftSettings,
} from "./use-composer-drafts";

type ThreadModelChange = {
  readonly selection: ModelSelection;
  readonly field: "model" | "speed";
  readonly status: "saving" | "failed" | "draft";
};

export const threadModelChangeAtom = Atom.make<
  Readonly<Partial<Record<string, ThreadModelChange>>>
>({}).pipe(Atom.keepAlive, Atom.withLabel("mobile:thread-model-change"));

/** Sets an existing thread's pick on the thread, so any next turn runs on it. */
export function selectThreadModel(
  ref: {
    readonly environmentId: EnvironmentId;
    readonly threadId: ThreadId;
    readonly draftKey?: string;
  },
  value: ModelSelection,
  field?: ThreadModelChange["field"],
): void {
  const threadKey = scopedThreadKey(ref.environmentId, ref.threadId);
  const config = appAtomRegistry.get(serverEnvironment.configValueAtom(ref.environmentId));
  // Its own object, so an older reply for an equal pick cannot release this one.
  const modelSelection = { ...withSupportedResponseSpeed(value, config?.providers ?? []) };
  const draftKey = activeComposerDraftKey(
    threadKey,
    ref.draftKey ?? threadKey,
    getQueuedRunEdit(threadKey),
  );
  if (draftKey !== threadKey && isQueuedRunEditSaving(threadKey)) return;
  updateComposerDraftSettings(draftKey, { modelSelection });
  if (draftKey !== threadKey) return;
  const track = (status: ThreadModelChange["status"] | undefined) => {
    if (!field) return;
    const changes = appAtomRegistry.get(threadModelChangeAtom);
    if (status === undefined) {
      const next = { ...changes };
      delete next[threadKey];
      appAtomRegistry.set(threadModelChangeAtom, next);
    } else {
      appAtomRegistry.set(threadModelChangeAtom, {
        ...changes,
        [threadKey]: { selection: modelSelection, field, status },
      });
    }
  };
  const thread = appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref));
  if (!thread || !readEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope)) {
    track(undefined);
    return;
  }
  const supportsNextModelSelection = config?.environment.capabilities.threadNextModelSelection;
  // Older hosts can save same-account picks. An account switch stays in the draft until send.
  if (
    !supportsNextModelSelection &&
    thread.modelSelection.instanceId !== modelSelection.instanceId
  ) {
    track("draft");
    return;
  }
  track("saving");
  void runAtomCommand(
    appAtomRegistry,
    threadEnvironment.setModelSelection,
    {
      environmentId: ref.environmentId,
      input: {
        threadId: ref.threadId,
        modelSelection,
        ...(supportsNextModelSelection ? { nextMessage: true } : {}),
      },
    },
    { label: "change model", reportFailure: true, reportDefect: true },
  ).then((result) => {
    // Released on the reply, so a later change from another client shows.
    releaseComposerDraftModelSelection(threadKey, modelSelection);
    if (field) {
      if (appAtomRegistry.get(threadModelChangeAtom)[threadKey]?.selection === modelSelection)
        track(result._tag === "Success" ? undefined : "failed");
    } else if (result._tag !== "Success") {
      Dialog.alert(m(msg("Could not apply model selection")), m(msg("Try again.")));
    }
  });
}
