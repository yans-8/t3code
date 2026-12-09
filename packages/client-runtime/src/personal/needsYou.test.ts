import * as DateTime from "effect/DateTime";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  countOtherNeedsYou,
  createNextNeedsYouSession,
  formatNeedsYouBadge,
  listNeedsYouThreads,
  listStillWorkingThreads,
  nextNeedsYouSnoozeWakeMs,
  resolveNeedsYouReason,
  needsYouSinceMs,
  orderNeedsYouQueue,
  resolveNextNeedsYou,
  resolveNextNeedsYouSessionAfterRoute,
  shouldAdvanceNextNeedsYou,
} from "./needsYou.ts";

const queue = [{ key: "env:a" }, { key: "env:b" }, { key: "env:c" }];

describe("resolveNextNeedsYou", () => {
  it("opens the oldest from a thread that does not need the user", () => {
    expect(resolveNextNeedsYou(queue, "env:other")?.key).toBe("env:a");
    expect(resolveNextNeedsYou(queue, null)?.key).toBe("env:a");
  });

  it("skips the open thread and wraps to the oldest", () => {
    expect(resolveNextNeedsYou(queue, "env:a")?.key).toBe("env:b");
    expect(resolveNextNeedsYou(queue, "env:c")?.key).toBe("env:a");
  });

  it("is null when nothing else needs the user", () => {
    expect(resolveNextNeedsYou([], "env:a")).toBeNull();
    expect(resolveNextNeedsYou([{ key: "env:a" }], "env:a")).toBeNull();
  });
});

describe("orderNeedsYouQueue", () => {
  it("puts the longest wait first and breaks ties by key", () => {
    const entry = (key: string, sinceMs: number) => ({
      key,
      sinceMs,
      ref: {} as never,
    });
    expect(
      orderNeedsYouQueue([entry("env:c", 30), entry("env:b", 10), entry("env:a", 10)]).map(
        (item) => item.key,
      ),
    ).toEqual(["env:a", "env:b", "env:c"]);
  });
});

describe("needsYouSinceMs", () => {
  const thread = (pendingRuntimeRequest: object | null) =>
    ({
      updatedAt: "2026-01-02T00:00:00.000Z",
      source: { pendingRuntimeRequest },
    }) as unknown as Parameters<typeof needsYouSinceMs>[0];

  it("uses when the open request was made", () => {
    const createdAt = DateTime.makeUnsafe("2026-01-01T00:00:00.000Z");
    expect(needsYouSinceMs(thread({ kind: "command", createdAt }))).toBe(
      Date.parse("2026-01-01T00:00:00.000Z"),
    );
  });

  it("falls back to the last activity", () => {
    expect(needsYouSinceMs(thread(null))).toBe(Date.parse("2026-01-02T00:00:00.000Z"));
  });
});

describe("countOtherNeedsYou", () => {
  it("leaves out the open thread", () => {
    expect(countOtherNeedsYou(queue, "env:b")).toBe(2);
    expect(countOtherNeedsYou(queue, null)).toBe(3);
  });
});

describe("Next session", () => {
  it("advances once the thread Next opened stops needing the user", () => {
    expect(
      shouldAdvanceNextNeedsYou({
        sessionKey: "env:b",
        openKey: "env:b",
        queue: queue.slice(0, 1),
      }),
    ).toBe(true);
  });

  it("waits while the thread still needs the user or before it opens", () => {
    expect(shouldAdvanceNextNeedsYou({ sessionKey: "env:b", openKey: "env:b", queue })).toBe(false);
    expect(shouldAdvanceNextNeedsYou({ sessionKey: "env:b", openKey: "env:a", queue: [] })).toBe(
      false,
    );
  });

  it("never advances without a session", () => {
    expect(shouldAdvanceNextNeedsYou({ sessionKey: null, openKey: "env:b", queue: [] })).toBe(
      false,
    );
  });

  it("ends when the user opens another thread", () => {
    expect(resolveNextNeedsYouSessionAfterRoute("env:b", "env:b")).toBe("env:b");
    expect(resolveNextNeedsYouSessionAfterRoute("env:b", "env:c")).toBeNull();
    expect(resolveNextNeedsYouSessionAfterRoute("env:b", null)).toBeNull();
  });
});

