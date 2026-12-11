import type {
  ModelPreset,
  ModelSelection,
  ProviderOptionDescriptor,
  ServerProvider,
  ServerProviderModel,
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

const swapModelFamilies = {
  fable: { driver: "claudeAgent", slug: /^claude-fable-\d+(?:-\d+)*$/ },
  opus: { driver: "claudeAgent", slug: /^claude-opus-\d+(?:-\d+)*$/ },
  sonnet: { driver: "claudeAgent", slug: /^claude-sonnet-\d+(?:-\d+)*$/ },
  haiku: { driver: "claudeAgent", slug: /^claude-haiku-\d+(?:-\d+)*$/ },
  astra: { driver: "codex", slug: /^gpt-\d+(?:\.\d+)*-astra$/ },
  terra: { driver: "codex", slug: /^gpt-\d+(?:\.\d+)*-terra$/ },
  sol: { driver: "codex", slug: /^gpt-\d+(?:\.\d+)*-sol$/ },
  luna: { driver: "codex", slug: /^gpt-\d+(?:\.\d+)*-luna$/ },
  carbon: { driver: "antigravity", slug: /^gemini-\d+-carbon$/ },
  neon: { driver: "antigravity", slug: /^gemini-\d+-neon$/ },
  hydrogen: { driver: "antigravity", slug: /^gemini-\d+-hydrogen$/ },
} as const;
type SwapFamily = keyof typeof swapModelFamilies;
type SwapPlatform = (typeof swapModelFamilies)[SwapFamily]["driver"];

const defaultSwapFamilies: Record<SwapFamily, Partial<Record<SwapPlatform, SwapFamily>>> = {
  fable: { codex: "astra", antigravity: "neon" },
  opus: { codex: "astra", antigravity: "neon" },
  sonnet: { codex: "sol", antigravity: "hydrogen" },
  haiku: { codex: "luna", antigravity: "hydrogen" },
  astra: { claudeAgent: "opus", antigravity: "neon" },
  terra: { claudeAgent: "sonnet", antigravity: "hydrogen" },
  sol: { claudeAgent: "sonnet", antigravity: "neon" },
  luna: { claudeAgent: "haiku", antigravity: "hydrogen" },
  carbon: { claudeAgent: "opus", codex: "astra" },
  neon: { claudeAgent: "opus", codex: "sol" },
  hydrogen: { claudeAgent: "sonnet", codex: "terra" },
};

const swapFamilies = Object.keys(swapModelFamilies) as SwapFamily[];
const modelVersions = new Intl.Collator("en", { numeric: true });

function isSwapPlatform(driver: string): driver is SwapPlatform {
  return driver === "claudeAgent" || driver === "codex" || driver === "antigravity";
}

function destinationSwapFamilies(provider: ServerProvider | undefined) {
  return new Map(
    swapFamilies.flatMap((family) => {
      const { driver, slug } = swapModelFamilies[family];
      if (provider?.driver !== driver) return [];
      const model = provider.models
        .filter((model) => slug.test(model.slug))
        .sort((a, b) => modelVersions.compare(b.slug, a.slug))[0];
      return model ? [[family, model] as const] : [];
    }),
  );
}

export function accountSwapDestinationModels(provider: ServerProvider | undefined) {
  return [...destinationSwapFamilies(provider).values()];
}

export function accountSwapModels(
  source: ServerProvider,
  destination: ServerProvider,
  providers: readonly ServerProvider[],
  presets: readonly ModelPreset[],
  destinationModel?: string,
): (before: ModelSelection) => ModelSelection | undefined {
  const sameProvider = source.driver === destination.driver;
  if (sameProvider && !destinationModel) {
    return (before) => ({ ...before, instanceId: destination.instanceId });
  }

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

  const forModel = (target: ServerProviderModel) =>
    preferredSelection(
      targetPresets.filter(
        ({ modelSelection }) =>
          modelSelection.model === target.slug &&
          !modelPresetHasStaleOptions(modelSelection, target.capabilities?.optionDescriptors ?? []),
      ),
    ) ?? { instanceId: destination.instanceId, model: target.slug };

  const targetModels = destinationSwapFamilies(destination);
  if (destinationModel) {
    const target = [...targetModels.values()].find(({ slug }) => slug === destinationModel);
    const selection = target ? forModel(target) : undefined;
    return (before) =>
      sameProvider && before.model === selection?.model
        ? { ...before, instanceId: destination.instanceId }
        : selection;
  }

  const sourceFamilies = swapFamilies.filter(
    (family) => swapModelFamilies[family].driver === source.driver,
  );
  const platform: string = destination.driver;
  const defaultSelections = new Map(
    [...targetModels].map(([family, model]) => [family, forModel(model)] as const),
  );

  return ({ model }) => {
    const baseModel =
      source.driver === "antigravity"
        ? model.replace(/-(?:low|medium|high)$/, "")
        : model.replace(/\[1m\]$/, "");
    const family = sourceFamilies.find((family) => swapModelFamilies[family].slug.test(baseModel));
    const target =
      family && isSwapPlatform(platform) ? defaultSwapFamilies[family][platform] : undefined;
    if (target) return defaultSelections.get(target);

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
