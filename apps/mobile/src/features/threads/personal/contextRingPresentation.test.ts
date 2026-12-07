import { describe, expect, it } from "vite-plus/test";
import { contextRingPresentation } from "./contextRingPresentation";

describe("single phone context indicator", () => {
  const base = {
    used: 60,
    continuing: false,
    supported: true,
    canReview: true,
    stoppingPoint: true,
    suggestionThresholdPercent: 80,
  };
  it("keeps ordinary context quiet", () =>
    expect(contextRingPresentation(base)).toEqual({ visible: false, suggest: false, tone: null }));
  it("honors a configured threshold below the ordinary ring floor", () =>
    expect(contextRingPresentation({ ...base, suggestionThresholdPercent: 55 })).toEqual({
      visible: true,
      suggest: true,
      tone: "warning",
    }));
  it("keeps a critical percentage visible even while continuation is unavailable", () =>
    expect(contextRingPresentation({ ...base, used: 95, stoppingPoint: false })).toEqual({
      visible: true,
      suggest: false,
      tone: "error",
    }));
  it("does not hide an ongoing continuation", () =>
    expect(contextRingPresentation({ ...base, continuing: true })).toMatchObject({
      visible: true,
    }));
});
