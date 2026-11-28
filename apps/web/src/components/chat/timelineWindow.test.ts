import { describe, expect, it } from "vite-plus/test";

import type { TimelineEntry } from "../../session-logic";
import { windowTimelineEntries } from "./timelineWindow";

function message(id: string, role: "user" | "assistant"): TimelineEntry {
  return {
    id,
    kind: "message",
    createdAt: "2026-11-28T12:00:00.000Z",
    message: { id, role, text: id, createdAt: "2026-11-28T12:00:00.000Z" },
  } as TimelineEntry;
}

function work(id: string): TimelineEntry {
  return { id, kind: "work", createdAt: "2026-11-28T12:00:00.000Z" } as TimelineEntry;
}

const ids = (entries: ReadonlyArray<TimelineEntry>) => entries.map((entry) => entry.id);
const window = (hidden: ReadonlyArray<string> = []) =>
  ({ lastExchangeOnly: true, hiddenItemIds: new Set(hidden) }) as const;

describe("windowTimelineEntries", () => {
  const entries = [
    message("u1", "user"),
    message("a1", "assistant"),
    work("w1"),
    message("u2", "user"),
    work("w2"),
    message("a2", "assistant"),
  ];

  it("keeps the last exchange and counts the earlier messages", () => {
    const result = windowTimelineEntries(entries, window(), false);
    expect(ids(result.entries)).toEqual(["u2", "w2", "a2"]);
    expect(result.earlierCount).toBe(2);
  });

  it("drops hidden ids, in the window and expanded", () => {
    expect(ids(windowTimelineEntries(entries, window(["a2"]), false).entries)).toEqual([
      "u2",
      "w2",
    ]);
    const expanded = windowTimelineEntries(entries, window(["a1", "a2"]), true);
    expect(ids(expanded.entries)).toEqual(["u1", "w1", "u2", "w2"]);
    expect(expanded.earlierCount).toBe(0);
  });

  it("keeps everything when nothing earlier is a message", () => {
    const single = [work("w0"), message("u1", "user"), message("a1", "assistant")];
    expect(windowTimelineEntries(single, window(), false)).toEqual({
      entries: single,
      earlierCount: 0,
    });
    const noUser = [message("a0", "assistant"), work("w1")];
    expect(windowTimelineEntries(noUser, window(), false).entries).toEqual(noUser);
  });

  it("counts a hidden earlier message as shown elsewhere", () => {
    const result = windowTimelineEntries(entries, window(["a1"]), false);
    expect(ids(result.entries)).toEqual(["u2", "w2", "a2"]);
    expect(result.earlierCount).toBe(1);
  });
});
