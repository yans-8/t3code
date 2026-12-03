import { isReasoningControl } from "@t3tools/client-runtime/model-traits";
import type {
  ModelPreset,
  ModelSelection,
  ProviderInstanceId,
  ProviderOptionDescriptor,
} from "@t3tools/contracts";
import {
  getProviderOptionCurrentValue,
  getProviderOptionStatedValue,
  normalizeRetiredSpeedChoice,
  isRetiredSpeedChoice,
} from "@t3tools/shared/model";
import { msg } from "gt-react";

import { getTriggerDisplayModelName } from "./components/chat/providerIconUtils";
import { m, type MessageResolver } from "./i18n/messages";
import { isProviderInstancePickerReady, type ProviderInstanceEntry } from "./providerInstances";

function isComposerSpeedOption(id: string) {
  return id === "serviceTier" || id === "fastMode";
}

export function withoutComposerSpeed(selection: ModelSelection): ModelSelection {
  if (!selection.options?.some(({ id }) => isComposerSpeedOption(id))) return selection;
  return {
    ...selection,
    options: selection.options.filter(({ id }) => !isComposerSpeedOption(id)),
  };
}

export function applyComposerPreset(
  preset: ModelSelection,
  current: ModelSelection,
  entries: readonly ProviderInstanceEntry[],
): ModelSelection {
  const speedDescriptor = (selection: ModelSelection) =>
    entries
      .find(({ instanceId }) => instanceId === selection.instanceId)
      ?.models.find(({ slug }) => slug === selection.model)
      ?.capabilities?.optionDescriptors?.find(({ id }) => isComposerSpeedOption(id));
  const target = speedDescriptor(preset);
  const source = speedDescriptor(current);
  const selection = withoutComposerSpeed(preset);
  if (!source || !target) return selection;
  const currentValue =
    getProviderOptionStatedValue(source.id, current) ?? getProviderOptionCurrentValue(source);
  const tier =
    source.type === "boolean"
      ? currentValue === true
        ? "Fast"
        : "Standard"
      : source.options.find(
          ({ id }) =>
            id ===
            (typeof currentValue === "string"
              ? normalizeRetiredSpeedChoice(source, currentValue)
              : currentValue),
        )?.label;
  const nextValue =
    target.type === "boolean"
      ? tier === "Standard"
        ? false
        : tier === "Fast"
          ? true
          : undefined
      : target.options.find(({ label }) => label === tier)?.id;
  return nextValue === undefined
    ? selection
    : {
        ...selection,
        options: [...(selection.options ?? []), { id: target.id, value: nextValue }],
      };
}

export type ModelPresetState =
  | { readonly kind: "ready"; readonly entry: ProviderInstanceEntry; readonly summary: string }
  | {
      readonly kind: "unavailable";
      readonly entry: ProviderInstanceEntry | undefined;
      readonly summary: string;
      readonly reason: string;
    };

/** Reasoning always shows; other options only when they differ from the model's default. */
function optionLabels(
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
    const value = saved ?? (reasoning ? getProviderOptionCurrentValue(descriptor) : undefined);
    const normalized =
      typeof value === "string" ? normalizeRetiredSpeedChoice(descriptor, value) : value;
    const choice = descriptor.options.find((option) => option.id === normalized);
    if (choice && (reasoning || !choice.isDefault)) labels.push(choice.label);
  }
  return labels;
}

/** Saved options the model no longer offers would apply only part of the preset. */
function hasStaleOptions(
  selection: ModelSelection,
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
): boolean {
  // Without a catalog of options there is nothing to check against.
  if (descriptors.length === 0) return false;
  return (selection.options ?? []).some((option) => {
    const descriptor = descriptors.find((candidate) => candidate.id === option.id);
    if (!descriptor) return true;
    if (descriptor.type === "boolean") return typeof option.value !== "boolean";
    if (typeof option.value !== "string") return true;
    if (isRetiredSpeedChoice(descriptor, option.value)) return false;
    return !descriptor.options.some((choice) => choice.id === option.value);
  });
}

export function resolveModelPresetState(input: {
  readonly preset: ModelPreset;
  readonly entries: ReadonlyArray<ProviderInstanceEntry>;
  readonly getModelDisabledReason?:
    | ((instanceId: ProviderInstanceId, model: string) => string | null)
    | undefined;
  readonly resolve?: MessageResolver;
}): ModelPresetState {
  const resolve = input.resolve ?? m;
  const selection = input.preset.modelSelection;
  const entry = input.entries.find((candidate) => candidate.instanceId === selection.instanceId);
  if (!entry) {
    return {
      kind: "unavailable",
      entry,
      summary: selection.model,
      reason: resolve(msg("The provider account for this preset was removed.")),
    };
  }
  const model = entry.models.find((candidate) => candidate.slug === selection.model);
  const modelName = model ? getTriggerDisplayModelName(model, entry.driverKind) : selection.model;
  const descriptors = model?.capabilities?.optionDescriptors ?? [];
  const summary = [entry.displayName, modelName, ...optionLabels(selection, descriptors)].join(
    " · ",
  );
  const unavailable = (reason: string): ModelPresetState => ({
    kind: "unavailable",
    entry,
    summary,
    reason,
  });
  if (!entry.enabled) {
    return unavailable(resolve(msg("{provider} is turned off.", { provider: entry.displayName })));
  }
  if (!isProviderInstancePickerReady(entry)) {
    return unavailable(
      resolve(
        msg("{provider} is not ready. Check provider settings.", {
          provider: entry.displayName,
        }),
      ),
    );
  }
  if (!model) {
    return unavailable(
      resolve(
        msg("{provider} no longer offers {model}.", {
          provider: entry.displayName,
          model: selection.model,
        }),
      ),
    );
  }
  if (hasStaleOptions(selection, descriptors)) {
    return unavailable(
      resolve(
        msg("{model} no longer offers some of these settings. Update the preset.", {
          model: modelName,
        }),
      ),
    );
  }
  const disabledReason = input.getModelDisabledReason?.(selection.instanceId, selection.model);
  if (disabledReason) return unavailable(disabledReason);
  return { kind: "ready", entry, summary };
}

export function moveModelPreset<T extends { readonly id: string }>(
  presets: readonly T[],
  id: string,
  direction: -1 | 1,
): readonly T[] {
  const index = presets.findIndex((preset) => preset.id === id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= presets.length) return presets;
  const next = [...presets];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}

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

export function modelPresetSlots(
  presets: readonly ModelPreset[],
  entries: readonly ProviderInstanceEntry[],
) {
  const drivers = new Map(entries.map(({ instanceId, driverKind }) => [instanceId, driverKind]));
  const slots = new Map<
    string,
    { id: string; name: string; variants: Map<string | undefined, ModelPreset> }
  >();
  const counts = new Map<string, number>();

  for (const preset of presets) {
    const name = modelPresetMode(preset.name) ?? preset.name.trim().toLowerCase();
    const driver = drivers.get(preset.modelSelection.instanceId);
    const familyKey = JSON.stringify([name, driver]);
    const occurrence = counts.get(familyKey) ?? 0;
    counts.set(familyKey, occurrence + 1);
    const key = JSON.stringify([name, occurrence]);
    const existing = slots.get(key);
    if (existing) {
      existing.variants.set(driver, preset);
    } else {
      slots.set(key, { id: preset.id, name: preset.name, variants: new Map([[driver, preset]]) });
    }
  }
  return [...slots.values()];
}
