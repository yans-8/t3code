import { describe, expect, it } from "vite-plus/test";

import { hasActiveTextSelection } from "./messageActionSheet.logic";

describe("hasActiveTextSelection", () => {
  it("is true only for a non-empty selection", () => {
    expect(hasActiveTextSelection(null)).toBe(false);
    expect(hasActiveTextSelection({ isCollapsed: true })).toBe(false);
    expect(hasActiveTextSelection({ isCollapsed: false })).toBe(true);
  });
});
