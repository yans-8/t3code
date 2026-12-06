import {
  type ModelPreset,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { applyComposerPreset, moveModelPreset, resolveModelPresetState } from "./modelPresets";
import { deriveProviderInstanceEntries } from "./providerInstances";

const instanceId = ProviderInstanceId.make("codex_work");

function codexProvider(overrides: Partial<ServerProvider> = {}): ServerProvider {
  return {
    instanceId,
    driver: ProviderDriverKind.make("codex"),
    displayName: "Work Codex",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [
      {
        slug: "gpt-terra",
        name: "Terra",
        isCustom: false,
        capabilities: {
          optionDescriptors: [
            {
              id: "reasoningEffort",
              label: "Reasoning",
              type: "select",
              options: [
                { id: "low", label: "Low" },
                { id: "medium", label: "Medium", isDefault: true },
                { id: "high", label: "High" },
              ],
              currentValue: "medium",
            },
            {
              id: "serviceTier",
              label: "Service Tier",
              type: "select",
              options: [
                { id: "standard", label: "Standard", isDefault: true },
                { id: "priority", label: "Fast" },
              ],
              currentValue: "standard",
            },
          ],
        },
      },
    ],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

function preset(options: ModelPreset["modelSelection"]["options"], model = "gpt-terra") {
  return {
    id: "quick",
    name: "Quick simple tasks",
    modelSelection: { instanceId, model, ...(options ? { options } : {}) },
  } satisfies ModelPreset;
}

describe("resolveModelPresetState", () => {
  it("summarizes the account, model, reasoning and any non-default option", () => {
    const entries = deriveProviderInstanceEntries([codexProvider()]);
    expect(
      resolveModelPresetState({
        preset: preset([
          { id: "reasoningEffort", value: "high" },
          { id: "serviceTier", value: "priority" },
        ]),
        entries,
      }),
    ).toMatchObject({ kind: "ready", summary: "Work Codex · Terra · High · Fast" });
    // Defaults stay out of the summary, except reasoning, which always names its level.
    expect(
      resolveModelPresetState({
        preset: preset([{ id: "serviceTier", value: "standard" }]),
        entries,
      }),
    ).toMatchObject({ kind: "ready", summary: "Work Codex · Terra · Medium" });
  });

  it("is unavailable with a reason when its account, model or options are gone", () => {
    expect(resolveModelPresetState({ preset: preset(undefined), entries: [] })).toMatchObject({
      kind: "unavailable",
      reason: "The provider account for this preset was removed.",
    });
    const entries = deriveProviderInstanceEntries([codexProvider()]);
    expect(
      resolveModelPresetState({ preset: preset(undefined, "gpt-retired"), entries }),
    ).toMatchObject({ kind: "unavailable", reason: "Work Codex no longer offers gpt-retired." });
    expect(
      resolveModelPresetState({
        preset: preset([{ id: "reasoningEffort", value: "ultra" }]),
        entries,
      }),
    ).toMatchObject({
      kind: "unavailable",
      reason: "Terra no longer offers some of these settings. Update the preset.",
    });
    expect(
      resolveModelPresetState({
        preset: preset(undefined),
        entries: deriveProviderInstanceEntries([codexProvider({ enabled: false })]),
      }),
    ).toMatchObject({ kind: "unavailable", reason: "Work Codex is turned off." });
  });

  it("passes on the picker's own reason a model cannot be picked here", () => {
    expect(
      resolveModelPresetState({
        preset: preset(undefined),
        entries: deriveProviderInstanceEntries([codexProvider()]),
        getModelDisabledReason: () => "Start a new thread to switch providers.",
      }),
    ).toMatchObject({ kind: "unavailable", reason: "Start a new thread to switch providers." });
  });
});

describe("moveModelPreset", () => {
  const a = { ...preset(undefined), id: "a" };
  const b = { ...preset(undefined), id: "b" };
  it("swaps a preset with its neighbor and leaves the ends in place", () => {
    expect(moveModelPreset([a, b], "b", -1).map(({ id }) => id)).toEqual(["b", "a"]);
    expect(moveModelPreset([a, b], "a", -1)).toEqual([a, b]);
    expect(moveModelPreset([a, b], "b", 1)).toEqual([a, b]);
  });
});

it.each(["standard", "priority"])("keeps the composer's %s tier when applying a preset", (tier) => {
  const entries = deriveProviderInstanceEntries([codexProvider()]);
  const current = preset([{ id: "serviceTier", value: tier }]).modelSelection;
  const presetSelection = preset([
    { id: "reasoningEffort", value: "high" },
    { id: "serviceTier", value: tier === "standard" ? "priority" : "standard" },
  ]).modelSelection;
  expect(applyComposerPreset(presetSelection, current, entries).options).toEqual([
    { id: "reasoningEffort", value: "high" },
    { id: "serviceTier", value: tier },
  ]);
});
