import { RegistryContext } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { toServerClock } from "@t3tools/client-runtime/clock";
import {
  type EnvironmentThreadShell,
  threadRuntimeIsActive,
} from "@t3tools/client-runtime/state/models";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { ThreadStructureVisibleTurnItem } from "@t3tools/client-runtime/state/models";
import type { RunId } from "@t3tools/contracts";
import { msg, useGT, useMessages } from "gt-react";
import { TimerOffIcon } from "lucide-react";
import { useContext, useState, useSyncExternalStore } from "react";

import { useClientSettings } from "../hooks/useSettings";
import { useNowMinute } from "../hooks/useNowMinute";
import { m } from "../i18n/messages";
import { newMessageId } from "../lib/utils";
import { environmentThreadShells, threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { dismissStuckThread, stuckThreads } from "../stuckThreads";
import {
  minuteTickMs,
  type StuckThread,
  stuckMinutes,
  stuckThreadKey,
} from "@t3tools/client-runtime/personal/stuck-threads";
import type { ComposerBannerStackItem } from "./chat/ComposerBannerStack";
import { Button } from "./ui/button";
import { stackedThreadToast, toastManager } from "./ui/toast";

/** The prompt a restart sends; it is for the agent, so it is not translated. */
const RESTART_PROMPT = "continue";
// A stop the provider never acknowledges must not leave the restart waiting forever.
const INTERRUPT_SETTLE_TIMEOUT_MS = 60_000;

export function useStuckThread(
  thread: Pick<EnvironmentThreadShell, "environmentId" | "id"> | null,
): StuckThread | null {
  const key = thread === null ? null : stuckThreadKey(thread);
  return useSyncExternalStore(stuckThreads.subscribe, () =>
    key === null ? null : (stuckThreads.getSnapshot().get(key) ?? null),
  );
}

/** "No progress for N min", counted on the clock the sidebar already ticks. */
export function StuckForLabel(props: {
  readonly thread: Pick<EnvironmentThreadShell, "environmentId">;
  readonly stuck: StuckThread;
}) {
  const gt = useGT();
  const nowMinute = useNowMinute();
  const threshold = useClientSettings((settings) => settings.stuckThreadMinutes);
  const now = toServerClock(props.thread.environmentId, minuteTickMs(nowMinute));
  const minutes = stuckMinutes(props.stuck.lastEventAt, now, threshold);
  return <>{gt`No progress for ${{ minutes }} min`}</>;
}

type SettleOutcome = "settled" | "replaced" | "timeout";

/**
 * Interrupts a stuck run, waits until the shell shows it ended, then sends "continue" with the
 * thread's model. Nothing is sent when the interrupt fails or never lands.
 */
function useRestartStuckThread() {
  const registry = useContext(RegistryContext);
  const interruptTurn = useOrchestrationCommand(threadEnvironment.interruptTurn, {
    reportFailure: false,
  });
  const startTurn = useOrchestrationCommand(threadEnvironment.startTurn, {
    reportFailure: false,
  });
  const [restarting, setRestarting] = useState(false);

  const waitForRunToEnd = (thread: EnvironmentThreadShell, runId: RunId) =>
    new Promise<SettleOutcome>((resolve) => {
      const atom = environmentThreadShells.threadShellAtom({
        environmentId: thread.environmentId,
        threadId: thread.id,
      });
      let done = false;
      let unsubscribe = () => {};
      const timeout = setTimeout(() => finish("timeout"), INTERRUPT_SETTLE_TIMEOUT_MS);
      function finish(outcome: SettleOutcome) {
        if (done) return;
        done = true;
        clearTimeout(timeout);
        unsubscribe();
        resolve(outcome);
      }
      const check = (shell: EnvironmentThreadShell | null) => {
        if (shell === null || !threadRuntimeIsActive(shell.runtime)) finish("settled");
        else if (shell.runtime?.activeRunId !== runId) finish("replaced");
      };
      unsubscribe = registry.subscribe(atom, check, { immediate: true });
    });

  const fail = (title: string, error?: unknown) => {
    toastManager.add(
      stackedThreadToast({
        type: "error",
        title,
        description: thrownErrorMessage(error, m) ?? m(msg("Nothing was sent to the thread.")),
      }),
    );
  };

  const interruptAndContinue = async (thread: EnvironmentThreadShell, runId: RunId) => {
    const interrupted = await interruptTurn({
      environmentId: thread.environmentId,
      input: { threadId: thread.id },
    });
    if (interrupted._tag === "Failure") {
      if (!isAtomCommandInterrupted(interrupted)) {
        fail(m(msg("Could not stop the stuck run")), squashAtomCommandFailure(interrupted));
      }
      return;
    }
    const outcome = await waitForRunToEnd(thread, runId);
    if (outcome === "timeout") {
      fail(m(msg("The stuck run did not stop")));
      return;
    }
    // A queued message took over the thread, so it is moving again without a nudge.
    if (outcome === "replaced") return;
    const sent = await startTurn({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        message: { messageId: newMessageId(), role: "user", text: RESTART_PROMPT, attachments: [] },
        modelSelection: thread.modelSelection,
        runtimeMode: thread.runtimeMode,
        interactionMode: thread.interactionMode,
        createdAt: new Date().toISOString(),
      },
    });
    if (sent._tag === "Failure" && !isAtomCommandInterrupted(sent)) {
      fail(m(msg("Stopped the run, but could not send continue")), squashAtomCommandFailure(sent));
    }
  };

  const restart = async (thread: EnvironmentThreadShell, runId: RunId) => {
    if (restarting) return;
    setRestarting(true);
    await interruptAndContinue(thread, runId);
    setRestarting(false);
  };

  return { restart, restarting };
}

