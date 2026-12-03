import { describe, expect, it } from "vite-plus/test";

import {
  endOfDayRowDetail,
  isDayStartOnPreviousCalendarDay,
  isUpcomingEndOfDayRow,
  runWithConcurrency,
  toggledKey,
} from "./today.logic";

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
