import type {
  ModelPreset,
  ModelSelection,
  ProviderOptionDescriptor,
  ServerProvider,
} from "@t3tools/contracts";
import {
  getProviderOptionCurrentValue,
  isRetiredSpeedChoice,
  modelSelectionsEqual,
  normalizeRetiredSpeedChoice,
} from "@t3tools/shared/model";

import { isReasoningControl } from "../modelTraits.ts";

export function modelPresetMode(name: string) {
  switch (name.trim().toLowerCase()) {
    case "quick":
      return "quick";
    case "work":
    case "build":
      return "build";
    case "deep":
    case "deep build":
      return "deep build";
    default:
      return null;
  }
}

const SONNET = /^claude-sonnet-\d+(?:-\d+)*$/;
const SOL = /^gpt-\d+(?:\.\d+)*-sol$/;
const modelVersions = new Intl.Collator("en", { numeric: true });

export function crossProviderSwapModels(
  source: ServerProvider,
  destination: ServerProvider,
  providers: readonly ServerProvider[],
  presets: readonly ModelPreset[],
): (model: string) => ModelSelection | undefined {
  const presetsFor = (driver: ServerProvider["driver"]) =>
    presets.filter(({ modelSelection }) =>
      providers.some(
        ({ instanceId, driver: kind }) =>
          instanceId === modelSelection.instanceId && kind === driver,
      ),
    );
  const sourcePresets = presetsFor(source.driver);
  const targetPresets = presetsFor(destination.driver);

  const preferredSelection = (matches: readonly ModelPreset[]): ModelSelection | undefined => {
    const accountPresets = matches.filter(
      ({ modelSelection }) => modelSelection.instanceId === destination.instanceId,
    );
    const selections = (accountPresets.length ? accountPresets : matches).map(
      ({ modelSelection }) => ({
        ...modelSelection,
        instanceId: destination.instanceId,
      }),
    );
    const first = selections[0];
    if (!first || selections.some(({ model }) => model !== first.model)) return undefined;
    return selections.every((selection) => modelSelectionsEqual(selection, first))
      ? first
      : { instanceId: destination.instanceId, model: first.model };
  };

  const pair =
    source.driver === "claudeAgent" && destination.driver === "codex"
      ? { from: SONNET, to: SOL }
      : source.driver === "codex" && destination.driver === "claudeAgent"
        ? { from: SOL, to: SONNET }
        : null;
  const target =
    pair &&
    destination.models
      .filter(({ slug }) => pair.to.test(slug))
      .sort((a, b) => modelVersions.compare(b.slug, a.slug))[0];
  const pairedSelection = target
    ? (preferredSelection(
        targetPresets.filter(
          ({ modelSelection }) =>
            modelSelection.model === target.slug &&
            !modelPresetHasStaleOptions(
              modelSelection,
              target.capabilities?.optionDescriptors ?? [],
            ),
        ),
      ) ?? { instanceId: destination.instanceId, model: target.slug })
    : undefined;

  return (model) => {
    if (pair?.from.test(model.replace(/\[1m\]$/, ""))) return pairedSelection;

    const modes = new Set(
      sourcePresets
        .filter(({ modelSelection }) => modelSelection.model === model)
        .map(({ name }) => modelPresetMode(name)),
    );
    modes.delete(null);
    return preferredSelection(targetPresets.filter(({ name }) => modes.has(modelPresetMode(name))));
  };
}

/** Reasoning always shows; other options only when they differ from the model's default. */
export function modelPresetOptionLabels(
  selection: ModelSelection,
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
): string[] {
  const labels: string[] = [];
  for (const descriptor of descriptors) {
    const saved = selection.options?.find((option) => option.id === descriptor.id)?.value;
    if (descriptor.type === "boolean") {
      if (saved === true) labels.push(descriptor.label);
      continue;
    }
    const reasoning = isReasoningControl(descriptor);
    const value =
      typeof saved === "string"
        ? normalizeRetiredSpeedChoice(descriptor, saved)
        : (saved ?? (reasoning ? getProviderOptionCurrentValue(descriptor) : undefined));
    const choice = descriptor.options.find((option) => option.id === value);
    if (choice && (reasoning || !choice.isDefault)) labels.push(choice.label);
  }
  return labels;
}

/** Saved options the model no longer offers would apply only part of the preset. */
export function modelPresetHasStaleOptions(
  selection: ModelSelection,
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
): boolean {
  // Without a catalog of options there is nothing to check against.
  if (descriptors.length === 0) return false;
  return (selection.options ?? []).some((option) => {
    const descriptor = descriptors.find((candidate) => candidate.id === option.id);
    if (!descriptor) return true;
    if (descriptor.type === "boolean") return typeof option.value !== "boolean";
    return (
      !descriptor.options.some((choice) => choice.id === option.value) &&
      !(typeof option.value === "string" && isRetiredSpeedChoice(descriptor, option.value))
    );
  });
}

export function moveModelPreset(
  presets: ReadonlyArray<ModelPreset>,
  id: string,
  direction: -1 | 1,
): ReadonlyArray<ModelPreset> {
  const index = presets.findIndex((preset) => preset.id === id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= presets.length) return presets;
  const next = [...presets];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}