describe("resolveNeedsYouReason", () => {
  const base = {
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    runtime: null,
    hasActionableProposedPlan: false,
    interactionMode: "default" as const,
    latestRun: null,
    source: { pendingRuntimeRequest: null },
  } as unknown as Parameters<typeof resolveNeedsYouReason>[0];
  const asking = (kind: string, extra: object = {}) =>
    ({
      ...base,
      source: { pendingRuntimeRequest: { kind, ...extra } },
    }) as unknown as Parameters<typeof resolveNeedsYouReason>[0];

  it("is null for a thread that is not waiting on the user", () => {
    expect(resolveNeedsYouReason(base)).toBeNull();
  });

  it("names the approval by its request kind", () => {
    expect(resolveNeedsYouReason({ ...asking("command"), hasPendingApprovals: true })).toBe(
      "Approve a command",
    );
    expect(resolveNeedsYouReason({ ...asking("file-change"), hasPendingApprovals: true })).toBe(
      "Approve file changes",
    );
  });

  it("tells a sign-in or secret card from an ordinary question", () => {
    expect(resolveNeedsYouReason({ ...asking("user_input"), hasPendingUserInput: true })).toBe(
      "Answer a question",
    );
    expect(
      resolveNeedsYouReason({
        ...asking("user_input", { userOnly: true }),
        hasPendingUserInput: true,
      }),
    ).toBe("Sign in or enter a secret");
  });

  it("covers subagent requests and guest messages", () => {
    expect(resolveNeedsYouReason({ ...base, pendingSubagentRequest: "approval" })).toBe(
      "Approve a subagent's request",
    );
    expect(resolveNeedsYouReason({ ...base, pendingGuestMessageCount: 2 })).toBe(
      "Review a guest message",
    );
  });
});

describe("listNeedsYouThreads", () => {
  const thread = (id: string, overrides: object = {}) =>
    ({
      environmentId: "env",
      id,
      archivedAt: null,
      settledOverride: null,
      snoozedUntil: null,
      lineage: { parentThreadId: null, relationshipToParent: null },
      hasPendingApprovals: false,
      hasPendingUserInput: false,
      pendingSubagentRequest: null,
      pendingGuestMessageCount: 0,
      runtime: null,
      hasActionableProposedPlan: false,
      interactionMode: "default",
      latestRun: null,
      updatedAt: "2026-01-02T00:00:00.000Z",
      source: { pendingRuntimeRequest: null },
      ...overrides,
    }) as unknown as Parameters<typeof listNeedsYouThreads>[0][number];
  const now = "2026-01-03T00:00:00.000Z";

  it("lists waiting and stuck threads, oldest first, and skips settled, snoozed and archived", () => {
    const entries = listNeedsYouThreads(
      [
        thread("approval", { hasPendingApprovals: true, updatedAt: "2026-01-02T05:00:00.000Z" }),
        thread("idle"),
        thread("stuck"),
        thread("settled", { hasPendingApprovals: true, settledOverride: "settled" }),
        thread("snoozed", { snoozedUntil: "2026-02-01T00:00:00.000Z" }),
        thread("archived", { hasPendingApprovals: true, archivedAt: now }),
      ],
      new Set(),
      now,
      new Map([
        ["env:stuck", { runId: "run" as never, lastEventAt: Date.parse(now) - 1 }],
        ["env:snoozed", { runId: "run" as never, lastEventAt: 0 }],
      ]),
    );
    expect(entries.map((entry) => entry.key)).toEqual(["env:approval", "env:stuck"]);
  });

  it("retains a held send after the other batch item completes, until the receipt clears it", () => {
    const holds = new Map([["env:mail", { reason: "Recipient changed", sinceMs: 1 }]]);
    const rows = [thread("mail"), thread("review", { hasPendingApprovals: true })];
    const read = (threads: typeof rows) =>
      listNeedsYouThreads(threads, new Set(), now, new Map(), true, holds);
    expect(read(rows).map((row) => row.key)).toEqual(["env:mail", "env:review"]);
    const remaining = read([thread("mail"), thread("review")]);
    expect(remaining).toMatchObject([{ key: "env:mail", heldReason: "Recipient changed" }]);
    expect(
      shouldAdvanceNextNeedsYou({ sessionKey: "env:mail", openKey: "env:mail", queue: remaining }),
    ).toBe(false);
    holds.clear();
    expect(read([thread("mail")])).toEqual([]);
  });

  it("queues unseen completions for review when enabled", () => {
    const completedAt = "2026-01-02T12:00:00.000Z";
    const latestRun = { status: "completed", completedAt, runId: "finished" };
    const threads = [
      thread("unseen", { latestRun, lastVisitedAt: null }),
      thread("visited", { latestRun, lastVisitedAt: completedAt }),
      thread("legacy", { latestRun }),
      thread("failed", { latestRun: { ...latestRun, status: "failed" }, lastVisitedAt: null }),
      thread("approval", { latestRun, lastVisitedAt: null, hasPendingApprovals: true }),
    ];
    expect(listNeedsYouThreads(threads, new Set(), now, new Map()).map(({ key }) => key)).toEqual([
      "env:approval",
    ]);
    const entries = listNeedsYouThreads(threads, new Set(), now, new Map(), true);
    expect(entries.map(({ key, reviewCompletion }) => [key, reviewCompletion])).toEqual([
      ["env:approval", undefined],
      ["env:unseen", true],
    ]);
  });

  it("leaves out threads shown under their parent", () => {
    expect(
      listNeedsYouThreads(
        [thread("task", { hasPendingApprovals: true })],
        new Set(["env\u0000task"]),
        now,
        new Map(),
      ),
    ).toEqual([]);
  });
});

