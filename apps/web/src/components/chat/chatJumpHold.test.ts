import { describe, expect, it } from "@effect/vitest";
import { createJumpHoldTracker, jumpStepForHold } from "./chatJumpHold";

describe("jumpStepForHold", () => {
  it.each([
    [0, 1],
    [399, 1],
    [400, 2],
    [999, 2],
    [1000, 4],
    [1999, 4],
    [2000, 8],
    [10_000, 8],
  ])("held %i ms moves %i", (heldMs, step) => {
    expect(jumpStepForHold(heldMs)).toBe(step);
  });
});

describe("createJumpHoldTracker", () => {
  const up = (now: number, repeat: boolean, id = "message:previous", code = "ArrowUp") =>
    ({ id, code, repeat, now }) as const;

  it("moves one on the first press and accelerates by hold time", () => {
    const tracker = createJumpHoldTracker();
    expect(tracker.press(up(0, false))).toEqual({
      steps: 1,
      continueHold: false,
      instant: false,
    });
    expect(tracker.press(up(300, true))).toEqual({ steps: 1, continueHold: true, instant: false });
    expect(tracker.press(up(500, true))).toEqual({ steps: 2, continueHold: true, instant: true });
    expect(tracker.press(up(1200, true)).steps).toBe(4);
    expect(tracker.press(up(2500, true)).steps).toBe(8);
  });

  it("restarts on a new press, a direction change and after a reset", () => {
    const tracker = createJumpHoldTracker();
    tracker.press(up(0, false));
    expect(tracker.press(up(1500, true)).steps).toBe(4);
    expect(tracker.press(up(1600, true, "message:next", "ArrowDown")).steps).toBe(1);
    expect(tracker.press(up(3000, false, "message:next", "ArrowDown")).continueHold).toBe(false);
    tracker.reset();
    expect(tracker.press(up(3100, true, "message:next", "ArrowDown"))).toEqual({
      steps: 1,
      continueHold: false,
      instant: false,
    });
  });

  it("keeps the starred hold separate from the sent-message hold", () => {
    const tracker = createJumpHoldTracker();
    tracker.press(up(0, false, "message:previous"));
    expect(tracker.press(up(1500, true, "favorite:previous")).steps).toBe(1);
  });

  it("ends the hold on another key but not on a modifier or the held key", () => {
    const tracker = createJumpHoldTracker();
    tracker.press(up(0, false));
    tracker.noteKeyDown("ShiftLeft");
    tracker.noteKeyDown("ArrowUp");
    expect(tracker.press(up(1500, true)).steps).toBe(4);
    tracker.noteKeyDown("KeyA");
    expect(tracker.press(up(1600, true)).steps).toBe(1);
  });
});
