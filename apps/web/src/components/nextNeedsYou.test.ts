import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";

import {
  countOtherNeedsYou,
  needsYouSinceMs,
  orderNeedsYouQueue,
  resolveNextNeedsYou,
  resolveNextNeedsYouSessionAfterRoute,
  shouldAdvanceNextNeedsYou,
} from "./nextNeedsYou";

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

describe("Needs You section order", () => {
  it("visits decisions before unread replies and quiet runs, even when they are newer", () => {
    const entries = orderNeedsYouQueue([
      { key: "quiet", kind: "quiet", sinceMs: 10 },
      { key: "decision-new", kind: "decision", sinceMs: 40 },
      { key: "reply", kind: "review", sinceMs: 20 },
      { key: "decision-old", kind: "decision", sinceMs: 30 },
    ]);
    expect(entries.map(({ key }) => key)).toEqual([
      "decision-old",
      "decision-new",
      "reply",
      "quiet",
    ]);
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