describe("listStillWorkingThreads", () => {
  const thread = (id: string, overrides: object = {}) =>
    ({
      environmentId: "env",
      id,
      archivedAt: null,
      snoozedUntil: null,
      lineage: { parentThreadId: null, relationshipToParent: null },
      latestUserMessageAt: null,
      updatedAt: "2026-01-02T00:00:00.000Z",
      ...overrides,
    }) as unknown as Parameters<typeof listStillWorkingThreads>[0][number];
  const now = "2026-01-03T00:00:00.000Z";

  it("lists running threads newest first, leaving out Needs you, archived and snoozed", () => {
    const entries = listStillWorkingThreads(
      [
        thread("older", { latestUserMessageAt: "2026-01-02T01:00:00.000Z" }),
        thread("newer", { latestUserMessageAt: "2026-01-02T09:00:00.000Z" }),
        thread("waiting"),
        thread("archived", { archivedAt: now }),
        thread("snoozed", { snoozedUntil: "2026-02-01T00:00:00.000Z" }),
      ],
      new Set(),
      new Set(["env:waiting"]),
      now,
    );
    expect(entries.map((entry) => entry.key)).toEqual(["env:newer", "env:older"]);
  });
});

describe("createNextNeedsYouSession", () => {
  const setup = (autoAdvance: boolean) => {
    let current = [...queue].map((entry) => ({ ...entry, ref: {} as never, sinceMs: 0 }));
    const opened: string[] = [];
    let nothing = 0;
    const session = createNextNeedsYouSession({
      readQueue: () => current,
      open: (entry) => opened.push(entry.key),
      onNothingElse: () => {
        nothing += 1;
      },
      autoAdvance: () => autoAdvance,
    });
    return {
      session,
      opened,
      nothingCount: () => nothing,
      setQueue: (keys: string[]) => {
        current = current.filter((entry) => keys.includes(entry.key));
      },
    };
  };

  it("opens the oldest and advances after the user acts there", () => {
    const { session, opened, setQueue } = setup(true);
    session.goNext();
    expect(opened).toEqual(["env:a"]);
    session.openKeyChanged("env:a");
    setQueue(["env:b", "env:c"]);
    session.queueChanged([{ key: "env:b" }, { key: "env:c" }]);
    expect(opened).toEqual(["env:a", "env:b"]);
  });

  it("keeps a completed thread open after it is marked as viewed", () => {
    const { session, opened } = setup(true);
    session.openEntry({ key: "env:a", ref: {} as never, sinceMs: 0, reviewCompletion: true });
    session.openKeyChanged("env:a");
    session.queueChanged([{ key: "env:b" }]);
    expect(opened).toEqual(["env:a"]);
  });

  it("stays put when auto-advance is off, and after the user went elsewhere", () => {
    const off = setup(false);
    off.session.goNext();
    off.session.openKeyChanged("env:a");
    off.session.queueChanged([{ key: "env:b" }]);
    expect(off.opened).toEqual(["env:a"]);

    const moved = setup(true);
    moved.session.goNext();
    moved.session.openKeyChanged("env:a");
    moved.session.openKeyChanged("env:other");
    moved.session.queueChanged([{ key: "env:b" }]);
    expect(moved.opened).toEqual(["env:a"]);
  });

  it("treats opening a row of the queue as a Next session", () => {
    const { session, opened, setQueue } = setup(true);
    session.openEntry({ key: "env:b", ref: {} as never, sinceMs: 0 });
    session.openKeyChanged("env:b");
    setQueue(["env:a", "env:c"]);
    session.queueChanged([{ key: "env:a" }, { key: "env:c" }]);
    expect(opened).toEqual(["env:b", "env:a"]);
  });

  it("says so when nothing else needs the user", () => {
    const { session, nothingCount, setQueue } = setup(true);
    setQueue(["env:a"]);
    session.openKeyChanged("env:a");
    session.goNext();
    expect(nothingCount()).toBe(1);
  });

  it("distinguishes manual empty Next from auto-advance clearing the last item and honors delay", () => {
    vi.useFakeTimers();
    try {
      let current = [...queue].map((entry) => ({ ...entry, ref: {} as never, sinceMs: 0 }));
      const opened: string[] = [];
      const autoOpened: string[] = [];
      const nothingReasons: Array<"manual" | "auto"> = [];
      const session = createNextNeedsYouSession({
        readQueue: () => current,
        open: (entry) => opened.push(entry.key),
        onAutoAdvance: (entry) => autoOpened.push(entry.key),
        onNothingElse: (reason) => nothingReasons.push(reason),
        autoAdvance: () => true,
        autoAdvanceDelayMs: 350,
      });

      session.goNext();
      session.openKeyChanged("env:a");
      current = current.filter((entry) => entry.key === "env:b");
      session.queueChanged(current);
      // Should pause for 350ms before auto-advancing.
      expect(opened).toEqual(["env:a"]);
      vi.advanceTimersByTime(349);
      expect(opened).toEqual(["env:a"]);
      vi.advanceTimersByTime(1);
      expect(opened).toEqual(["env:a", "env:b"]);
      expect(autoOpened).toEqual(["env:b"]);

      // Clearing the last item fires onNothingElse("auto") after delay.
      session.openKeyChanged("env:b");
      current = [];
      session.queueChanged(current);
      vi.advanceTimersByTime(350);
      expect(nothingReasons).toEqual(["auto"]);

      // Manual goNext on empty fires onNothingElse("manual").
      session.goNext();
      expect(nothingReasons).toEqual(["auto", "manual"]);

      // Navigating away before delay cancels auto-advance.
      current = [
        { key: "env:a", ref: {} as never, sinceMs: 0 },
        { key: "env:b", ref: {} as never, sinceMs: 0 },
      ];
      session.goNext();
      session.openKeyChanged("env:a");
      current = [{ key: "env:b", ref: {} as never, sinceMs: 0 }];
      session.queueChanged(current);
      session.openKeyChanged("env:other");
      vi.advanceTimersByTime(400);
      expect(opened).toEqual(["env:a", "env:b", "env:a"]);
      session.dispose();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("nextNeedsYouSnoozeWakeMs", () => {
  const nowMs = Date.parse("2026-01-03T00:00:00.000Z");
  it("picks the earliest future snooze across active threads", () => {
    expect(
      nextNeedsYouSnoozeWakeMs(
        [
          { archivedAt: null, settledOverride: null, snoozedUntil: "2026-01-02T23:00:00.000Z" },
          {
            archivedAt: "2026-01-02T00:00:00.000Z",
            settledOverride: null,
            snoozedUntil: "2026-01-03T00:01:00.000Z",
          },
          {
            archivedAt: null,
            settledOverride: "settled",
            snoozedUntil: "2026-01-03T00:02:00.000Z",
          },
          { archivedAt: null, settledOverride: null, snoozedUntil: "2026-01-03T01:00:00.000Z" },
          { archivedAt: null, settledOverride: null, snoozedUntil: "2026-01-03T00:15:00.000Z" },
          { archivedAt: null, settledOverride: null, snoozedUntil: null },
        ],
        nowMs,
      ),
    ).toBe(Date.parse("2026-01-03T00:15:00.000Z"));
  });

  it("returns null when no future snooze exists", () => {
    expect(
      nextNeedsYouSnoozeWakeMs(
        [{ archivedAt: null, settledOverride: null, snoozedUntil: "2026-01-03T00:00:00.000Z" }],
        nowMs,
      ),
    ).toBeNull();
  });
});

describe("formatNeedsYouBadge", () => {
  it("hides at zero and caps at 9+", () => {
    expect(formatNeedsYouBadge(0)).toBeNull();
    expect(formatNeedsYouBadge(4)).toBe("4");
    expect(formatNeedsYouBadge(12)).toBe("9+");
  });
});
