import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  type EnvironmentThreadShell,
  threadRuntimeIsActive,
} from "@t3tools/client-runtime/state/models";
import { isListedThreadLineage, type RunId } from "@t3tools/contracts";

export type StuckCheckInput = Pick<
  EnvironmentThreadShell,
  | "runtime"
  | "hasPendingApprovals"
  | "hasPendingUserInput"
  | "pendingSubagentRequest"
  | "blockedOnThreadWait"
>;

/**
 * The run that can be stuck: one that is preparing, starting or running. A run waiting on the
 * user already counts as Needs you with its own reason, and one waiting on another thread or on
 * a working subagent is quiet on purpose, since their events land on those threads.
 */
export function stuckCandidateRunId(
  thread: StuckCheckInput,
  hasWorkingSubagent = false,
): RunId | null {
  const runtime = thread.runtime;
  if (runtime === null || runtime.activeRunId === null) return null;
  if (
    runtime.status !== "preparing" &&
    runtime.status !== "starting" &&
    runtime.status !== "running"
  )
    return null;
  if (
    thread.hasPendingApprovals ||
    thread.hasPendingUserInput ||
    (thread.pendingSubagentRequest ?? null) !== null ||
    thread.blockedOnThreadWait === true ||
    hasWorkingSubagent
  ) {
    return null;
  }
  return runtime.activeRunId;
}

/** Whether a run has gone `thresholdMs` without an event; times are the host's epoch ms. */
export function isStuck(
  run: StuckCheckInput,
  lastEventAt: number,
  now: number,
  thresholdMs: number,
  hasWorkingSubagent = false,
): boolean {
  return (
    thresholdMs > 0 &&
    Number.isFinite(lastEventAt) &&
    stuckCandidateRunId(run, hasWorkingSubagent) !== null &&
    now - lastEventAt >= thresholdMs
  );
}

/** Whole minutes since the last event, at least the threshold that made the run stuck. */
export function stuckMinutes(lastEventAt: number, now: number, thresholdMinutes = 0): number {
  return Math.max(thresholdMinutes, Math.floor((now - lastEventAt) / 60_000));
}

/** Epoch ms of a minute tick (`YYYY-MM-DDTHH:mm`, UTC). */
export function minuteTickMs(minute: string): number {
  return Date.parse(`${minute}:00Z`);
}

export interface StuckThread {
  readonly runId: RunId;
  /** The host's epoch ms of the run's last event. */
  readonly lastEventAt: number;
}

export function stuckThreadKey(thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) {
  return scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));
}

export function stuckRunKey(threadKey: string, runId: RunId) {
  return `${threadKey}\u0000${runId}`;
}

export type StuckScanThread = StuckCheckInput &
  Pick<EnvironmentThreadShell, "environmentId" | "id" | "lineage" | "updatedAt">;

/**
 * The listed threads that are stuck now, by thread key; the run keys still on their way there;
 * and how long until the first of those would cross (null when none is). `now` reads each
 * environment's clock, since `updatedAt` is stamped by the host.
 */
export function scanStuckThreads<T extends StuckScanThread>(input: {
  readonly threads: ReadonlyArray<T>;
  readonly now: (thread: T) => number;
  readonly thresholdMs: number;
  readonly dismissedRunKeys: ReadonlySet<string>;
}) {
  const stuck = new Map<string, StuckThread & { readonly thread: T }>();
  const pendingRunKeys = new Set<string>();
  if (input.thresholdMs <= 0) return { stuck, pendingRunKeys, wakeInMs: null };
  const busyParents = new Set<string>();
  for (const thread of input.threads) {
    const parentId = thread.lineage.parentThreadId;
    // Subagent events stay off the shell stream, so a working child stands in for its parent.
    if (
      parentId !== null &&
      thread.lineage.relationshipToParent === "subagent" &&
      threadRuntimeIsActive(thread.runtime)
    ) {
      busyParents.add(stuckThreadKey({ environmentId: thread.environmentId, id: parentId }));
    }
  }
  let wakeInMs = Number.POSITIVE_INFINITY;
  for (const thread of input.threads) {
    if (!isListedThreadLineage(thread.lineage)) continue;
    const key = stuckThreadKey(thread);
    const busy = busyParents.has(key);
    const runId = stuckCandidateRunId(thread, busy);
    if (runId === null) continue;
    const runKey = stuckRunKey(key, runId);
    if (input.dismissedRunKeys.has(runKey)) continue;
    const lastEventAt = Date.parse(thread.updatedAt);
    if (!Number.isFinite(lastEventAt)) continue;
    const now = input.now(thread);
    if (isStuck(thread, lastEventAt, now, input.thresholdMs, busy)) {
      stuck.set(key, { runId, lastEventAt, thread });
    } else {
      pendingRunKeys.add(runKey);
      wakeInMs = Math.min(wakeInMs, lastEventAt + input.thresholdMs - now);
    }
  }
  return {
    stuck,
    pendingRunKeys,
    wakeInMs: Number.isFinite(wakeInMs) ? Math.max(0, wakeInMs) : null,
  };
}
