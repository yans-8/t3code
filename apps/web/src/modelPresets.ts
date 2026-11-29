import {
  modelPresetHasStaleOptions,
  modelPresetOptionLabels,
} from "@t3tools/client-runtime/personal/model-presets";
import type { ModelPreset, ProviderInstanceId } from "@t3tools/contracts";
import { msg } from "gt-react";

import { getTriggerDisplayModelName } from "./components/chat/providerIconUtils";
import { m, type MessageResolver } from "./i18n/messages";
import { isProviderInstancePickerReady, type ProviderInstanceEntry } from "./providerInstances";

export type ModelPresetState =
  | { readonly kind: "ready"; readonly entry: ProviderInstanceEntry; readonly summary: string }
  | {
      readonly kind: "unavailable";
      readonly entry: ProviderInstanceEntry | undefined;
      readonly summary: string;
      readonly reason: string;
    };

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
  const summary = [
    entry.displayName,
    modelName,
    ...modelPresetOptionLabels(selection, descriptors),
  ].join(" · ");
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
  if (modelPresetHasStaleOptions(selection, descriptors)) {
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
