import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { recordingThreadTag } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  claimRecordingsImport,
  endOfDayRowDetail,
  isUpcomingEndOfDayRow,
  RECORDINGS_IMPORT_INTERVAL_MS,
  recordingsAwaitingFollowUp,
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
  it("imports at most once per interval per key", () => {
    const last = new Map<string, number>();
    expect(claimRecordingsImport(last, "a", 1_000)).toBe(true);
    expect(claimRecordingsImport(last, "a", 2_000)).toBe(false);
    expect(claimRecordingsImport(last, "b", 2_000)).toBe(true);
    expect(claimRecordingsImport(last, "a", 1_000 + RECORDINGS_IMPORT_INTERVAL_MS)).toBe(true);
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
});

describe("toggledKey", () => {
  it("adds and removes without touching the input", () => {
    const start = new Set(["a"]);
    expect([...toggledKey(start, "b")]).toEqual(["a", "b"]);
    expect([...toggledKey(start, "a")]).toEqual([]);
    expect([...start]).toEqual(["a"]);
  });
});
