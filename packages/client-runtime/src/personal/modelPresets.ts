import type { ModelPreset, ModelSelection, ProviderOptionDescriptor } from "@t3tools/contracts";
import {
  getProviderOptionCurrentValue,
  isRetiredSpeedChoice,
  normalizeRetiredSpeedChoice,
} from "@t3tools/shared/model";

import { isReasoningControl } from "../modelTraits.ts";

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
