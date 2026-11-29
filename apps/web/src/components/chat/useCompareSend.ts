import { msg } from "gt-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type {
  EnvironmentId,
  OrchestrationMessageContext,
  RuntimeMode,
  ThreadId,
  UploadChatAttachment,
  ChatAttachment,
} from "@t3tools/contracts";
import { m } from "~/i18n/messages";
import { newMessageId, newThreadId, randomUUID } from "~/lib/utils";

import {
  compareForkRunId,
  compareTagsOf,
  compareThreadTag,
} from "@t3tools/client-runtime/personal/compare-models";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { useRightPanelStore } from "../../rightPanelStore";
import { readThreadShell, waitForThreadShell } from "../../state/entities";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { withMessageContext } from "../ChatView.logic";
import type { MultipleModelTarget } from "./chatViewSend";

export interface CompareSendInput {
  readonly environmentId: EnvironmentId;
  /** Thread A, whose turn with the same message already started. */
  readonly sourceThreadId: ThreadId;
  readonly project: EnvironmentProject;
  readonly target: MultipleModelTarget;
  readonly label: string;
  readonly attachments: ReadonlyArray<ChatAttachment | UploadChatAttachment>;
  readonly context: OrchestrationMessageContext | undefined;
  readonly titleSeed: string;
  readonly runtimeMode: RuntimeMode;
}

/**
 * Starts thread B of a comparison: a fork of A from its latest completed run (a new thread in
 * the project when A has none), on the second model with the same message. Both threads get one
 * compare tag, and B opens in A's right panel.
 */
export function useCompareSend() {
  const forkThreadFromRun = useAtomCommand(threadEnvironment.forkFromRun, {
    reportFailure: false,
  });
  const setThreadTag = useOrchestrationCommand(threadEnvironment.setTag, {
    reportFailure: false,
  });
  const startThreadTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });

  return async (input: CompareSendInput): Promise<void> => {
    const { environmentId, sourceThreadId } = input;
    const sourceRef = scopeThreadRef(environmentId, sourceThreadId);
    const source = readThreadShell(sourceRef);
    if (source === null) return;
    const fail = (error: unknown) => {
      toastManager.add(
        stackedThreadToast({
          type: "error",
          title: m(msg("Could not start the comparison with {model}", { model: input.label })),
          description: thrownErrorMessage(error, m) ?? undefined,
        }),
      );
    };
    const tag = compareThreadTag(randomUUID());
    // One live comparison per thread: an older tag would pair this thread twice.
    for (const stale of compareTagsOf(source.source.tags)) {
      await setThreadTag({
        environmentId,
        input: { threadId: sourceThreadId, tag: stale, tagged: false },
      });
    }
    const tagged = await setThreadTag({
      environmentId,
      input: { threadId: sourceThreadId, tag, tagged: true },
    });
    if (tagged._tag === "Failure") {
      fail(squashAtomCommandFailure(tagged));
      return;
    }

    const title = `${source.title} · ${input.label}`;
    const forkRunId =
      compareForkRunId(
        appAtomRegistry.get(environmentThreadDetails.quietThreadAtom(sourceRef))?.projection.runs ??
          [],
      ) ?? (source.latestRun?.status === "completed" ? source.latestRun.runId : null);
    let targetThreadId = newThreadId();
    let forked = false;
    if (forkRunId !== null) {
      const fork = await forkThreadFromRun({
        environmentId,
        input: { sourceThreadId, targetThreadId, runId: forkRunId, title },
      });
      forked =
        fork._tag === "Success" &&
        (await waitForThreadShell(scopeThreadRef(environmentId, targetThreadId)));
      if (!forked) targetThreadId = newThreadId();
    }
    const targetRef = scopeThreadRef(environmentId, targetThreadId);
    const createdAt = new Date().toISOString();
    const started = await startThreadTurn({
      environmentId,
      input: {
        threadId: targetThreadId,
        message: {
          messageId: newMessageId(),
          role: "user",
          attachments: input.attachments,
          ...withMessageContext({ text: input.target.text, context: input.context }),
        },
        modelSelection: input.target.selection,
        titleSeed: input.titleSeed,
        runtimeMode: input.runtimeMode,
        interactionMode: DEFAULT_INTERACTION_MODE,
        ...(forked
          ? {}
          : {
              bootstrap: {
                createThread: {
                  projectId: input.project.id,
                  title,
                  modelSelection: input.target.selection,
                  runtimeMode: input.runtimeMode,
                  interactionMode: DEFAULT_INTERACTION_MODE,
                  branch: source.branch,
                  worktreePath: source.worktreePath,
                  createdAt,
                },
              },
            }),
        createdAt,
      },
    });
    if (started._tag === "Failure") {
      fail(squashAtomCommandFailure(started));
      return;
    }
    if (!forked && !(await waitForThreadShell(targetRef))) return;
    // A fork copies A's tags; any other compare tag it inherited would pair it elsewhere.
    for (const stale of compareTagsOf(readThreadShell(targetRef)?.source.tags)) {
      if (stale === tag) continue;
      await setThreadTag({
        environmentId,
        input: { threadId: targetThreadId, tag: stale, tagged: false },
      });
    }
    await setThreadTag({
      environmentId,
      input: { threadId: targetThreadId, tag, tagged: true },
    });
    useRightPanelStore.getState().openThread(sourceRef, targetThreadId);
  };
}
