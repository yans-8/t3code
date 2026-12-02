import { ProviderInstanceId, type ProviderOptionDescriptor } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { composerSpeed, withComposerSpeed } from "./composerSpeed";
import { resolveProviderOptionDescriptors } from "./providerOptions";

describe("composer speed", () => {
  const serviceTier = {
    id: "serviceTier",
    label: "Service Tier",
    type: "select",
    options: [
      { id: "default", label: "Standard", isDefault: true },
      { id: "priority", label: "Fast" },
      { id: "ultrafast", label: "Ultrafast" },
    ],
  } as const satisfies ProviderOptionDescriptor;

  it("uses the advertised tier IDs and preserves the model's other options", () => {
    const selection = {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-6.2-sol",
      options: [
        { id: "reasoning_effort", value: "high" },
        { id: "serviceTier", value: "priority" },
      ],
    };
    const options = withComposerSpeed(selection, serviceTier.id, "ultrafast");
    expect(options).toEqual([
      { id: "reasoning_effort", value: "high" },
      { id: "serviceTier", value: "ultrafast" },
    ]);
    const descriptors = resolveProviderOptionDescriptors({
      capabilities: { optionDescriptors: [serviceTier] },
      selections: options,
    });
    expect(composerSpeed(descriptors)?.current).toEqual({ id: "ultrafast", kind: "ultrafast" });
  });

  it("drops a hidden Ultrafast unless it is the tier in use", () => {
    const withTier = (value: string) =>
      resolveProviderOptionDescriptors({
        capabilities: { optionDescriptors: [serviceTier] },
        selections: [{ id: "serviceTier", value }],
      });
    expect(composerSpeed(withTier("default"), { hideUltrafast: true })?.choices).toEqual([
      { id: "default", kind: "standard" },
      { id: "priority", kind: "fast" },
    ]);
    expect(composerSpeed(withTier("ultrafast"), { hideUltrafast: true })?.choices).toHaveLength(3);
    expect(composerSpeed(withTier("default"))?.choices).toHaveLength(3);
  });

  it("has Standard and Fast for providers that expose a boolean", () => {
    const descriptors = resolveProviderOptionDescriptors({
      capabilities: {
        optionDescriptors: [
          { id: "fastMode", label: "Fast mode", type: "boolean", currentValue: true },
        ],
      },
      selections: undefined,
    });
    expect(composerSpeed(descriptors)).toEqual({
      id: "fastMode",
      choices: [
        { id: false, kind: "standard" },
        { id: true, kind: "fast" },
      ],
      current: { id: false, kind: "standard" },
    });
  });

  it("keeps unfamiliar tiers in the model picker", () => {
    expect(
      composerSpeed([
        {
          ...serviceTier,
          options: [...serviceTier.options, { id: "flex", label: "Flex" }],
        },
      ]),
    ).toBeNull();
  });
});
