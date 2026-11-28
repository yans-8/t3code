import type { ThreadRuntimeSummary } from "@t3tools/client-runtime/state/models";
import { EnvironmentId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  isStuck,
  minuteTickMs,
  scanStuckThreads,
  type StuckScanThread,
  stuckCandidateRunId,
  stuckMinutes,
  stuckRunKey,
  stuckThreadKey,
} from "./stuckThreads.logic";

const MINUTE = 60_000;
const THRESHOLD = 10 * MINUTE;
const T0 = Date.parse("2026-11-28T10:00:00.000Z");
const environmentId = EnvironmentId.make("env-1");
const runId = RunId.make("run-1");

const running: ThreadRuntimeSummary = {
  status: "running",
  activeRunId: runId,
  providerInstanceId: ProviderInstanceId.make("codex"),
  providerName: null,
  lastError: null,
  updatedAt: new Date(T0).toISOString(),
};

function thread(
  overrides: Partial<Omit<StuckScanThread, "id">> & { readonly id?: string } = {},
): StuckScanThread {
  const { id = "thread-1", ...rest } = overrides;
  return {
    environmentId,
    id: ThreadId.make(id),
    lineage: {
      parentThreadId: null,
      relationshipToParent: null,
      rootThreadId: ThreadId.make(id),
    },
    updatedAt: new Date(T0).toISOString(),
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    blockedOnThreadWait: false,
    runtime: running,
    ...rest,
  };
}

describe("isStuck", () => {
  it("turns stuck once a running run passes the threshold without an event", () => {
    expect(isStuck(thread(), T0, T0 + THRESHOLD - 1, THRESHOLD)).toBe(false);
    expect(isStuck(thread(), T0, T0 + THRESHOLD, THRESHOLD)).toBe(true);
  });

  it("is off at a zero threshold", () => {
    expect(isStuck(thread(), T0, T0 + 99 * MINUTE, 0)).toBe(false);
  });

  it("ignores runs that wait on the user, another thread or a subagent", () => {
    const late = T0 + 99 * MINUTE;
    expect(isStuck(thread({ hasPendingApprovals: true }), T0, late, THRESHOLD)).toBe(false);
    expect(isStuck(thread({ hasPendingUserInput: true }), T0, late, THRESHOLD)).toBe(false);
    expect(isStuck(thread({ pendingSubagentRequest: "approval" }), T0, late, THRESHOLD)).toBe(
      false,
    );
    expect(isStuck(thread({ blockedOnThreadWait: true }), T0, late, THRESHOLD)).toBe(false);
    expect(isStuck(thread(), T0, late, THRESHOLD, true)).toBe(false);
  });

  it("only counts preparing, starting and running runs", () => {
    const late = T0 + 99 * MINUTE;
    for (const status of ["preparing", "starting", "running"] as const) {
      expect(isStuck(thread({ runtime: { ...running, status } }), T0, late, THRESHOLD)).toBe(true);
    }
    for (const status of ["waiting", "queued", "completed", "idle"] as const) {
      expect(isStuck(thread({ runtime: { ...running, status } }), T0, late, THRESHOLD)).toBe(false);
    }
    expect(isStuck(thread({ runtime: null }), T0, late, THRESHOLD)).toBe(false);
    expect(stuckCandidateRunId(thread({ runtime: { ...running, activeRunId: null } }))).toBe(null);
  });
});

describe("stuckMinutes", () => {
  it("counts whole minutes since the last event", () => {
    expect(stuckMinutes(T0, T0 + 37 * MINUTE + 59_000)).toBe(37);
    expect(stuckMinutes(T0, T0 - MINUTE)).toBe(0);
    expect(stuckMinutes(T0, T0 + 9 * MINUTE, 10)).toBe(10);
  });

  it("reads a minute tick as UTC", () => {
    expect(minuteTickMs("2026-11-28T10:00")).toBe(T0);
  });
});

describe("scanStuckThreads", () => {
  const scan = (
    threads: ReadonlyArray<StuckScanThread>,
    now: number,
    dismissedRunKeys: ReadonlySet<string> = new Set(),
  ) => scanStuckThreads({ threads, now: () => now, thresholdMs: THRESHOLD, dismissedRunKeys });

  it("lists the stuck thread and waits for the next one to cross", () => {
    const quiet = thread({ id: "quiet" });
    const busy = thread({ id: "busy", updatedAt: new Date(T0 + 4 * MINUTE).toISOString() });
    const result = scan([quiet, busy], T0 + 12 * MINUTE);
    expect([...result.stuck.keys()]).toEqual([stuckThreadKey(quiet)]);
    expect(result.stuck.get(stuckThreadKey(quiet))).toMatchObject({ runId, lastEventAt: T0 });
    expect(result.wakeInMs).toBe(2 * MINUTE);
    expect(result.pendingRunKeys).toEqual(new Set([stuckRunKey(stuckThreadKey(busy), runId)]));
  });

  it("schedules nothing when no run is in progress or the alert is off", () => {
    const idle = thread({ runtime: null });
    expect(scan([idle], T0).wakeInMs).toBe(null);
    expect(
      scanStuckThreads({
        threads: [thread()],
        now: () => T0 + 99 * MINUTE,
        thresholdMs: 0,
        dismissedRunKeys: new Set(),
      }),
    ).toMatchObject({ wakeInMs: null, stuck: new Map() });
  });

  it("skips a dismissed run", () => {
    const quiet = thread();
    const dismissed = new Set([stuckRunKey(stuckThreadKey(quiet), runId)]);
    expect(scan([quiet], T0 + 30 * MINUTE, dismissed).stuck.size).toBe(0);
  });

  it("treats a parent with a working subagent as busy and never lists the subagent", () => {
    const parent = thread({ id: "parent" });
    const child = thread({
      id: "child",
      lineage: {
        parentThreadId: ThreadId.make("parent"),
        relationshipToParent: "subagent",
        rootThreadId: ThreadId.make("parent"),
      },
    });
    expect(scan([parent, child], T0 + 30 * MINUTE).stuck.size).toBe(0);
    expect(scan([parent], T0 + 30 * MINUTE).stuck.size).toBe(1);
  });
});
