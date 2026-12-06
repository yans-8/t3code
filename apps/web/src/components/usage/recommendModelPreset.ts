import type { ProviderInstanceId } from "@t3tools/contracts";

import type { MessageResolver } from "../../i18n/messages";
import { modelPresetMode, modelPresetSlots, resolveModelPresetState } from "../../modelPresets";
import type { ProviderInstanceEntry } from "../../providerInstances";
import { modelAccountRecommendationCapacity } from "./usageLimitVisibility";

export function recommendModelPreset(
  slot: ReturnType<typeof modelPresetSlots>[number],
  entries: readonly ProviderInstanceEntry[],
  now: number,
  getModelDisabledReason?: (instanceId: ProviderInstanceId, model: string) => string | null,
  resolve?: MessageResolver,
) {
  const candidates = entries.flatMap((entry) => {
    if (entry.driverKind !== "codex" && entry.driverKind !== "claudeAgent") return [];
    const variant = slot.variants.get(entry.driverKind);
    if (!variant) return [];
    const preset = {
      ...variant,
      modelSelection: { ...variant.modelSelection, instanceId: entry.instanceId },
    };
    const state = resolveModelPresetState({
      preset,
      entries,
      getModelDisabledReason,
      ...(resolve ? { resolve } : {}),
    });
    if (state.kind !== "ready") return [];
    const capacity = modelAccountRecommendationCapacity(
      entry.snapshot,
      preset.modelSelection.model,
      now,
    );
    return capacity ? [{ preset, state, ...capacity }] : [];
  });
  console.log(
    "DBG",
    slot.name,
    JSON.stringify(
      candidates.map((c) => [
        c.state.entry.instanceId,
        c.preset.modelSelection.model,
        c.points,
        c.pointsPerHour,
      ]),
    ),
  );
  const preferred = modelPresetMode(slot.name) === "deep build" ? "claudeAgent" : "codex";
  return candidates.toSorted(
    (a, b) =>
      (b.pointsPerHour ?? -Infinity) - (a.pointsPerHour ?? -Infinity) ||
      Number(b.pointsPerHour === null) - Number(a.pointsPerHour === null) ||
      Number(b.state.entry.instanceId === preferred) -
        Number(a.state.entry.instanceId === preferred),
  )[0];
}
