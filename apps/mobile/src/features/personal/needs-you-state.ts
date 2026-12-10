import { useAtomValue } from "@effect/atom-react";
import { toServerClock } from "@t3tools/client-runtime/clock";
import {
  countOtherNeedsYou,
  createNeedsYouQueueAtom,
  createNextNeedsYouSession,
  listNeedsYouThreads,
  listStillWorkingThreads,
  nextNeedsYouSnoozeWakeMs,
  type NeedsYouEntry,
  type StillWorkingEntry,
} from "@t3tools/client-runtime/personal/needs-you";
import {
  createStuckThreadWatch,
  type StuckThread,
} from "@t3tools/client-runtime/personal/stuck-threads";
import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { NavigationState } from "@react-navigation/native";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Haptics from "../../lib/appHaptics";
import { AppState } from "react-native";

import { rootNavigationRef } from "../../lib/rootNavigation";
import { appAtomRegistry } from "../../state/atom-registry";
import { mobilePreferencesAtom } from "../../state/preferences";
import { environmentThreadShells } from "../../state/threads";
import { startOpeningDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import {
  selectWorkspaceDetail,
  type WorkspaceDetail,
} from "../layout/workspace/workspace-detail-selection";
import { personalClientSettingsAtom, readPersonalClientSettings } from "./host-client-settings";
import { openThreadKeyFromState } from "./open-thread-key";
import { emailHoldsAtom } from "./email-review-holds";
import { PERSONAL_SHELL } from "./personal-shell";

export { openThreadKeyFromState } from "./open-thread-key";

export type { NeedsYouEntry } from "@t3tools/client-runtime/personal/needs-you";

/** Brief pause before auto-advancing so the user sees their approval or reply land first. */
const AUTO_ADVANCE_DELAY_MS = 350;
const CAUGHT_UP_NOTICE_MS = 2_800;
const MAX_TIMEOUT_MS = 2_147_483_647;

const stuckWatch = createStuckThreadWatch();

const snoozeWakeTickAtom = Atom.make(0).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:personal:needs-you-snooze-wake"),
);

/** Forces Needs you to re-evaluate snooze expirations right now (timer wake or pull-to-refresh). */
export function bumpNeedsYouSnoozeClock() {
  appAtomRegistry.set(snoozeWakeTickAtom, appAtomRegistry.get(snoozeWakeTickAtom) + 1);
}

/** Every thread that needs the user, oldest wait first; stuck threads included. */
export const needsYouQueueAtom = createNeedsYouQueueAtom({
  threadShellsAtom: environmentThreadShells.quietThreadShellsAtom,
  delegatedUnderParentAtom: environmentThreadShells.delegatedUnderParentAtom,
  stuckThreadsAtom: stuckWatch.stuckThreadsAtom,
  clockAtom: snoozeWakeTickAtom,
  includeCompletions: true,
  holdsAtom: emailHoldsAtom,
}).pipe(Atom.keepAlive);

export function useNeedsYouQueue(): ReadonlyArray<NeedsYouEntry> {
  return useAtomValue(needsYouQueueAtom);
}

export function useNeedsYouCount(): number {
  return useAtomValue(needsYouQueueAtom, (queue) => queue.length);
}

/** How many threads other than `currentKey` wait on the user. */
export function useNextNeedsYouCount(currentKey: string | null): number {
  return useAtomValue(needsYouQueueAtom, (queue) => countOtherNeedsYou(queue, currentKey));
}

/** Honors host client setting `showNextNeedsYouButton`, defaulting true in the personal shell. */
export function useShowNextNeedsYouButton(): boolean {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const hostValue = AsyncResult.isSuccess(preferences)
    ? preferences.value.hostClientSettings?.showNextNeedsYouButton
    : undefined;
  return typeof hostValue === "boolean" ? hostValue : PERSONAL_SHELL;
}

const EMPTY_ACTIVE_SHELLS: ReadonlyArray<EnvironmentThreadShell> = [];
let previousActiveVisibleShells: ReadonlyArray<EnvironmentThreadShell> = EMPTY_ACTIVE_SHELLS;

/**
 * Only threads with an active runtime can be stuck or keep a parent busy; filtering once keeps
 * `stuckWatch` scanning 0-5 active runs instead of every visible thread on each streaming delta.
 */
