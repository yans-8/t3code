import type { ProjectId, ServerProvider } from "@t3tools/contracts";
import type { ResolvedProjectSettings } from "@t3tools/shared/projectSettings";

import { recommendModelPreset } from "../components/usage/recommendModelPreset";
import { modelPresetMode, modelPresetSlots, withoutComposerSpeed } from "../modelPresets";
import { providerInstanceEntriesFor } from "../providerInstances";

export function resolveNewChatDefault(
  projectSettings: ResolvedProjectSettings,
  providers: readonly ServerProvider[],
  projectId: ProjectId | null,
  now: number,
) {
  const { settings, sources } = projectSettings;
  if (settings.defaultModelSelection || sources.defaultModelSelection === "project") {
    return settings.defaultModelSelection;
  }
  if (!settings.modelPresets?.length) return null;

  const entries = providerInstanceEntriesFor(providers, settings, projectId);
  const work = modelPresetSlots(settings.modelPresets, entries).find(
    (slot) => modelPresetMode(slot.name) === "build",
  );
  const recommendation =
    work &&
    recommendModelPreset(work, entries, now, (instanceId, model) =>
      settings.providerModelPreferences?.[instanceId]?.hiddenModels.includes(model) &&
      !entries
        .find((entry) => entry.instanceId === instanceId)
        ?.models.some((option) => option.slug === model && option.isCustom)
        ? "Hidden model"
        : null,
    );
  return recommendation ? withoutComposerSpeed(recommendation.preset.modelSelection) : null;
}
