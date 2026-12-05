import { ProviderInstanceId, type ProviderOptionDescriptor } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { composerModelDescriptors, composerSpeed, withComposerSpeed } from "./composerSpeed";
import { resolveProviderOptionDescriptors, withSupportedResponseSpeed } from "./providerOptions";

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
    const options = withComposerSpeed(selection, serviceTier.id, "default");
    expect(options).toEqual([
      { id: "reasoning_effort", value: "high" },
      { id: "serviceTier", value: "default" },
    ]);
    const descriptors = resolveProviderOptionDescriptors({
      capabilities: { optionDescriptors: [serviceTier] },
      selections: options,
    });
    expect(composerSpeed(descriptors)?.current).toEqual({ id: "default", kind: "standard" });
  });

  it("shows only Standard and Fast on an older host even with Ultrafast selected", () => {
    const descriptors = resolveProviderOptionDescriptors({
      capabilities: { optionDescriptors: [serviceTier] },
      selections: [{ id: "serviceTier", value: "ultrafast" }],
    });
    expect(composerSpeed(descriptors)).toEqual({
      id: "serviceTier",
      choices: [
        { id: "default", kind: "standard" },
        { id: "priority", kind: "fast" },
      ],
      current: { id: "priority", kind: "fast" },
    });
  });

  it("saves the advertised replacement tier when sending an old model selection", () => {
    const instanceId = ProviderInstanceId.make("codex");
    const model = "gpt-6.2-sol";
    const selection = {
      instanceId,
      model,
      options: [
        { id: "reasoning_effort", value: "high" },
        { id: "serviceTier", value: "ultrafast" },
      ],
    };
    for (const [options, value] of [
      [serviceTier.options, "priority"],
      [serviceTier.options.filter((option) => option.id !== "priority"), "default"],
    ] as const) {
      expect(
        withSupportedResponseSpeed(selection, [
          {
            instanceId,
            models: [
              { slug: model, capabilities: { optionDescriptors: [{ ...serviceTier, options }] } },
            ],
          },
        ]),
      ).toEqual({
        ...selection,
        options: [
          { id: "reasoning_effort", value: "high" },
          { id: "serviceTier", value },
        ],
      });
    }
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

  it("keeps Standard-only and multi-speed options out of the model selector, regardless of descriptor order", () => {
    const reasoning = {
      id: "reasoning_effort",
      label: "Reasoning",
      type: "select",
      options: [{ id: "high", label: "High" }],
    } as const satisfies ProviderOptionDescriptor;
    for (const options of [serviceTier.options.slice(0, 1), serviceTier.options.slice(0, 2)]) {
      const speed = { ...serviceTier, options };
      const descriptors = [speed, reasoning];
      expect(composerModelDescriptors(descriptors)).toEqual([reasoning]);
      expect(composerSpeed(descriptors)?.current.kind).toBe("standard");
    }
    expect(
      composerModelDescriptors([
        { ...serviceTier, options: serviceTier.options.slice(0, 2) },
        { id: "fastMode", label: "Fast", type: "boolean" },
        reasoning,
      ]),
    ).toEqual([reasoning]);
  });

  it("recognizes the fast alias used by the Mac selector", () => {
    const fast = { ...serviceTier, id: "fast", options: serviceTier.options.slice(0, 2) };
    expect(composerSpeed([fast])?.current.kind).toBe("standard");
    expect(composerModelDescriptors([fast])).toEqual([]);
  });

  it("keeps unfamiliar tiers in the model picker", () => {
    expect(
      composerSpeed([
        {
          ...serviceTier,
          options: [...serviceTier.options.slice(0, 2), { id: "flex", label: "Flex" }],
        },
      ]),
    ).toBeNull();
  });
});
