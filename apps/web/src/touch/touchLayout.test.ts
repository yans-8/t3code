import { describe, expect, it } from "vite-plus/test";

import { resolveTouchLayout } from "./touchLayout";

describe("resolveTouchLayout", () => {
  it("stays off on a Mac with a mouse", () => {
    expect(resolveTouchLayout({ mode: "auto", coarsePointer: false, narrow: false })).toEqual({
      touch: false,
      phone: false,
      tablet: false,
    });
  });
  it("turns on for a touch screen and splits phone from tablet by width", () => {
    expect(resolveTouchLayout({ mode: "auto", coarsePointer: true, narrow: true }).phone).toBe(
      true,
    );
    expect(resolveTouchLayout({ mode: "auto", coarsePointer: true, narrow: false }).tablet).toBe(
      true,
    );
  });
  it("honors on and off over the pointer", () => {
    expect(resolveTouchLayout({ mode: "on", coarsePointer: false, narrow: true }).phone).toBe(true);
    expect(resolveTouchLayout({ mode: "off", coarsePointer: true, narrow: true }).touch).toBe(
      false,
    );
  });
});
