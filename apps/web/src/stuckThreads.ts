// @effect-diagnostics globalTimers:off globalDate:off - one client timer per watch, outside an Effect runtime.
import { toServerClock } from "@t3tools/client-runtime/clock";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import type { RunId } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import type { AtomRegistry } from "effect/reactivity";
import { msg } from "gt-react";

import { getClientSettings, subscribeClientSettings } from "./hooks/useSettings";
import { m } from "./i18n/messages";
import { environmentThreadShells } from "./state/threads";
import { scanStuckThreads, type StuckThread, stuckRunKey } from "./stuckThreads.logic";
import {
  hasDesktopNotifications,
  hasNotificationSound,
  notificationSoundFor,
  playNotificationSound,
  threadNotificationTag,
} from "./threadNotifications";

const NO_STUCK_THREADS: ReadonlyMap<string, StuckThread> = new Map();
let stuckSnapshot = NO_STUCK_THREADS;
const listeners = new Set<() => void>();
// Dismissed for the run only; the next run of the same thread can be stuck again.
const dismissedRuns = new Set<string>();
let reevaluate = () => {};

/** Stuck threads by scoped thread key; changes only when a thread becomes or stops being stuck. */
export const stuckThreads = {
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  getSnapshot: () => stuckSnapshot,
};

export function dismissStuckThread(threadKey: string, runId: RunId) {
  dismissedRuns.add(stuckRunKey(threadKey, runId));
  reevaluate();
}

function sameStuckThreads(
  left: ReadonlyMap<string, StuckThread>,
  right: ReadonlyMap<string, StuckThread>,
) {
  if (left.size !== right.size) return false;
  for (const [key, entry] of left) {
    const other = right.get(key);
    if (other?.runId !== entry.runId || other.lastEventAt !== entry.lastEventAt) return false;
  }
  return true;
}

/**
 * Finds running threads that stopped producing events. Shell updates reset the check; between
 * them a single timeout waits for the earliest thread to cross the threshold, so nothing polls.
 */
export function startStuckThreadWatch(
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  // Only a run seen crossing the threshold is announced; one already stuck when the app opens is listed.
  let pendingRunKeys: ReadonlySet<string> = new Set();

  const evaluate = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    const clientNow = Date.now();
    const scan = scanStuckThreads({
      threads: registry.get(environmentThreadShells.visibleThreadShellsAtom),
      now: (thread) => toServerClock(thread.environmentId, clientNow),
      thresholdMs: getClientSettings().stuckThreadMinutes * 60_000,
      dismissedRunKeys: dismissedRuns,
    });
    if (scan.wakeInMs !== null) timer = setTimeout(evaluate, scan.wakeInMs);
    const next = new Map<string, StuckThread>();
    for (const [key, { runId, lastEventAt, thread }] of scan.stuck) {
      next.set(key, { runId, lastEventAt });
      if (pendingRunKeys.has(stuckRunKey(key, runId))) announce(thread, router);
    }
    pendingRunKeys = scan.pendingRunKeys;
    if (sameStuckThreads(stuckSnapshot, next)) return;
    stuckSnapshot = next.size === 0 ? NO_STUCK_THREADS : next;
    for (const listener of listeners) listener();
  };

  reevaluate = evaluate;
  const unsubscribeThreads = registry.subscribe(
    environmentThreadShells.visibleThreadShellsAtom,
    evaluate,
  );
  let appliedMinutes = getClientSettings().stuckThreadMinutes;
  const unsubscribeSettings = subscribeClientSettings(() => {
    const minutes = getClientSettings().stuckThreadMinutes;
    if (minutes === appliedMinutes) return;
    appliedMinutes = minutes;
    evaluate();
  });
  evaluate();
  return () => {
    unsubscribeThreads();
    unsubscribeSettings();
    if (timer !== null) clearTimeout(timer);
    reevaluate = () => {};
  };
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