const activeVisibleThreadShellsAtom = Atom.make((get): ReadonlyArray<EnvironmentThreadShell> => {
  const next: EnvironmentThreadShell[] = [];
  for (const thread of get(environmentThreadShells.visibleThreadShellsAtom)) {
    if (threadRuntimeIsActive(thread.runtime)) next.push(thread);
  }
  if (
    next.length === previousActiveVisibleShells.length &&
    next.every((thread, index) => thread === previousActiveVisibleShells[index])
  ) {
    return previousActiveVisibleShells;
  }
  previousActiveVisibleShells = next.length === 0 ? EMPTY_ACTIVE_SHELLS : next;
  return previousActiveVisibleShells;
}).pipe(Atom.withLabel("mobile:personal:active-visible-thread-shells"));

const EMPTY_NEEDS_YOU_KEYS: ReadonlySet<string> = new Set();
let previousNeedsYouKeys: ReadonlySet<string> = EMPTY_NEEDS_YOU_KEYS;

const needsYouKeysAtom = Atom.make((get): ReadonlySet<string> => {
  const queue = get(needsYouQueueAtom);
  if (queue.length === 0) {
    previousNeedsYouKeys = EMPTY_NEEDS_YOU_KEYS;
    return EMPTY_NEEDS_YOU_KEYS;
  }
  if (
    queue.length === previousNeedsYouKeys.size &&
    queue.every((entry) => previousNeedsYouKeys.has(entry.key))
  ) {
    return previousNeedsYouKeys;
  }
  previousNeedsYouKeys = new Set(queue.map((entry) => entry.key));
  return previousNeedsYouKeys;
}).pipe(Atom.withLabel("mobile:personal:needs-you-keys"));

let previousStillWorking: ReadonlyArray<StillWorkingEntry> = [];

/** Running threads that do not need the user yet, newest first, for Needs you's second section. */
export const stillWorkingAtom = Atom.make((get): ReadonlyArray<StillWorkingEntry> => {
  get(snoozeWakeTickAtom);
  const next = listStillWorkingThreads(
    get(activeVisibleThreadShellsAtom),
    get(environmentThreadShells.delegatedUnderParentAtom),
    get(needsYouKeysAtom),
    new Date().toISOString(),
  );
  if (
    next.length === previousStillWorking.length &&
    next.every(
      (entry, index) =>
        entry.key === previousStillWorking[index]?.key &&
        entry.sinceMs === previousStillWorking[index]?.sinceMs,
    )
  ) {
    return previousStillWorking;
  }
  previousStillWorking = next;
  return next;
}).pipe(Atom.withLabel("mobile:personal:still-working"));

export function useNeedsYouKeys(): ReadonlySet<string> {
  return useAtomValue(needsYouKeysAtom);
}

export function useStuckThread(threadKey: string | null): StuckThread | null {
  return useAtomValue(stuckWatch.stuckThreadsAtom, (stuck) =>
    threadKey === null ? null : (stuck.get(threadKey) ?? null),
  );
}

export const dismissStuckThread = stuckWatch.dismiss;

const caughtUpNoticeAtom = Atom.make(false).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:personal:caught-up-notice"),
);
let caughtUpTimer: ReturnType<typeof setTimeout> | null = null;

export function dismissCaughtUpNotice() {
  if (caughtUpTimer !== null) {
    clearTimeout(caughtUpTimer);
    caughtUpTimer = null;
  }
  if (appAtomRegistry.get(caughtUpNoticeAtom)) {
    appAtomRegistry.set(caughtUpNoticeAtom, false);
  }
}

function showCaughtUpNotice() {
  if (caughtUpTimer !== null) clearTimeout(caughtUpTimer);
  appAtomRegistry.set(caughtUpNoticeAtom, true);
  caughtUpTimer = setTimeout(() => {
    caughtUpTimer = null;
    appAtomRegistry.set(caughtUpNoticeAtom, false);
  }, CAUGHT_UP_NOTICE_MS);
}

export function useCaughtUpNoticeVisible(): boolean {
  return useAtomValue(caughtUpNoticeAtom);
}

/** Shows a thread the way selecting its row does: in the detail column, or over the list. */
export function openThreadDetail(ref: NeedsYouEntry["ref"]) {
  const detail: WorkspaceDetail = {
    name: "Thread",
    params: { environmentId: String(ref.environmentId), threadId: String(ref.threadId) },
  };
  if (!rootNavigationRef.isReady()) return;
  startOpeningDetail(detail);
  rootNavigationRef.dispatch({
    ...selectWorkspaceDetail(detail),
    target: rootNavigationRef.getRootState()?.key,
  } as unknown as Parameters<typeof rootNavigationRef.dispatch>[0]);
}

