import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import { Atom, type AtomRegistry } from "effect/reactivity";
import { msg } from "gt-react";

import { getClientSettings } from "../hooks/useSettings";
import { m } from "../i18n/messages";
import { environmentThreadShells } from "../state/threads";
import { stuckThreads } from "../stuckThreads";
import type { StuckThread } from "../stuckThreads.logic";
import { buildThreadRouteParams } from "../threadRoutes";
import { readOpenThreadKey } from "./BackgroundThreadAnnouncer";
import {
  filterSidebarV2VisibleThreads,
  firstValidTimestampMs,
  resolveNeedsYouReason,
} from "./Sidebar.logic";
import { toastManager } from "./ui/toast";

export interface NeedsYouEntry {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  /** When the thread started waiting on the user, in epoch milliseconds. */
  readonly sinceMs: number;
}

type NeedsYouThread = Parameters<typeof resolveNeedsYouReason>[0] &
  Pick<EnvironmentThreadShell, "updatedAt">;

/** Its open request's start, else its last activity: guest messages, plans and subagents carry no time. */
export function needsYouSinceMs(thread: NeedsYouThread): number {
  const request = thread.source.pendingRuntimeRequest;
  return request
    ? DateTime.toEpochMillis(request.createdAt)
    : firstValidTimestampMs(thread.updatedAt);
}

/** Oldest wait first; the key breaks ties so every client orders alike. */
export function orderNeedsYouQueue(entries: ReadonlyArray<NeedsYouEntry>): NeedsYouEntry[] {
  return entries.toSorted(
    (left, right) => left.sinceMs - right.sinceMs || left.key.localeCompare(right.key),
  );
}

/** The thread after the open one, wrapping to the oldest; null when no other thread needs the user. */
export function resolveNextNeedsYou<T extends Pick<NeedsYouEntry, "key">>(
  queue: ReadonlyArray<T>,
  currentKey: string | null,
): T | null {
  if (!queue.some((entry) => entry.key !== currentKey)) return null;
  const index = queue.findIndex((entry) => entry.key === currentKey);
  return queue[index + 1] ?? queue[0] ?? null;
}

/** How many threads other than the open one wait on the user. */
export function countOtherNeedsYou(
  queue: ReadonlyArray<Pick<NeedsYouEntry, "key">>,
  currentKey: string | null,
): number {
  return queue.filter((entry) => entry.key !== currentKey).length;
}

/**
 * Whether a Next session advances: the thread it opened is still open and stopped waiting on the
 * user. Navigating elsewhere ends the session, which `resolveNextNeedsYouSessionAfterRoute` decides.
 */
export function shouldAdvanceNextNeedsYou(input: {
  readonly sessionKey: string | null;
  readonly openKey: string | null;
  readonly queue: ReadonlyArray<Pick<NeedsYouEntry, "key">>;
}): boolean {
  return (
    input.sessionKey !== null &&
    input.openKey === input.sessionKey &&
    !input.queue.some((entry) => entry.key === input.sessionKey)
  );
}

/** A session survives only arriving at its own thread; any other route was the user's choice. */
export function resolveNextNeedsYouSessionAfterRoute(
  sessionKey: string | null,
  openKey: string | null,
): string | null {
  return sessionKey !== null && openKey === sessionKey ? sessionKey : null;
}

function listNeedsYouThreads(
  threads: ReadonlyArray<EnvironmentThreadShell>,
  delegatedUnderParent: ReadonlySet<string>,
  now: string,
  stuck: ReadonlyMap<string, StuckThread>,
): NeedsYouEntry[] {
  const entries: NeedsYouEntry[] = [];
  for (const thread of filterSidebarV2VisibleThreads(threads, null, delegatedUnderParent)) {
    if (thread.settledOverride === "settled" || effectiveSnoozed(thread, { now })) continue;
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    const key = scopedThreadKey(ref);
    const stuckRun = stuck.get(key);
    if (resolveNeedsYouReason(thread) === null && stuckRun === undefined) continue;
    entries.push({ key, ref, sinceMs: stuckRun?.lastEventAt ?? needsYouSinceMs(thread) });
  }
  return orderNeedsYouQueue(entries);
}

// Bumped when the stuck-thread set changes, so the queue below recomputes.
const stuckVersionAtom = Atom.make(0).pipe(Atom.keepAlive);

let previousQueue: ReadonlyArray<NeedsYouEntry> = [];
/** The threads Next visits, oldest first. Kept by identity while the keys and order hold. */
const needsYouQueueAtom = Atom.make((get): ReadonlyArray<NeedsYouEntry> => {
  get(stuckVersionAtom);
  const next = listNeedsYouThreads(
    get(environmentThreadShells.quietThreadShellsAtom),
    get(environmentThreadShells.delegatedUnderParentAtom),
    new Date().toISOString(),
    stuckThreads.getSnapshot(),
  );
  if (
    next.length === previousQueue.length &&
    next.every((entry, index) => entry.key === previousQueue[index]?.key)
  ) {
    return previousQueue;
  }
  previousQueue = next;
  return next;
}).pipe(Atom.withLabel("next-needs-you-queue"));

/** Every thread that needs the user, oldest wait first. */
export function useNeedsYouQueue(): ReadonlyArray<NeedsYouEntry> {
  return useAtomValue(needsYouQueueAtom);
}

export function useNextNeedsYouCount(currentKey: string | null): number {
  return countOtherNeedsYou(useAtomValue(needsYouQueueAtom), currentKey);
}

let openNextNeedsYou: () => void = () => {};

/** Opens the next thread that needs the user, or says nothing else does. */
export function goToNextNeedsYou(): void {
  openNextNeedsYou();
}

/** Runs Next and its auto-advance for the life of the app. */
export function startNextNeedsYou(
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
): () => void {
  let sessionKey: string | null = null;
  let openKey = readOpenThreadKey(router);

  const open = () => {
    // Fresh, so a snooze that just ended counts.
    const queue = listNeedsYouThreads(
      registry.get(environmentThreadShells.quietThreadShellsAtom),
      registry.get(environmentThreadShells.delegatedUnderParentAtom),
      new Date().toISOString(),
      stuckThreads.getSnapshot(),
    );
    const next = resolveNextNeedsYou(queue, openKey);
    if (next === null) {
      sessionKey = null;
      toastManager.add({
        id: "next-needs-you-none",
        type: "info",
        title: m(msg("Nothing else needs you")),
        timeout: 2000,
      });
      return;
    }
    sessionKey = next.key;
    void router.navigate({
      to: "/$environmentId/$threadId",
      params: buildThreadRouteParams(next.ref),
    });
  };
  openNextNeedsYou = open;

  const onQueue = () => {
    const queue = registry.get(needsYouQueueAtom);
    if (!shouldAdvanceNextNeedsYou({ sessionKey, openKey, queue })) return;
    if (getClientSettings().nextNeedsYouAutoAdvance) open();
    else sessionKey = null;
  };

  const onRoute = () => {
    const next = readOpenThreadKey(router);
    if (next === openKey) return;
    openKey = next;
    sessionKey = resolveNextNeedsYouSessionAfterRoute(sessionKey, openKey);
  };

  const unsubscribes = [
    registry.subscribe(needsYouQueueAtom, onQueue),
    router.subscribe("onResolved", onRoute),
    stuckThreads.subscribe(() =>
      registry.set(stuckVersionAtom, registry.get(stuckVersionAtom) + 1),
    ),
  ];
  return () => {
    openNextNeedsYou = () => {};
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}
