import type {
  ModelCapabilities,
  ModelSelection,
  ProviderInstanceId,
  ProviderOptionDescriptor,
  ProviderOptionSelection,
  ServerProviderModel,
} from "@t3tools/contracts";
import {
  buildProviderOptionSelectionsFromDescriptors,
  getProviderOptionDescriptors,
  isRetiredSpeedChoice,
  normalizeRetiredSpeedChoice,
  withImplicitFastModeDefault,
} from "@t3tools/shared/model";

export function resolveProviderOptionDescriptors(input: {
  readonly capabilities: ModelCapabilities | null | undefined;
  readonly selections: ReadonlyArray<ProviderOptionSelection> | null | undefined;
}): ReadonlyArray<ProviderOptionDescriptor> {
  if (!input.capabilities) {
    return [];
  }
  return getProviderOptionDescriptors({
    caps: input.capabilities,
    selections: withImplicitFastModeDefault(input.capabilities, input.selections),
  });
}

type ModelProviders = ReadonlyArray<{
  readonly instanceId: ProviderInstanceId;
  readonly models: ReadonlyArray<Pick<ServerProviderModel, "slug" | "capabilities">>;
}>;

function selectionCapabilities(selection: ModelSelection, providers: ModelProviders) {
  return providers
    .find((provider) => provider.instanceId === selection.instanceId)
    ?.models.find((model) => model.slug === selection.model)?.capabilities;
}

export function withSupportedResponseSpeed(
  selection: ModelSelection,
  providers: ModelProviders,
): ModelSelection {
  const descriptors = selectionCapabilities(selection, providers)?.optionDescriptors;
  if (!selection.options) return selection;
  let changed = false;
  const options = selection.options.flatMap((option) => {
    if (
      (option.id !== "serviceTier" && option.id !== "speed") ||
      typeof option.value !== "string"
    ) {
      return [option];
    }
    const descriptor = descriptors?.find(
      (candidate): candidate is Extract<ProviderOptionDescriptor, { type: "select" }> =>
        candidate.id === option.id && candidate.type === "select",
    );
    if (descriptor) {
      if (!isRetiredSpeedChoice(descriptor, option.value)) return [option];
      changed = true;
      const value = normalizeRetiredSpeedChoice(descriptor, option.value);
      return value ? [{ ...option, value }] : [];
    }
    if (option.value.toLowerCase() !== "ultrafast") return [option];
    changed = true;
    return option.id === "serviceTier" ? [{ ...option, value: "default" }] : [];
  });
  return changed ? { ...selection, options } : selection;
}

/** Spells out the Fast off the picker shows, or a provider such as Cursor applies its own default. */
export function withImplicitFastModeSelection(
  selection: ModelSelection,
  providers: ModelProviders,
): ModelSelection {
  const normalized = withSupportedResponseSpeed(selection, providers);
  const capabilities = selectionCapabilities(normalized, providers);
  const options = capabilities
    ? withImplicitFastModeDefault(capabilities, normalized.options)
    : normalized.options;
  return options === normalized.options ? normalized : { ...normalized, options };
}

export function applyProviderOptionSelection(
  descriptors: ReadonlyArray<ProviderOptionDescriptor>,
  change: ProviderOptionSelection,
): ReadonlyArray<ProviderOptionSelection> | null {
  const descriptor = descriptors.find((candidate) => candidate.id === change.id);
  if (!descriptor) {
    return null;
  }
  if (
    (descriptor.type === "boolean" && typeof change.value !== "boolean") ||
    (descriptor.type === "select" &&
      (typeof change.value !== "string" ||
        !descriptor.options.some((option) => option.id === change.value)))
  ) {
    return null;
  }

  const nextDescriptors = descriptors.map((candidate) =>
    candidate.id === descriptor.id
      ? {
          ...candidate,
          currentValue: change.value,
        }
      : candidate,
  ) as ReadonlyArray<ProviderOptionDescriptor>;

  return buildProviderOptionSelectionsFromDescriptors(nextDescriptors) ?? [];
}
