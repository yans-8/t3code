// @effect-diagnostics globalTimers:off globalDate:off - one client timer per watch, outside an Effect runtime.
import { isListedThreadLineage, type RunId } from "@t3tools/contracts";
import { Atom, type AtomRegistry } from "effect/reactivity";

import { scopedThreadKey, scopeThreadRef } from "../environment/index.ts";
import { type EnvironmentThreadShell, threadRuntimeIsActive } from "../state/models.ts";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "../state/runtime.ts";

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

const NO_STUCK_THREADS: ReadonlyMap<string, StuckThread> = new Map();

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
 * Stuck threads for one client: `stuckThreadsAtom` holds them by thread key and changes only when
 * a thread becomes or stops being stuck. `start` watches the shells; between their updates a
 * single timeout waits for the earliest running thread to cross the threshold, so nothing polls
 * and nothing runs while no thread is running.
 */
export function createStuckThreadWatch() {
  const stuckThreadsAtom = Atom.make<ReadonlyMap<string, StuckThread>>(NO_STUCK_THREADS).pipe(
    Atom.keepAlive,
    Atom.withLabel("stuck-threads"),
  );
  // Dismissed for the run only; the next run of the same thread can be stuck again.
  const dismissedRuns = new Set<string>();
  let reevaluate = () => {};

  const start = <T extends StuckScanThread>(input: {
    readonly registry: AtomRegistry.AtomRegistry;
    readonly threadShellsAtom: Atom.Atom<ReadonlyArray<T>>;
    readonly thresholdMinutes: () => number;
    /** Calls back when the threshold setting may have changed. */
    readonly subscribeThreshold: (onChange: () => void) => () => void;
    readonly now: (thread: T) => number;
    /** A run seen crossing the threshold; one already stuck when the watch starts is only listed. */
    readonly onBecameStuck?: (thread: T) => void;
  }): (() => void) => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let pendingRunKeys: ReadonlySet<string> = new Set();
    const evaluate = () => {
      if (timer !== null) clearTimeout(timer);
      timer = null;
      const scan = scanStuckThreads({
        threads: input.registry.get(input.threadShellsAtom),
        now: input.now,
        thresholdMs: input.thresholdMinutes() * 60_000,
        dismissedRunKeys: dismissedRuns,
      });
      if (scan.wakeInMs !== null) timer = setTimeout(evaluate, scan.wakeInMs);
      const next = new Map<string, StuckThread>();
      for (const [key, { runId, lastEventAt, thread }] of scan.stuck) {
        next.set(key, { runId, lastEventAt });
        if (pendingRunKeys.has(stuckRunKey(key, runId))) input.onBecameStuck?.(thread);
      }
      pendingRunKeys = scan.pendingRunKeys;
      if (sameStuckThreads(input.registry.get(stuckThreadsAtom), next)) return;
      input.registry.set(stuckThreadsAtom, next.size === 0 ? NO_STUCK_THREADS : next);
    };
    reevaluate = evaluate;
    const unsubscribeThreads = input.registry.subscribe(input.threadShellsAtom, evaluate);
    let appliedMinutes = input.thresholdMinutes();
    const unsubscribeThreshold = input.subscribeThreshold(() => {
      const minutes = input.thresholdMinutes();
      if (minutes === appliedMinutes) return;
      appliedMinutes = minutes;
      evaluate();
    });
    evaluate();
    return () => {
      unsubscribeThreads();
      unsubscribeThreshold();
      if (timer !== null) clearTimeout(timer);
      reevaluate = () => {};
    };
  };

  return {
    stuckThreadsAtom,
    start,
    dismiss: (threadKey: string, runId: RunId) => {
      dismissedRuns.add(stuckRunKey(threadKey, runId));
      reevaluate();
    },
  };
}

/** The prompt a restart sends; it is for the agent, so it is not translated. */
export const STUCK_RESTART_PROMPT = "continue";
// A stop the provider never acknowledges must not leave the restart waiting forever.
const INTERRUPT_SETTLE_TIMEOUT_MS = 60_000;

export type StuckRestartOutcome =
  | { readonly kind: "sent" }
  /** A queued message took over the thread, so it is moving again without a nudge. */
  | { readonly kind: "replaced" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "stop-failed"; readonly error: unknown }
  | { readonly kind: "did-not-stop" }
  | { readonly kind: "send-failed"; readonly error: unknown };

/**
 * Interrupts a stuck run, waits until the shell shows it ended, then sends "continue" through
 * `sendContinue`. Nothing is sent when the interrupt fails or never lands.
 */
export async function restartStuckRun(input: {
  readonly registry: AtomRegistry.AtomRegistry;
  readonly threadShellAtom: Atom.Atom<EnvironmentThreadShell | null>;
  readonly runId: RunId;
  readonly interrupt: () => Promise<AtomCommandResult<unknown, unknown>>;
  readonly sendContinue: () => Promise<AtomCommandResult<unknown, unknown>>;
}): Promise<StuckRestartOutcome> {
  const interrupted = await input.interrupt();
  if (interrupted._tag === "Failure") {
    return isAtomCommandInterrupted(interrupted)
      ? { kind: "cancelled" }
      : { kind: "stop-failed", error: squashAtomCommandFailure(interrupted) };
  }
  const settled = await new Promise<"settled" | "replaced" | "timeout">((resolve) => {
    let done = false;
    let unsubscribe = () => {};
    const timeout = setTimeout(() => finish("timeout"), INTERRUPT_SETTLE_TIMEOUT_MS);
    function finish(outcome: "settled" | "replaced" | "timeout") {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      unsubscribe();
      resolve(outcome);
    }
    unsubscribe = input.registry.subscribe(
      input.threadShellAtom,
      (shell) => {
        if (shell === null || !threadRuntimeIsActive(shell.runtime)) finish("settled");
        else if (shell.runtime?.activeRunId !== input.runId) finish("replaced");
      },
      { immediate: true },
    );
    // An immediate callback that finished already ran before `unsubscribe` was assigned.
    if (done) unsubscribe();
  });
  if (settled === "timeout") return { kind: "did-not-stop" };
  if (settled === "replaced") return { kind: "replaced" };
  const sent = await input.sendContinue();
  if (sent._tag === "Failure") {
    return isAtomCommandInterrupted(sent)
      ? { kind: "cancelled" }
      : { kind: "send-failed", error: squashAtomCommandFailure(sent) };
  }
  return { kind: "sent" };
}
