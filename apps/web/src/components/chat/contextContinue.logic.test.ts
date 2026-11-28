import { describe, expect, it } from "vite-plus/test";

import {
  contextMeterTone,
  contextUsedPercent,
  shouldSuggestContinue,
} from "./contextContinue.logic";

describe("contextUsedPercent", () => {
  it("is null without a reported limit", () => {
    expect(contextUsedPercent(null)).toBeNull();
    expect(contextUsedPercent({ usedTokens: 1_000, maxTokens: null })).toBeNull();
    expect(contextUsedPercent({ usedTokens: 1_000, maxTokens: 0 })).toBeNull();
  });

  it("rounds and clamps to 0 through 100", () => {
    expect(contextUsedPercent({ usedTokens: 124_600, maxTokens: 200_000 })).toBe(62);
    expect(contextUsedPercent({ usedTokens: 300_000, maxTokens: 200_000 })).toBe(100);
    expect(contextUsedPercent({ usedTokens: -5, maxTokens: 200_000 })).toBe(0);
  });
});

describe("contextMeterTone", () => {
  it("warns at 80 and errors at 90", () => {
    expect(contextMeterTone(79)).toBeNull();
    expect(contextMeterTone(80)).toBe("warning");
    expect(contextMeterTone(90)).toBe("error");
  });
});

describe("shouldSuggestContinue", () => {
  const base = {
    usedPercent: 65,
    thresholdPercent: 60,
    atStoppingPoint: true,
    dismissedAtPercent: null,
  };

  it("suggests at a stopping point once usage reaches the threshold", () => {
    expect(shouldSuggestContinue(base)).toBe(true);
    expect(shouldSuggestContinue({ ...base, usedPercent: 60 })).toBe(true);
    expect(shouldSuggestContinue({ ...base, usedPercent: 59 })).toBe(false);
  });

  it("never interrupts running or waiting work", () => {
    expect(shouldSuggestContinue({ ...base, atStoppingPoint: false })).toBe(false);
  });

  it("stays off when disabled or usage is unknown", () => {
    expect(shouldSuggestContinue({ ...base, thresholdPercent: 0 })).toBe(false);
    expect(shouldSuggestContinue({ ...base, usedPercent: null })).toBe(false);
  });

  it("holds a dismissal until usage reaches the next ten-point step", () => {
    expect(shouldSuggestContinue({ ...base, usedPercent: 68, dismissedAtPercent: 62 })).toBe(false);
    expect(shouldSuggestContinue({ ...base, usedPercent: 70, dismissedAtPercent: 62 })).toBe(true);
  });
});
