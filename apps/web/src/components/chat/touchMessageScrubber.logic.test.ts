import { describe, expect, it } from "vite-plus/test";

import {
  nearestScrubberIndex,
  scrubberFractionalIndex,
  scrubberScrollOffset,
  scrubberTickTopPercent,
} from "./touchMessageScrubber.logic";

describe("scrubberTickTopPercent", () => {
  it("spreads ticks from top to bottom", () => {
    const tops = [0, 1, 2, 3].map((index) => scrubberTickTopPercent(index, 4));
    expect(tops[0]).toBe(0);
    expect(tops[1]).toBeCloseTo(100 / 3);
    expect(tops[2]).toBeCloseTo(200 / 3);
    expect(tops[3]).toBe(100);
    expect(scrubberTickTopPercent(0, 1)).toBe(0);
  });
});

describe("scrubberFractionalIndex", () => {
  const rail = { railTop: 100, railHeight: 300, count: 4 };

  it("maps the finger to a position between ticks", () => {
    expect(scrubberFractionalIndex({ ...rail, pointerY: 100 })).toBe(0);
    expect(scrubberFractionalIndex({ ...rail, pointerY: 250 })).toBe(1.5);
    expect(scrubberFractionalIndex({ ...rail, pointerY: 400 })).toBe(3);
  });

  it("clamps a finger dragged past either end", () => {
    expect(scrubberFractionalIndex({ ...rail, pointerY: 20 })).toBe(0);
    expect(scrubberFractionalIndex({ ...rail, pointerY: 900 })).toBe(3);
  });

  it("stays at the start on a rail with no height", () => {
    expect(scrubberFractionalIndex({ ...rail, railHeight: 0, pointerY: 250 })).toBe(0);
  });
});

describe("nearestScrubberIndex", () => {
  it("lands on the closest tick", () => {
    expect(nearestScrubberIndex(1.49, 4)).toBe(1);
    expect(nearestScrubberIndex(1.5, 4)).toBe(2);
    expect(nearestScrubberIndex(7, 4)).toBe(3);
    expect(nearestScrubberIndex(-1, 4)).toBe(0);
  });
});

describe("scrubberScrollOffset", () => {
  const positions = [0, 400, 1400, 1500];

  it("interpolates between neighbouring messages", () => {
    expect(scrubberScrollOffset(0, positions)).toBe(0);
    expect(scrubberScrollOffset(1.5, positions)).toBe(900);
    expect(scrubberScrollOffset(3, positions)).toBe(1500);
  });

  it("has nothing to scroll to without messages", () => {
    expect(scrubberScrollOffset(0, [])).toBeNull();
  });
});
