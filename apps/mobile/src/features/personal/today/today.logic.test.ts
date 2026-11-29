import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { recordingThreadTag } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  claimRecordingsImport,
  endOfDayRowDetail,
  isDayStartOnPreviousCalendarDay,
  isUpcomingEndOfDayRow,
  RECORDINGS_IMPORT_INTERVAL_MS,
  recordingsAwaitingFollowUp,
  releaseRecordingsImport,
  runWithConcurrency,
  toggledKey,
} from "./today.logic";

function shell(
  id: string,
  overrides: Partial<Record<keyof EnvironmentThreadShell, unknown>> & {
    readonly tags?: ReadonlyArray<string>;
  } = {},
): EnvironmentThreadShell {
  const { tags, ...rest } = overrides;
  return {
    id,
    environmentId: "env",
    archivedAt: null,
    deletedAt: null,
    latestRun: null,
    latestUserMessageAt: null,
    createdAt: "2026-11-28T10:00:00.000Z",
    source: { tags: tags ?? [] },
    ...rest,
  } as unknown as EnvironmentThreadShell;
}

describe("recordingsAwaitingFollowUp", () => {
  it("lists unstarted recording threads, newest first", () => {
    const listed = recordingsAwaitingFollowUp([
      shell("old", { tags: [recordingThreadTag("r1")], createdAt: "2026-11-27T10:00:00.000Z" }),
      shell("new", { tags: [recordingThreadTag("r2")] }),
      shell("plain"),
      shell("started", {
        tags: [recordingThreadTag("r3")],
        latestUserMessageAt: "2026-11-28T11:00:00.000Z",
      }),
      shell("ran", { tags: [recordingThreadTag("r4")], latestRun: { status: "completed" } }),
      shell("gone", { tags: [recordingThreadTag("r5")], archivedAt: "2026-11-28T11:00:00.000Z" }),
    ]);
    expect(listed.map((entry) => [entry.thread.id, entry.recordingId])).toEqual([
      ["new", "r2"],
      ["old", "r1"],
    ]);
  });
});

describe("claimRecordingsImport", () => {
  it("imports at most once per interval per key, supports force bypass and failure release", () => {
    const last = new Map<string, number>();
    expect(claimRecordingsImport(last, "a", 1_000)).toBe(true);
    expect(claimRecordingsImport(last, "a", 2_000)).toBe(false);
    expect(claimRecordingsImport(last, "a", 2_000, true)).toBe(true);
    expect(claimRecordingsImport(last, "b", 2_000)).toBe(true);
    releaseRecordingsImport(last, "b");
    expect(claimRecordingsImport(last, "b", 2_500)).toBe(true);
    expect(claimRecordingsImport(last, "a", 2_000 + RECORDINGS_IMPORT_INTERVAL_MS)).toBe(true);
  });
});

describe("end-of-day rows", () => {
  it("joins the reason with the row's line and marks future rows", () => {
    expect(endOfDayRowDetail({ reason: { kind: "finished" }, line: "Shipped it." })).toBe(
      "Shipped it.",
    );
    expect(endOfDayRowDetail({ reason: { kind: "approval" }, line: null })).toBe("Needs approval");
    expect(endOfDayRowDetail({ reason: { kind: "finished" }, line: null })).toBeNull();
    expect(isUpcomingEndOfDayRow({ reason: { kind: "snoozed" } })).toBe(true);
    expect(isUpcomingEndOfDayRow({ reason: { kind: "running" } })).toBe(false);
  });

  it("detects when dayStartAt falls on yesterday between midnight and dayStartHour", () => {
    const twoAm = new Date(2026, 10, 29, 2, 0, 0, 0).getTime();
    const eightAm = new Date(2026, 10, 29, 8, 0, 0, 0).getTime();
    expect(isDayStartOnPreviousCalendarDay(twoAm, 6)).toBe(true);
    expect(isDayStartOnPreviousCalendarDay(eightAm, 6)).toBe(false);
  });
});

describe("toggledKey", () => {
  it("adds and removes without touching the input", () => {
    const start = new Set(["a"]);
    expect([...toggledKey(start, "b")]).toEqual(["a", "b"]);
    expect([...toggledKey(start, "a")]).toEqual([]);
    expect([...start]).toEqual(["a"]);
  });
});

describe("runWithConcurrency", () => {
  it("caps active workers and preserves result order", async () => {
    let active = 0;
    let peak = 0;
    const results = await runWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (value) => {
      active += 1;
      peak = Math.max(peak, active);
      await Promise.resolve();
      active -= 1;
      return value * 10;
    });
    expect(peak).toBeLessThanOrEqual(3);
    expect(results).toEqual([10, 20, 30, 40, 50, 60, 70]);
  });
});
