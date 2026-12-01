import type { ProviderInstanceId } from "@t3tools/contracts";

import type { MessageResolver } from "../../i18n/messages";
import { modelPresetMode, modelPresetSlots, resolveModelPresetState } from "../../modelPresets";
import type { ProviderInstanceEntry } from "../../providerInstances";
import {
  modelAccountSpare,
  SONAM_CODEX_ACCOUNT,
  SONAM_OVERFLOW_POINTS,
} from "./usageLimitVisibility";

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
    const spare = modelAccountSpare(entry.snapshot, preset.modelSelection.model, now);
    const shared = entry.instanceId === SONAM_CODEX_ACCOUNT;
    const checkedAt = Date.parse(entry.snapshot.usageLimits?.checkedAt ?? "");
    const fresh = Number.isFinite(checkedAt) && now - checkedAt <= 30 * 60_000;
    if (shared && (!fresh || spare === null || spare < SONAM_OVERFLOW_POINTS)) return [];
    return [{ preset, state, spare, shared }];
  });
  const preferred = modelPresetMode(slot.name) === "deep build" ? "claudeAgent" : "codex";
  const personal = candidates.filter((candidate) => !candidate.shared);
  const preferredAccount = personal.find(({ state }) => state.entry.instanceId === preferred);
  const available = personal.filter(({ spare }) => spare === null || spare >= 0);
  return (
    available.find((candidate) => candidate === preferredAccount) ??
    available.toSorted((a, b) => (b.spare ?? 0) - (a.spare ?? 0))[0] ??
    candidates.find((candidate) => candidate.shared) ??
    preferredAccount ??
    personal[0]
  );
}
