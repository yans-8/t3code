import { modelPresetHasStaleOptions } from "@t3tools/client-runtime/personal/model-presets";
import {
  isProviderAvailable,
  type ModelPreset,
  type ModelSelection,
  type ProjectId,
  type ServerConfig,
  type ServerProvider,
} from "@t3tools/contracts";
import {
  getProviderOptionCurrentValue,
  getProviderOptionStatedValue,
  normalizeRetiredSpeedChoice,
} from "@t3tools/shared/model";
import {
  compareModelAccountCapacity,
  modelAccountRecommendationCapacity,
  sharedCodexLogin,
} from "@t3tools/shared/usageLimits";

import {
  isModelSelectionUnavailable,
  resolveSelectableModelSelection,
} from "../../../lib/modelOptions";

function normalizeOptions(options: ModelSelection["options"]) {
  return [...(options ?? [])].sort((left, right) => left.id.localeCompare(right.id));
}

export function sameSelection(left: ModelSelection, right: ModelSelection | null): boolean {
  if (right === null || left.instanceId !== right.instanceId || left.model !== right.model) {
    return false;
  }
  const leftOptions = normalizeOptions(left.options);
  const rightOptions = normalizeOptions(right.options);
  if (leftOptions.length !== rightOptions.length) return false;
  return leftOptions.every(
    (option, index) =>
      option.id === rightOptions[index]!.id && option.value === rightOptions[index]!.value,
  );
}

const MODES = ["quick", "work", "deep"] as const;
type Mode = (typeof MODES)[number];

function presetMode(name: string): Mode | undefined {
  switch (name.trim().toLowerCase()) {
    case "quick":
      return "quick";
    case "work":
    case "build":
      return "work";
    case "deep":
    case "deep build":
      return "deep";
  }
}

export function isSpeedOption(id: string) {
  return id === "serviceTier" || id === "fastMode" || id === "speed" || id === "fast";
}

/** Speed belongs to the bolt, so preset matching ignores it. */
export function withoutSpeed(selection: ModelSelection): ModelSelection {
  return selection.options?.some(({ id }) => isSpeedOption(id))
    ? { ...selection, options: selection.options.filter(({ id }) => !isSpeedOption(id)) }
    : selection;
}

export function preservePresetSpeed(
  preset: ModelSelection,
  current: ModelSelection | null,
  providers: readonly ServerProvider[],
): ModelSelection {
  const descriptor = (selection: ModelSelection) =>
    providers
      .find(({ instanceId }) => instanceId === selection.instanceId)
      ?.models.find(({ slug }) => slug === selection.model)
      ?.capabilities?.optionDescriptors?.find(({ id }) => isSpeedOption(id));
  const target = descriptor(preset);
  const source = current && descriptor(current);
  const selection = withoutSpeed(preset);
  if (!source || !target || !current) return selection;
  const rawValue =
    getProviderOptionStatedValue(source.id, current) ?? getProviderOptionCurrentValue(source);
  const currentValue =
    source.type === "select" && typeof rawValue === "string"
      ? normalizeRetiredSpeedChoice(source, rawValue)
      : rawValue;
  const tier =
    source.type === "boolean"
      ? currentValue === true
        ? "Fast"
        : "Standard"
      : source.options.find(({ id }) => id === currentValue)?.label;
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

function canRecommend(
  config: ServerConfig,
  provider: ServerProvider,
  selection: ModelSelection,
  projectId: ProjectId | null,
): boolean {
  const model = provider.models.find(({ slug }) => slug === selection.model);
  return (
    model !== undefined &&
    isProviderAvailable(provider) &&
    resolveSelectableModelSelection(config, selection, projectId) !== null &&
    !isModelSelectionUnavailable(config, selection, projectId) &&
    (model.isCustom ||
      !config.settings.providerModelPreferences?.[provider.instanceId]?.hiddenModels.includes(
        model.slug,
      )) &&
    !modelPresetHasStaleOptions(selection, model.capabilities?.optionDescriptors ?? [])
  );
}

export function resolveRecommendedModelPresets(
  config: ServerConfig | null | undefined,
  projectId: ProjectId | null,
  defaultSelection: ModelSelection | null,
  now: number,
  lockedProviderInstanceId?: ModelSelection["instanceId"],
) {
  if (!config) return [];
  const { providers, settings } = config;
  const slots = new Map<Mode, Map<ServerProvider["driver"], ModelPreset>>();
  for (const preset of settings.modelPresets ?? []) {
    const mode = presetMode(preset.name);
    const driver = providers.find(
      ({ instanceId }) => instanceId === preset.modelSelection.instanceId,
    )?.driver;
    if (!mode || !driver) continue;
    const variants = slots.get(mode) ?? new Map();
    if (!variants.has(driver)) variants.set(driver, preset);
    slots.set(mode, variants);
  }
  const duplicate = sharedCodexLogin(providers);
  const eligible =
    lockedProviderInstanceId === undefined
      ? providers
      : providers.filter(({ instanceId }) => instanceId === lockedProviderInstanceId);
  const defaultProvider = eligible.find(
    ({ instanceId }) => instanceId === defaultSelection?.instanceId,
  );

  return MODES.flatMap((mode) => {
    const variants = slots.get(mode);
    if (!variants) return [];
    if (defaultSelection && defaultProvider) {
      const variant = variants.get(defaultProvider.driver);
      const selection =
        mode === "work"
          ? defaultSelection
          : variant &&
            preservePresetSpeed(
              { ...variant.modelSelection, instanceId: defaultProvider.instanceId },
              defaultSelection,
              providers,
            );
      if (selection && canRecommend(config, defaultProvider, selection, projectId)) {
        return [{ mode, selection, provider: defaultProvider, usesSavedDefault: true }];
      }
    }

    const candidates = eligible.flatMap((provider) => {
      if (provider.driver !== "codex" && provider.driver !== "claudeAgent") return [];
      if (duplicate && provider.instanceId === "codex") return [];
      const variant = variants.get(provider.driver);
      if (!variant) return [];
      const selection = withoutSpeed({
        ...variant.modelSelection,
        instanceId: provider.instanceId,
      });
      if (!canRecommend(config, provider, selection, projectId)) return [];
      const capacity = modelAccountRecommendationCapacity(provider, selection.model, now);
      return capacity ? [{ mode, selection, provider, usesSavedDefault: false, ...capacity }] : [];
    });
    const preferred = mode === "deep" ? "claudeAgent" : "codex";
    const best = candidates.sort(
      (a, b) =>
        compareModelAccountCapacity(a, b) ||
        Number(b.provider.instanceId === preferred) - Number(a.provider.instanceId === preferred) ||
        a.provider.instanceId.localeCompare(b.provider.instanceId),
    )[0];
    return best ? [best] : [];
  });
}
