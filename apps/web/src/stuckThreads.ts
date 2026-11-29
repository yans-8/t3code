import { toServerClock } from "@t3tools/client-runtime/clock";
import { createStuckThreadWatch } from "@t3tools/client-runtime/personal/stuck-threads";
import type { StuckThread } from "@t3tools/client-runtime/personal/stuck-threads";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { RunId } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import type { AtomRegistry } from "effect/reactivity";
import { msg } from "gt-react";

import { getClientSettings, subscribeClientSettings } from "./hooks/useSettings";
import { m } from "./i18n/messages";
import { appAtomRegistry } from "./rpc/atomRegistry";
import { environmentThreadShells } from "./state/threads";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  notificationSoundFor,
  playNotificationSound,
  threadNotificationTag,
} from "./threadNotifications";

const watch = createStuckThreadWatch();

/** The stuck-thread set, by scoped thread key, for atom readers such as the Needs you queue. */
export const stuckThreadsAtom = watch.stuckThreadsAtom;

/** Stuck threads by scoped thread key; changes only when a thread becomes or stops being stuck. */
export const stuckThreads = {
  subscribe: (listener: () => void) => appAtomRegistry.subscribe(stuckThreadsAtom, listener),
  getSnapshot: (): ReadonlyMap<string, StuckThread> => appAtomRegistry.get(stuckThreadsAtom),
};

export function dismissStuckThread(threadKey: string, runId: RunId) {
  watch.dismiss(threadKey, runId);
}

/**
 * Finds running threads that stopped producing events. Shell updates reset the check; between
 * them a single timeout waits for the earliest thread to cross the threshold, so nothing polls.
 */
export function startStuckThreadWatch(
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
): () => void {
  return watch.start({
    registry,
    threadShellsAtom: environmentThreadShells.visibleThreadShellsAtom,
    thresholdMinutes: () => getClientSettings().stuckThreadMinutes,
    subscribeThreshold: subscribeClientSettings,
    now: (thread) => toServerClock(thread.environmentId, Date.now()),
    onBecameStuck: (thread) => announce(thread, router),
  });
}

function announce(thread: EnvironmentThreadShell, router: AnyRouter) {
  const snoozedUntil = Date.parse(thread.snoozedUntil ?? "");
  if (Number.isFinite(snoozedUntil) && snoozedUntil > Date.now()) return;
  const settings = getClientSettings();
  if (hasNotificationSound(settings.notificationMode)) {
    void playNotificationSound(
      "input",
      () => hasNotificationSound(getClientSettings().notificationMode),
      notificationSoundFor("input", settings),
    );
  }
  if (
    !hasDesktopNotifications(settings.notificationMode) ||
    (document.visibilityState === "visible" && document.hasFocus()) ||
    typeof Notification === "undefined" ||
    Notification.permission !== "granted"
  ) {
    return;
  }
  try {
    const notification = new Notification(m(msg("No progress")), {
      body: thread.title,
      tag: threadNotificationTag(thread.environmentId, thread.id),
      silent: true,
    });
    notification.addEventListener("click", () => {
      notification.close();
      window.focus();
      void window.desktopBridge?.revealWindow().catch(() => undefined);
      void router.navigate({
        to: "/$environmentId/$threadId",
        params: { environmentId: thread.environmentId, threadId: thread.id },
      });
    });
  } catch {
    // Some browsers expose Notification but reject desktop presentation.
  }
}
