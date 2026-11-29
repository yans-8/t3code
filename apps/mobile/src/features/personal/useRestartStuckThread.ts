import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  restartStuckRun,
  STUCK_RESTART_PROMPT,
} from "@t3tools/client-runtime/personal/stuck-threads";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { MessageId, type RunId } from "@t3tools/contracts";
import { msg } from "gt-react-native";
import { useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import { uuidv4 } from "../../lib/uuid";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadShells, threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";

/**
 * Restart on a stuck thread: stops the run, waits for it to end, then sends "continue" with the
 * thread's model, as on the Mac. Nothing is sent when the stop fails or never lands.
 */
export function useRestartStuckThread() {
  const interruptTurn = useAtomCommand(threadEnvironment.interruptTurn, { reportFailure: false });
  const startTurn = useAtomCommand(threadEnvironment.startTurn, { reportFailure: false });
  const [restartingKey, setRestartingKey] = useState<string | null>(null);

  const fail = (title: string, error?: unknown) =>
    Dialog.alert(title, errorDisplayMessage(error, m) ?? m(msg("Nothing was sent to the thread.")));

  const restart = async (thread: EnvironmentThreadShell, runId: RunId) => {
    const key = `${thread.environmentId}:${thread.id}`;
    if (restartingKey !== null) return;
    setRestartingKey(key);
    const outcome = await restartStuckRun({
      registry: appAtomRegistry,
      threadShellAtom: environmentThreadShells.threadShellAtom({
        environmentId: thread.environmentId,
        threadId: thread.id,
      }),
      runId,
      interrupt: () =>
        interruptTurn({ environmentId: thread.environmentId, input: { threadId: thread.id } }),
      sendContinue: () =>
        startTurn({
          environmentId: thread.environmentId,
          input: {
            threadId: thread.id,
            message: {
              messageId: MessageId.make(uuidv4()),
              role: "user",
              text: STUCK_RESTART_PROMPT,
              attachments: [],
            },
            modelSelection: thread.modelSelection,
            runtimeMode: thread.runtimeMode,
            interactionMode: thread.interactionMode,
            createdAt: new Date().toISOString(),
          },
        }),
    });
    if (outcome.kind === "stop-failed") fail(m(msg("Could not stop the stuck run")), outcome.error);
    else if (outcome.kind === "did-not-stop") fail(m(msg("The stuck run did not stop")));
    else if (outcome.kind === "send-failed")
      fail(m(msg("Stopped the run, but could not send continue")), outcome.error);
    setRestartingKey(null);
  };

  return { restart, restartingKey };
}
