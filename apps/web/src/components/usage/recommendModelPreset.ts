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
  const preferred = modelPresetMode(slot.name) === "deep build" ? "claudeAgent" : "codex";
  return candidates.toSorted(
    (a, b) =>
      Number(b.resetPriority) - Number(a.resetPriority) ||
      (b.spendable ?? -Infinity) - (a.spendable ?? -Infinity) ||
      Number(b.spendable === null) - Number(a.spendable === null) ||
      Number(b.state.entry.instanceId === preferred) -
        Number(a.state.entry.instanceId === preferred),
  )[0];
}