/** The open thread's "No progress for N min · Restart · Dismiss" notice above the composer. */
export function useStuckThreadBannerItem(
  thread: EnvironmentThreadShell | null,
  rows: readonly ThreadStructureVisibleTurnItem[],
): ComposerBannerStackItem | null {
  const stuck = useStuckThread(thread);
  const { restart, restarting } = useRestartStuckThread();
  const messages = useMessages();
  if (thread === null || stuck === null) return null;
  const recentActivity = rows
    .filter(
      ({ item }) =>
        item.runId === stuck.runId &&
        (item.type === "dynamic_tool" ||
          item.type === "command_execution" ||
          item.type === "file_change"),
    )
    .slice(-3)
    .map(({ item }) => ({
      id: item.id,
      label:
        item.title ||
        (item.type === "command_execution"
          ? item.input.split("\n")[0]?.slice(0, 160)
          : item.type === "dynamic_tool"
            ? item.toolName
            : messages(msg("File change"))),
    }));
  const label = recentActivity.at(-1)?.label;
  const time = new Date(stuck.lastEventAt).toLocaleTimeString(undefined, {
    hour: "numeric",
    minute: "2-digit",
  });
  return {
    id: `stuck-thread:${stuck.runId}`,
    variant: "warning",
    icon: <TimerOffIcon aria-hidden className="size-4" />,
    title: <StuckForLabel thread={thread} stuck={stuck} />,
    description: (
      <>
        {messages(msg`Last event at ${{ time }}`)}
        {label ? <> · {label}</> : null}.{" "}
        {messages(msg("Restart stops the run and sends continue."))}
      </>
    ),
    children: recentActivity.length > 0 && (
      <details className="mt-1">
        <summary className="cursor-pointer">{messages(msg("View activity"))}</summary>
        <ul className="my-1 list-disc ps-4">
          {recentActivity.map((entry) => (
            <li key={entry.id} className="break-words">
              {entry.label}
            </li>
          ))}
        </ul>
      </details>
    ),
    actions: (
      <Button
        size="xs"
        variant="outline"
        disabled={restarting}
        onClick={() => void restart(thread, stuck.runId)}
      >
        {restarting
          ? messages(msg({ context: "stuck thread restart in progress" })`Restarting`)
          : messages(msg({ context: "interrupt a stuck run and send continue" })`Restart`)}
      </Button>
    ),
    dismissLabel: messages(msg("Dismiss for this run")),
    onDismiss: () => dismissStuckThread(stuckThreadKey(thread), stuck.runId),
  };
}
