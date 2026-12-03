import { describe, expect, it } from "vite-plus/test";

import { isShortTypingViewport } from "./short-typing-viewport";

describe("isShortTypingViewport", () => {
  it("is short on the folded Duo with the keyboard up", () => {
    expect(
      isShortTypingViewport({ keyboardVisible: true, keyboardHeight: 303, windowHeight: 678 }),
    ).toBe(true);
  });

  it("keeps the extra rows on a portrait iPhone", () => {
    expect(
      isShortTypingViewport({ keyboardVisible: true, keyboardHeight: 336, windowHeight: 874 }),
    ).toBe(false);
  });

  it("is never short while the keyboard is down", () => {
    expect(
      isShortTypingViewport({ keyboardVisible: false, keyboardHeight: 0, windowHeight: 678 }),
    ).toBe(false);
    expect(
      isShortTypingViewport({ keyboardVisible: true, keyboardHeight: 0, windowHeight: 678 }),
    ).toBe(false);
  });
});
