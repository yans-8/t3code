import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { filterVisibleThreadListThreads } from "@t3tools/client-runtime/state/thread-list";
import { hasUnseenCompletion } from "@t3tools/client-runtime/state/thread-status";
import type { ScopedThreadRef } from "@t3tools/contracts";
import type { AnyRouter } from "@tanstack/react-router";
import * as DateTime from "effect/DateTime";
import { Atom, type AtomRegistry } from "effect/reactivity";
import { msg } from "gt-react";

import { appAtomRegistry } from "../rpc/atomRegistry";
import { useUiStateStore } from "../uiStateStore";
import { getClientSettings } from "../hooks/useSettings";
import { m } from "../i18n/messages";
import { environmentThreadShells } from "../state/threads";
import { stuckThreads } from "../stuckThreads";
import type { StuckThread } from "@t3tools/client-runtime/personal/stuck-threads";
import { buildThreadRouteParams } from "../threadRoutes";
import {
  openSessionMode,
  sessionCoordinatorRefFromParams,
} from "./sessionMode/sessionModeNavigation";
import { readOpenThreadKey } from "./BackgroundThreadAnnouncer";
import { resolveNeedsYouReason, resolveThreadLastVisitedAt } from "./Sidebar.logic";
import { toastManager } from "./ui/toast";

export const NEEDS_YOU_KINDS = ["decision", "review", "quiet"] as const;

type NeedsYouKind = (typeof NEEDS_YOU_KINDS)[number];

export interface NeedsYouEntry {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  readonly kind: NeedsYouKind;
  /** When the thread started waiting on the user, in epoch milliseconds. */
  readonly sinceMs: number;
}

type NeedsYouThread = Parameters<typeof resolveNeedsYouReason>[0] &
  Pick<EnvironmentThreadShell, "updatedAt">;

function firstValidTimestampMs(...candidates: ReadonlyArray<string | null | undefined>): number {
  for (const candidate of candidates) {
    if (candidate == null) continue;
    const parsed = Date.parse(candidate);
    if (!Number.isNaN(parsed)) return parsed;
  }
  return 0;
}

/** Its open request's start, else its last activity: guest messages, plans and subagents carry no time. */
export function needsYouSinceMs(thread: NeedsYouThread): number {
  const request = thread.source.pendingRuntimeRequest;
  return request
    ? DateTime.toEpochMillis(request.createdAt)
    : firstValidTimestampMs(thread.updatedAt);
}

/** Decisions, unread results, and quiet runs; oldest first within each group. */
export function orderNeedsYouQueue<
  T extends Pick<NeedsYouEntry, "key" | "sinceMs"> & { readonly kind?: NeedsYouKind },
>(entries: readonly T[]): T[] {
  return entries.toSorted(
    (left, right) =>
      NEEDS_YOU_KINDS.indexOf(left.kind ?? "decision") -
        NEEDS_YOU_KINDS.indexOf(right.kind ?? "decision") ||
      left.sinceMs - right.sinceMs ||
      left.key.localeCompare(right.key),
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
  scopedProjectKeys: ReadonlySet<string> | null,
): NeedsYouEntry[] {
  const entries: NeedsYouEntry[] = [];
  const localVisits = useUiStateStore.getState().threadLastVisitedAtById;
  for (const thread of filterVisibleThreadListThreads(threads, {
    scopedProjectKeys,
    delegatedUnderParent,
  })) {
    if (thread.settledOverride === "settled" || effectiveSnoozed(thread, { now })) continue;
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    const key = scopedThreadKey(ref);
    const decision = resolveNeedsYouReason(thread);
    const stuckRun = stuck.get(key);
    const lastVisitedAt = resolveThreadLastVisitedAt(thread.lastVisitedAt, localVisits[key]);
    if (decision !== null) {
      entries.push({ key, ref, kind: "decision", sinceMs: needsYouSinceMs(thread) });
    } else if (stuckRun) {
      entries.push({ key, ref, kind: "quiet", sinceMs: stuckRun.lastEventAt });
    } else if (
      thread.latestRun?.status === "completed" &&
      hasUnseenCompletion({ ...thread, lastVisitedAt })
    ) {
      entries.push({
        key,
        ref,
        kind: "review",
        sinceMs: firstValidTimestampMs(thread.latestRun.completedAt),
      });
    }
  }
  return orderNeedsYouQueue(entries);
}

// Invalidates the queue for local visits and quiet runs outside of the shell stream.
const attentionVersionAtom = Atom.make(0).pipe(Atom.keepAlive);
const needsYouScopeAtom = Atom.make<ReadonlySet<string> | null>(null).pipe(Atom.keepAlive);

export function setNeedsYouProjectScope(scopedProjectKeys: ReadonlySet<string> | null): void {
  const current = appAtomRegistry.get(needsYouScopeAtom);
  if (
    current === scopedProjectKeys ||
    (current &&
      scopedProjectKeys &&
      current.size === scopedProjectKeys.size &&
      [...current].every((key) => scopedProjectKeys.has(key)))
  )
    return;
  appAtomRegistry.set(needsYouScopeAtom, scopedProjectKeys);
}

let previousQueue: ReadonlyArray<NeedsYouEntry> = [];
/** The threads Next visits, oldest first. Kept by identity while the keys and order hold. */
const needsYouQueueAtom = Atom.make((get): ReadonlyArray<NeedsYouEntry> => {
  get(attentionVersionAtom);
  const next = listNeedsYouThreads(
    get(environmentThreadShells.quietThreadShellsAtom),
    get(environmentThreadShells.delegatedUnderParentAtom),
    new Date().toISOString(),
    stuckThreads.getSnapshot(),
    get(needsYouScopeAtom),
  );
  if (
    next.length === previousQueue.length &&
    next.every((entry, index) => {
      const previous = previousQueue[index];
      return (
        entry.key === previous?.key &&
        entry.kind === previous.kind &&
        entry.sinceMs === previous.sinceMs
      );
    })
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
      registry.get(needsYouScopeAtom),
    );
    openKey = readOpenThreadKey(router);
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
    // Opening a review marks it read immediately. Leave it on screen for the user.
    sessionKey = next.kind === "review" ? null : next.key;
    const coordinator = sessionCoordinatorRefFromParams(router.state.matches.at(-1)?.params ?? {});
    if (coordinator) {
      void openSessionMode(router, coordinator, next.ref);
      return;
    }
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
      registry.set(attentionVersionAtom, registry.get(attentionVersionAtom) + 1),
    ),
    useUiStateStore.subscribe((state, previous) => {
      if (state.threadLastVisitedAtById !== previous.threadLastVisitedAtById) {
        registry.set(attentionVersionAtom, registry.get(attentionVersionAtom) + 1);
      }
    }),
  ];
  return () => {
    openNextNeedsYou = () => {};
    for (const unsubscribe of unsubscribes) unsubscribe();
  };
}
