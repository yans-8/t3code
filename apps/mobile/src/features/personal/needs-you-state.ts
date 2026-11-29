import { useAtomValue } from "@effect/atom-react";
import { toServerClock } from "@t3tools/client-runtime/clock";
import {
  countOtherNeedsYou,
  createNeedsYouQueueAtom,
  createNextNeedsYouSession,
  listNeedsYouThreads,
  type NeedsYouEntry,
} from "@t3tools/client-runtime/personal/needs-you";
import {
  createStuckThreadWatch,
  type StuckThread,
} from "@t3tools/client-runtime/personal/stuck-threads";
import type { NavigationState } from "@react-navigation/native";
import { Atom } from "effect/reactivity";
import * as Haptics from "expo-haptics";

import { rootNavigationRef } from "../../lib/rootNavigation";
import { appAtomRegistry } from "../../state/atom-registry";
import { environmentThreadShells } from "../../state/threads";
import { startOpeningDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import {
  selectWorkspaceDetail,
  type WorkspaceDetail,
} from "../layout/workspace/workspace-detail-selection";
import { personalClientSettingsAtom, readPersonalClientSettings } from "./host-client-settings";
import { openThreadKeyFromState } from "./open-thread-key";

export { openThreadKeyFromState } from "./open-thread-key";

export type { NeedsYouEntry } from "@t3tools/client-runtime/personal/needs-you";

const stuckWatch = createStuckThreadWatch();

/** Every thread that needs the user, oldest wait first; stuck threads included. */
export const needsYouQueueAtom = createNeedsYouQueueAtom({
  threadShellsAtom: environmentThreadShells.quietThreadShellsAtom,
  delegatedUnderParentAtom: environmentThreadShells.delegatedUnderParentAtom,
  stuckThreadsAtom: stuckWatch.stuckThreadsAtom,
  includeCompletions: true,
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

export function useNeedsYouKeys(): ReadonlySet<string> {
  const queue = useNeedsYouQueue();
  return new Set(queue.map((entry) => entry.key));
}

export function useStuckThread(threadKey: string | null): StuckThread | null {
  return useAtomValue(stuckWatch.stuckThreadsAtom, (stuck) =>
    threadKey === null ? null : (stuck.get(threadKey) ?? null),
  );
}

export const dismissStuckThread = stuckWatch.dismiss;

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
    ),
  open: (entry) => openThreadDetail(entry.ref),
  onNothingElse: () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning),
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
 * Runs the stuck-thread watch and Next's auto-advance for the life of the app. The watch arms one
 * timeout only while a thread is running; with nothing running, nothing runs.
 */
export function installNeedsYou(): () => void {
  const stopStuckWatch = stuckWatch.start({
    registry: appAtomRegistry,
    threadShellsAtom: environmentThreadShells.visibleThreadShellsAtom,
    thresholdMinutes: () => readPersonalClientSettings().stuckThreadMinutes,
    subscribeThreshold: (onChange) =>
      appAtomRegistry.subscribe(personalClientSettingsAtom, onChange),
    now: (thread) => toServerClock(thread.environmentId, Date.now()),
  });
  const stopQueue = appAtomRegistry.subscribe(needsYouQueueAtom, (queue) =>
    nextSession.queueChanged(queue),
  );
  return () => {
    stopStuckWatch();
    stopQueue();
  };
}
