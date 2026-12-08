import { describe, expect, it, vi } from "vite-plus/test";
import { createStreamingDisplay, nextStreamingText } from "./useStreamingDisplayText";

describe("streaming display", () => {
  it("reveals a long burst in bounded word chunks without losing text or replaying prior words", () => {
    const opening = "Already visible. ";
    const target = opening + "A long streaming paragraph with several words. ".repeat(100);
    let shown = opening;
    for (let frames = 5; frames > 0; frames--) {
      const next = nextStreamingText(shown, target, frames);
      expect(next.startsWith(shown)).toBe(true);
      expect(target.startsWith(next)).toBe(true);
      expect(next.length).toBeGreaterThan(shown.length);
      if (frames > 1) expect(next).not.toBe(target);
      shown = next;
    }
    expect(shown).toBe(target);
  });

  it("catches up despite continuous arrivals and flushes completion/corrections immediately", () => {
    vi.useFakeTimers();
    try {
      const store = createStreamingDisplay("First. ");
      const listener = vi.fn();
      const unsubscribe = store.subscribe(listener);
      let target = "First. ";
      for (let index = 0; index < 5; index++) {
        target += "More words arriving faster than the display. ".repeat(20);
        store.update(target, true);
        vi.advanceTimersByTime(32);
      }
      expect(store.getSnapshot()).toBe(target);
      expect(listener).toHaveBeenCalledTimes(5);
      expect(vi.getTimerCount()).toBe(0);
      store.update(target + "final suffix", true);
      expect(vi.getTimerCount()).toBe(1);
      store.update(target + "final suffix", false);
      expect(store.getSnapshot()).toBe(target + "final suffix");
      expect(vi.getTimerCount()).toBe(0);
      store.update("Corrected response", true);
      expect(store.getSnapshot()).toBe("Corrected response");
      store.update("Corrected response " + "more ".repeat(50), true);
      unsubscribe();
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });
});
