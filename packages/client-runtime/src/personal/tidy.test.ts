// @effect-diagnostics globalDate:off - Fixtures build local wall-clock times.
import { CommandId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import { isArchiveRecommendation, isRetitleCandidate, sortByRecentActivity } from "./tidy.ts";

const DAY = 86_400_000;
const now = Date.parse("2026-11-28T12:00:00.000Z");
const daysAgo = (days: number) => new Date(now - days * DAY).toISOString();

function thread(overrides: Record<string, unknown> = {}, source: Record<string, unknown> = {}) {
  return {
    archivedAt: null,
    deletedAt: null,
    latestRun: {
      runId: "run-1",
      status: "completed",
      requestedAt: daysAgo(10),
      startedAt: daysAgo(10),
      completedAt: daysAgo(10),
      assistantMessageId: null,
    },
    latestUserMessageAt: daysAgo(10),
    titleRegeneration: null,
    updatedAt: daysAgo(10),
    pinnedAt: null,
    snoozedUntil: null,
    runtime: null,
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingSubagentRequest: null,
    pendingGuestMessageCount: 0,
    blockedOnThreadWait: false,
    hasActionableProposedPlan: false,
    pendingBackgroundTasks: [],
    ...overrides,
    source: { titleRenamed: undefined, lastTitleRegeneration: null, ...source },
  } as unknown as Parameters<typeof isRetitleCandidate>[0];
}

const generatedAt = (iso: string) => ({
  status: "renamed" as const,
  requestId: CommandId.make("request-1"),
  completedAt: DateTime.makeUnsafe(iso),
});

describe("isRetitleCandidate", () => {
  it("offers a generated title whose conversation moved on", () => {
    expect(isRetitleCandidate(thread())).toBe(true);
    expect(
      isRetitleCandidate(thread({}, { lastTitleRegeneration: generatedAt(daysAgo(12)) })),
    ).toBe(true);
  });

  it("never offers a title the user chose", () => {
    expect(isRetitleCandidate(thread({}, { titleRenamed: true }))).toBe(false);
  });

  it("skips titles regenerated since the last message, ones in flight, and empty threads", () => {
    expect(isRetitleCandidate(thread({}, { lastTitleRegeneration: generatedAt(daysAgo(5)) }))).toBe(
      false,
    );
    expect(
      isRetitleCandidate(thread({ titleRegeneration: { requestId: "r", startedAt: daysAgo(0) } })),
    ).toBe(false);
    expect(isRetitleCandidate(thread({ latestUserMessageAt: null }))).toBe(false);
    expect(isRetitleCandidate(thread({ archivedAt: daysAgo(1) }))).toBe(false);
  });
});

describe("isArchiveRecommendation", () => {
  const seen = { nowMs: now, idleDays: 7, lastVisitedAt: daysAgo(9), ready: true };

  it("suggests a finished, seen thread idle past the threshold", () => {
    expect(isArchiveRecommendation(thread(), seen)).toBe(true);
  });

  it("waits until the thread has been idle long enough", () => {
    expect(isArchiveRecommendation(thread(), { ...seen, idleDays: 14 })).toBe(false);
    expect(isArchiveRecommendation(thread({ latestUserMessageAt: daysAgo(2) }), seen)).toBe(false);
  });

  it("keeps an unread result, including one never opened", () => {
    expect(isArchiveRecommendation(thread(), { ...seen, lastVisitedAt: daysAgo(11) })).toBe(false);
    expect(isArchiveRecommendation(thread(), { ...seen, lastVisitedAt: undefined })).toBe(false);
  });

  it.each([
    ["pinned", { pinnedAt: daysAgo(20) }],
    ["snoozed", { snoozedUntil: new Date(now + DAY).toISOString() }],
    ["holding a plan", { hasActionableProposedPlan: true }],
    ["running background work", { pendingBackgroundTasks: [{ id: "task" }] }],
    ["failed", { latestRun: { ...thread().latestRun, status: "failed" } }],
    ["never run", { latestRun: null }],
    ["archived", { archivedAt: daysAgo(1) }],
  ])("never suggests a thread that is %s", (_label, overrides) => {
    expect(isArchiveRecommendation(thread(overrides), seen)).toBe(false);
  });

  it("never suggests a thread its client does not read as ready", () => {
    expect(isArchiveRecommendation(thread(), { ...seen, ready: false })).toBe(false);
  });

  it("suggests a thread whose snooze already woke", () => {
    expect(isArchiveRecommendation(thread({ snoozedUntil: daysAgo(8) }), seen)).toBe(true);
  });
});

describe("sortByRecentActivity", () => {
  it("puts the most recently active first", () => {
    const old = thread({ latestUserMessageAt: daysAgo(30) });
    const recent = thread({ latestUserMessageAt: daysAgo(1) });
    expect(sortByRecentActivity([old, recent])).toEqual([recent, old]);
  });
});
