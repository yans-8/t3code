import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/models";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  CommandId,
  SESSION_COORDINATOR_TAG,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import { msg } from "gt-react";

import { getClientSettings } from "../../hooks/useSettings";
import { m } from "../../i18n/messages";
import { refreshArchivedThreadsForEnvironment } from "../../lib/archivedThreadsState";
import { newMessageId, newThreadId } from "../../lib/utils";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readThreadShell, readThreadVisibleTurnItems } from "../../state/entities";
import { orchestrationEnvironment } from "../../state/orchestration";
import { readEnvironmentScope } from "../../state/session";
import { environmentThreadDetails, threadEnvironment } from "../../state/threads";
import { waitForAtomValue } from "../../state/waitForAtomValue";
import { DEFAULT_INTERACTION_MODE } from "../../types";
import { stackedThreadToast, toastManager } from "../ui/toast";
import { pickLaneArtifact } from "./sessionMode.logic";
import { openSessionMode } from "./sessionModeNavigation";

const starting = new Set<string>();

export async function startFreshAtlasSession(router: AnyRouter, source: ScopedThreadRef) {
  const key = scopedThreadKey(source);
  if (
    starting.has(key) ||
    !readEnvironmentScope(source.environmentId, AuthOrchestrationOperateScope)
  )
    return;
  const coordinator = readThreadShell(source);
  if (
    !coordinator ||
    coordinator.archivedAt !== null ||
    !coordinator.source.tags?.includes(SESSION_COORDINATOR_TAG) ||
    threadRuntimeIsActive(coordinator.runtime)
  ) {
    toastManager.add(
      stackedThreadToast({
        type: "warning",
        title: m(msg("Wait for the original coordinator to finish its current work.")),
      }),
    );
    return;
  }

  const { environmentId } = source;
  const target = scopeThreadRef(environmentId, newThreadId());
  const requestingRoute = router.state.location.href;
  const title = m(msg("Atlas session"));
  const { modelSelection, projectId, runtimeMode } = coordinator;
  const interactionMode = DEFAULT_INTERACTION_MODE;
  const prompt =
    getClientSettings().sessionModeStartPrompt.trim() || "Start Atlas in Session mode.";
  starting.add(key);
  const progress = toastManager.add({
    type: "loading",
    title: m(msg("Preparing a fresh Atlas session")),
    timeout: 0,
  });
  let created = false;
  try {
    const launched = await runAtomCommand(
      appAtomRegistry,
      threadEnvironment.startTurn,
      {
        environmentId,
        input: {
          threadId: target.threadId,
          modelSelection,
          runtimeMode,
          interactionMode,
          bootstrap: {
            createThread: {
              projectId,
              title,
              modelSelection,
              runtimeMode,
              interactionMode,
              branch: null,
              worktreePath: null,
              createdAt: new Date().toISOString(),
            },
          },
          message: {
            messageId: newMessageId(),
            role: "user",
            attachments: [],
            text:
              prompt +
              "\n\nLoad the current Atlas Plate. Read the existing open lanes tagged session:" +
              source.threadId +
              " so the Plate can mark work already open. T3 will move the lanes after your reply. " +
              "Publish the current Plate only. Do not start or change lanes or Atlas records. " +
              "If the live Plate is empty, start your reply with <!-- t3:plate-empty --> and say so.",
          },
        },
      },
      { reportFailure: false },
    );
    if (launched._tag === "Failure") throw squashAtomCommandFailure(launched);
    created = true;
    const atom = environmentThreadDetails.quietThreadAtom(target);
    const settled = await waitForAtomValue({
      registry: appAtomRegistry,
      atom,
      predicate: (thread) => {
        const status = thread?.projection.runs[0]?.status;
        return (
          status !== undefined &&
          status !== "queued" &&
          status !== "preparing" &&
          status !== "starting" &&
          status !== "running"
        );
      },
      timeoutMs: 5 * 60_000,
    });
    const run = appAtomRegistry.get(atom)?.projection.runs[0];
    if (
      !settled ||
      run?.status !== "completed" ||
      !pickLaneArtifact(readThreadVisibleTurnItems(target), "plate")
    ) {
      throw new Error(m(msg("The new coordinator did not publish a Plate.")));
    }
    const archived = await runAtomCommand(
      appAtomRegistry,
      orchestrationEnvironment.v2.dispatchCommand,
      {
        environmentId,
        input: {
          type: "thread.archive",
          commandId: CommandId.make(`${target.threadId}:replace-atlas-session`),
          threadId: source.threadId,
          continuationTargetThreadId: target.threadId,
          sessionReplacementRunId: run.id,
        },
      },
      { reportFailure: false },
    );
    if (archived._tag === "Failure") throw squashAtomCommandFailure(archived);
    refreshArchivedThreadsForEnvironment(environmentId);
    if (router.state.location.href === requestingRoute) await openSessionMode(router, target);
    toastManager.add(
      stackedThreadToast({
        type: "success",
        title: m(msg("Fresh Atlas session ready")),
        actionProps: {
          children: m(msg("Open session")),
          onClick: () => void openSessionMode(router, target),
        },
      }),
    );
  } catch (error) {
    toastManager.add(
      stackedThreadToast({
        type: "warning",
        title: m(msg("Could not switch to a fresh Atlas session")),
        description: thrownErrorMessage(error, m) ?? m(msg("The original session is still open.")),
        ...(created
          ? {
              actionProps: {
                children: m(msg("Open new conversation")),
                onClick: () =>
                  void router.navigate({
                    to: "/$environmentId/$threadId",
                    params: { environmentId, threadId: target.threadId },
                  }),
              },
            }
          : {}),
      }),
    );
  } finally {
    starting.delete(key);
    toastManager.close(progress);
  }
}
