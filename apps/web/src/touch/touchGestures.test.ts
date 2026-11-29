import { describe, expect, it } from "vite-plus/test";

import {
  movedBeyond,
  resolveSwipeAxis,
  resolveSwipeOffset,
  resolveSwipeRelease,
  restingSwipeOffset,
  type SwipeBounds,
} from "./touchGestures.logic";

const bounds: SwipeBounds = { leadingWidth: 76, trailingWidth: 152, rowWidth: 300 };

describe("movedBeyond", () => {
  it("measures straight-line travel", () => {
    expect(movedBeyond({ x: 0, y: 0 }, { x: 6, y: 8 }, 10)).toBe(false);
    expect(movedBeyond({ x: 0, y: 0 }, { x: 7, y: 8 }, 10)).toBe(true);
  });
});

describe("resolveSwipeAxis", () => {
  it("waits for 8px before deciding", () => {
    expect(resolveSwipeAxis({ x: 0, y: 0 }, { x: 7, y: 3 })).toBeNull();
    expect(resolveSwipeAxis({ x: 0, y: 0 }, { x: 8, y: 3 })).toBe("horizontal");
    expect(resolveSwipeAxis({ x: 0, y: 0 }, { x: 3, y: -9 })).toBe("vertical");
  });

  it("treats a diagonal tie as a scroll", () => {
    expect(resolveSwipeAxis({ x: 0, y: 0 }, { x: 9, y: 9 })).toBe("vertical");
  });
});

describe("resolveSwipeOffset", () => {
  it("follows a right swipe up to the row's width", () => {
    expect(resolveSwipeOffset(120, bounds)).toBe(120);
    expect(resolveSwipeOffset(400, bounds)).toBe(300);
  });

  it("resists a left swipe past the trailing actions", () => {
    expect(resolveSwipeOffset(-100, bounds)).toBe(-100);
    expect(resolveSwipeOffset(-192, bounds)).toBe(-162);
  });

  it("stays put on a side without actions", () => {
    expect(resolveSwipeOffset(50, { ...bounds, leadingWidth: 0 })).toBe(0);
    expect(resolveSwipeOffset(-50, { ...bounds, trailingWidth: 0 })).toBe(0);
  });
});

describe("resolveSwipeRelease", () => {
  it("runs the leading action past 60% of the row", () => {
    expect(resolveSwipeRelease(180, bounds)).toBe("full");
    expect(resolveSwipeRelease(179, bounds)).toBe("leading");
  });

  it("opens a side past half its actions and closes otherwise", () => {
    expect(resolveSwipeRelease(38, bounds)).toBe("leading");
    expect(resolveSwipeRelease(37, bounds)).toBe("closed");
    expect(resolveSwipeRelease(-76, bounds)).toBe("trailing");
    expect(resolveSwipeRelease(-75, bounds)).toBe("closed");
    expect(resolveSwipeRelease(0, bounds)).toBe("closed");
  });

  it("never opens the trailing side into a full swipe", () => {
    expect(resolveSwipeRelease(-300, bounds)).toBe("trailing");
  });
});

describe("restingSwipeOffset", () => {
  it("rests each release at its side's width", () => {
    expect(restingSwipeOffset("full", bounds)).toBe(300);
    expect(restingSwipeOffset("leading", bounds)).toBe(76);
    expect(restingSwipeOffset("trailing", bounds)).toBe(-152);
    expect(restingSwipeOffset("closed", bounds)).toBe(0);
  });
});
