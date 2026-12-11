// oxlint-disable effecttsgo/global-date -- Tests build host timestamps from fixed epochs.
import type { ThreadRuntimeSummary } from "../state/models.ts";
import { EnvironmentId, ProviderInstanceId, RunId, ThreadId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import { Atom, AtomRegistry } from "effect/reactivity";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";

import type { EnvironmentThreadShell } from "../state/models.ts";
import {
  createStuckThreadWatch,
  isStuck,
  restartStuckRun,
  minuteTickMs,
  scanStuckThreads,
  type StuckScanThread,
  stuckCandidateRunId,
  stuckMinutes,
  stuckRunKey,
  stuckThreadKey,
} from "./stuckThreads.ts";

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

describe("createStuckThreadWatch", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("flags a running thread once one timeout passes, then clears it on its next event", () => {
    vi.useFakeTimers({ now: T0 });
    let clock = T0;
    const registry = AtomRegistry.make();
    const shells = Atom.make<ReadonlyArray<StuckScanThread>>([thread()]);
    const watch = createStuckThreadWatch();
    const crossed: string[] = [];
    const stop = watch.start({
      registry,
      threadShellsAtom: shells,
      thresholdMinutes: () => 10,
      subscribeThreshold: () => () => {},
      now: () => clock,
      onBecameStuck: (stuckThread) => crossed.push(stuckThread.id),
    });
    expect(registry.get(watch.stuckThreadsAtom).size).toBe(0);
    clock = T0 + THRESHOLD;
    vi.advanceTimersByTime(THRESHOLD);
    expect([...registry.get(watch.stuckThreadsAtom).keys()]).toEqual([stuckThreadKey(thread())]);
    expect(crossed).toEqual(["thread-1"]);
    registry.set(shells, [thread({ updatedAt: new Date(clock).toISOString() })]);
    expect(registry.get(watch.stuckThreadsAtom).size).toBe(0);
    stop();
  });

  it("drops a dismissed run until the next one", () => {
    const registry = AtomRegistry.make();
    const shells = Atom.make<ReadonlyArray<StuckScanThread>>([thread()]);
    const watch = createStuckThreadWatch();
    const stop = watch.start({
      registry,
      threadShellsAtom: shells,
      thresholdMinutes: () => 10,
      subscribeThreshold: () => () => {},
      now: () => T0 + THRESHOLD,
    });
    expect(registry.get(watch.stuckThreadsAtom).size).toBe(1);
    watch.dismiss(stuckThreadKey(thread()), runId);
    expect(registry.get(watch.stuckThreadsAtom).size).toBe(0);
    stop();
  });
});

describe("restartStuckRun", () => {
  const success = { _tag: "Success", value: undefined } as never;
  const shell = (status: "running" | "idle", activeRunId = runId) =>
    ({ runtime: { ...running, status, activeRunId } }) as unknown as EnvironmentThreadShell;

  it("stops the run, waits for it to end, then sends continue", async () => {
    const registry = AtomRegistry.make();
    const threadShellAtom = Atom.make<EnvironmentThreadShell | null>(shell("running"));
    let sent = 0;
    const outcome = restartStuckRun({
      registry,
      threadShellAtom,
      runId,
      interrupt: async () => {
        queueMicrotask(() => registry.set(threadShellAtom, shell("idle", null as never)));
        return success;
      },
      sendContinue: async () => {
        sent += 1;
        return success;
      },
    });
    expect(await outcome).toEqual({ kind: "sent" });
    expect(sent).toBe(1);
  });

  it("sends nothing when the stop fails or another run took over", async () => {
    const registry = AtomRegistry.make();
    let sent = 0;
    const sendContinue = async () => {
      sent += 1;
      return success;
    };
    const failed = await restartStuckRun({
      registry,
      threadShellAtom: Atom.make<EnvironmentThreadShell | null>(shell("running")),
      runId,
      interrupt: async () => ({ _tag: "Failure", cause: Cause.fail("nope") }) as never,
      sendContinue,
    });
    expect(failed.kind).toBe("stop-failed");
    const replaced = await restartStuckRun({
      registry,
      threadShellAtom: Atom.make<EnvironmentThreadShell | null>(
        shell("running", RunId.make("run-2")),
      ),
      runId,
      interrupt: async () => success,
      sendContinue,
    });
    expect(replaced).toEqual({ kind: "replaced" });
    expect(sent).toBe(0);
  });
});
