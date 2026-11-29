import { type ModelPreset, ProviderInstanceId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { modelPresetHasStaleOptions, moveModelPreset } from "./modelPresets.ts";

const preset = (id: string): ModelPreset => ({
  id,
  name: id,
  modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5" },
});

describe("moveModelPreset", () => {
  const a = preset("a");
  const b = preset("b");
  it("swaps a preset with its neighbor and leaves the ends in place", () => {
    expect(moveModelPreset([a, b], "b", -1).map(({ id }) => id)).toEqual(["b", "a"]);
    expect(moveModelPreset([a, b], "a", -1)).toEqual([a, b]);
    expect(moveModelPreset([a, b], "b", 1)).toEqual([a, b]);
  });
});

describe("modelPresetHasStaleOptions", () => {
  it("has nothing to check without a catalog of options", () => {
    expect(
      modelPresetHasStaleOptions(
        { ...preset("a").modelSelection, options: [{ id: "gone", value: "x" }] },
        [],
      ),
    ).toBe(false);
  });
});