const nextSession = createNextNeedsYouSession({
  readQueue: () =>
    listNeedsYouThreads(
      appAtomRegistry.get(environmentThreadShells.quietThreadShellsAtom),
      appAtomRegistry.get(environmentThreadShells.delegatedUnderParentAtom),
      new Date().toISOString(),
      appAtomRegistry.get(stuckWatch.stuckThreadsAtom),
      true,
      appAtomRegistry.get(emailHoldsAtom),
    ),
  open: (entry) => openThreadDetail(entry.ref),
  autoAdvanceDelayMs: AUTO_ADVANCE_DELAY_MS,
  onAutoAdvance: () => void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light),
  onNothingElse: (reason) => {
    if (reason === "auto") {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      showCaughtUpNotice();
    } else {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
    }
  },
  autoAdvance: () => readPersonalClientSettings().nextNeedsYouAutoAdvance,
});

/** Opens the next thread that needs the user, oldest first, after the open one. */
export const goToNextNeedsYou = nextSession.goNext;

/** Opens a Needs you row as a Next session: acting there moves on to the next thread. */
export const openNeedsYouEntry = nextSession.openEntry;

/** The thread the workspace shows, as a scoped key, or null. */
export const openThreadKeyAtom = Atom.make<string | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("mobile:personal:open-thread-key"),
);

export function useOpenThreadKey(): string | null {
  return useAtomValue(openThreadKeyAtom);
}

/** Wired to the navigation container's state changes: tells Next which thread is open. */
export function recordNeedsYouNavigationState(state: NavigationState | undefined) {
  const key = openThreadKeyFromState(state);
  if (appAtomRegistry.get(openThreadKeyAtom) !== key) appAtomRegistry.set(openThreadKeyAtom, key);
  nextSession.openKeyChanged(key);
}

/**
 * Runs the stuck-thread watch, snooze wake timer, and Next's auto-advance for the life of the app.
 */
export function installNeedsYou(): () => void {
  const stopStuckWatch = stuckWatch.start({
    registry: appAtomRegistry,
    threadShellsAtom: activeVisibleThreadShellsAtom,
    thresholdMinutes: () => readPersonalClientSettings().stuckThreadMinutes,
    subscribeThreshold: (onChange) =>
      appAtomRegistry.subscribe(personalClientSettingsAtom, onChange),
    now: (thread) => toServerClock(thread.environmentId, Date.now()),
  });
  const stopQueue = appAtomRegistry.subscribe(needsYouQueueAtom, (queue) =>
    nextSession.queueChanged(queue),
  );
  let snoozeTimer: ReturnType<typeof setTimeout> | null = null;
  const clearSnoozeTimer = () => {
    if (snoozeTimer !== null) {
      clearTimeout(snoozeTimer);
      snoozeTimer = null;
    }
  };
  const scheduleSnoozeWake = () => {
    clearSnoozeTimer();
    const nowMs = Date.now();
    const wakeMs = nextNeedsYouSnoozeWakeMs(
      appAtomRegistry.get(environmentThreadShells.quietThreadShellsAtom),
      nowMs,
    );
    if (wakeMs === null) return;
    const delayMs = Math.min(Math.max(100, wakeMs - nowMs + 50), MAX_TIMEOUT_MS);
    snoozeTimer = setTimeout(() => {
      snoozeTimer = null;
      bumpNeedsYouSnoozeClock();
      scheduleSnoozeWake();
    }, delayMs);
  };
  const stopSnoozeWatch = appAtomRegistry.subscribe(
    environmentThreadShells.quietThreadShellsAtom,
    scheduleSnoozeWake,
    { immediate: true },
  );
  const appStateSub = AppState.addEventListener("change", (nextState) => {
    if (nextState === "active") {
      bumpNeedsYouSnoozeClock();
      scheduleSnoozeWake();
    }
  });
  return () => {
    clearSnoozeTimer();
    stopSnoozeWatch();
    appStateSub.remove();
    nextSession.dispose();
    dismissCaughtUpNotice();
    stopStuckWatch();
    stopQueue();
  };
}
