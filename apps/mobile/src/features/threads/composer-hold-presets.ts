import { modelPresetOptionLabels } from "@t3tools/client-runtime/personal/model-presets";
import type { ModelPreset, ModelSelection, ProjectId, ServerConfig } from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";

import { withSupportedResponseSpeed } from "../../lib/providerOptions";
import { modelPresetReadiness } from "../personal/playbooks/playbookLaunch";
import {
  isSpeedOption,
  preservePresetSpeed,
  resolveRecommendedModelPresets,
  sameSelection,
} from "../personal/presets/recommendedModelPresets";

export type HoldPreset = {
  readonly id: string;
  readonly title: string;
  /** The model and reasoning level the row sets, so a name is never the only clue. */
  readonly subtitle: string;
  readonly selected: boolean;
  readonly selection: ModelSelection;
};

function summary(config: ServerConfig, selection: ModelSelection): string {
  const model = config.providers
    .find((provider) => provider.instanceId === selection.instanceId)
    ?.models.find((candidate) => candidate.slug === selection.model);
  return [
    model?.name ?? selection.model,
    // Speed belongs to the composer bolt, not to a pick.
    ...modelPresetOptionLabels(
      selection,
      (model?.capabilities?.optionDescriptors ?? []).filter(({ id }) => !isSpeedOption(id)),
    ),
  ].join(" · ");
}

/**
 * Every pick is a model and a reasoning level together, so the hold menu lists whole picks:
 * Quick, Work and Deep, then the saved presets. One release sets both.
 */
export function composerHoldPresets(input: {
  readonly config: ServerConfig | null | undefined;
  readonly projectId: ProjectId | null;
  readonly current: ModelSelection;
  readonly now: number;
  /** A thread cannot change accounts, so only this account's picks are listed. */
  readonly lockedProviderInstanceId?: ModelSelection["instanceId"] | undefined;
  readonly modeLabels: { readonly quick: string; readonly work: string; readonly deep: string };
}): ReadonlyArray<HoldPreset> {
  const { config } = input;
  if (!config) return [];
  const current = withSupportedResponseSpeed(input.current, config.providers);
  const recommended = resolveRecommendedModelPresets(
    config,
    input.projectId,
    resolveProjectSettings(config.settings, input.projectId).settings.defaultModelSelection,
    input.now,
    input.lockedProviderInstanceId,
  ).map((recommendation): HoldPreset => {
    const selection = recommendation.usesSavedDefault
      ? withSupportedResponseSpeed(recommendation.selection, config.providers)
      : preservePresetSpeed(recommendation.selection, current, config.providers);
    return {
      id: `recommended:${recommendation.mode}`,
      title: input.modeLabels[recommendation.mode],
      subtitle: summary(config, selection),
      selected: sameSelection(selection, current),
      selection,
    };
  });
  const saved = (config.settings.modelPresets ?? []).flatMap(
    (preset: ModelPreset): HoldPreset[] => {
      if (
        input.lockedProviderInstanceId !== undefined &&
        preset.modelSelection.instanceId !== input.lockedProviderInstanceId
      ) {
        return [];
      }
      // A saved preset takes the bolt's current speed, so it never shows up as a speed variant.
      const selection = preservePresetSpeed(preset.modelSelection, current, config.providers);
      const subtitle = summary(config, selection);
      // A saved copy of Quick, Work or Deep can differ only in options the row does not show.
      if (
        recommended.some(
          (entry) =>
            sameSelection(entry.selection, selection) ||
            (entry.title.toLowerCase() === preset.name.trim().toLowerCase() &&
              entry.subtitle === subtitle),
        )
      ) {
        return [];
      }
      if (!modelPresetReadiness(config, preset, input.projectId).ready) return [];
      return [
        {
          id: `saved:${preset.id}`,
          title: preset.name,
          subtitle,
          selected: sameSelection(selection, current),
          selection,
        },
      ];
    },
  );
  return [...recommended, ...saved];
}
