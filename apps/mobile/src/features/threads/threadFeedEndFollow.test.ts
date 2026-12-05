import { describe, expect, it } from "vite-plus/test";

import { holdsReplyStart, REPLY_HOLD_LEFT_END_PX, replyHoldStep } from "./threadFeedEndFollow";

describe("holdsReplyStart", () => {
  it("holds only a sent turn's reply under Stay at the start, until released", () => {
    expect(holdsReplyStart("start", "m1", null)).toBe(true);
    expect(holdsReplyStart("follow", "m1", null)).toBe(false);
    expect(holdsReplyStart("start", null, null)).toBe(false);
    expect(holdsReplyStart("start", "m1", "m1")).toBe(false);
    // A new send anchors a new turn, which holds again.
    expect(holdsReplyStart("start", "m2", "m1")).toBe(true);
  });
});

describe("replyHoldStep", () => {
  it("releases only after the reply grew past the end and the reader came back", () => {
    // Right after the send the list sits at its end (the anchored end space).
    let step = replyHoldStep(false, { distanceFromEnd: 0, isAtEnd: true });
    expect(step).toEqual({ leftEnd: false, release: false });
    // Settling jitter is not leaving the end.
    step = replyHoldStep(step.leftEnd, { distanceFromEnd: REPLY_HOLD_LEFT_END_PX, isAtEnd: false });
    expect(step).toEqual({ leftEnd: false, release: false });
    // The reply outgrows the screen below the held message.
    step = replyHoldStep(step.leftEnd, { distanceFromEnd: 600, isAtEnd: false });
    expect(step).toEqual({ leftEnd: true, release: false });
    // Near but not at the end keeps holding.
    step = replyHoldStep(step.leftEnd, { distanceFromEnd: 20, isAtEnd: false });
    expect(step).toEqual({ leftEnd: true, release: false });
    // Scrolling to the end follows again.
    expect(replyHoldStep(step.leftEnd, { distanceFromEnd: 0, isAtEnd: true })).toEqual({
      leftEnd: true,
      release: true,
    });
  });
});
