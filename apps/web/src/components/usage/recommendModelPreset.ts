import type { ModelPreset, ProviderInstanceId } from "@t3tools/contracts";
import {
  compareModelAccountCapacity,
  modelAccountCapacity,
  sharedCodexLogin,
} from "@t3tools/shared/usageLimits";

import type { MessageResolver } from "../../i18n/messages";
import {
  modelPresetMode,
  modelPresetSlots,
  resolveModelPresetState,
  type ModelPresetState,
} from "../../modelPresets";
import { isProviderInstancePickerReady, type ProviderInstanceEntry } from "../../providerInstances";

type PresetRoute = { preset: ModelPreset; state: Extract<ModelPresetState, { kind: "ready" }> };

export function rankCapacityAccounts<Route extends { model: string }>(
  entries: readonly ProviderInstanceEntry[],
  now: number,
  routeFor: (entry: ProviderInstanceEntry) => Route | null,
  preferred = "codex",
) {
  const sharedLogin = sharedCodexLogin(entries.map(({ snapshot }) => snapshot));
  return entries
    .filter(({ driverKind }) => driverKind === "codex" || driverKind === "claudeAgent")
    .map((entry) => {
      const duplicate = sharedLogin && entry.instanceId === "codex";
      const ready = isProviderInstancePickerReady(entry);
      const route = ready && !duplicate ? routeFor(entry) : null;
      const capacity = modelAccountCapacity(entry.snapshot, route?.model ?? null, now);
      return { entry, route, capacity, duplicate, ready };
    })
    .toSorted(
      (a, b) =>
        Number(isCapacityCandidate(b)) - Number(isCapacityCandidate(a)) ||
        compareModelAccountCapacity(a.capacity, b.capacity) ||
        Number(b.entry.instanceId === preferred) - Number(a.entry.instanceId === preferred) ||
        a.entry.instanceId.localeCompare(b.entry.instanceId),
    );
}

export function isCapacityCandidate<
  Row extends {
    route: unknown;
    capacity: ReturnType<typeof modelAccountCapacity>;
  },
>(row: Row): row is Row & { route: NonNullable<Row["route"]> } {
  return row.route !== null && row.capacity.status === "available";
}

export function rankModelPresetAccounts(
  slot: ReturnType<typeof modelPresetSlots>[number],
  entries: readonly ProviderInstanceEntry[],
  now: number,
  getModelDisabledReason?: (instanceId: ProviderInstanceId, model: string) => string | null,
  resolve?: MessageResolver,
) {
  return rankCapacityAccounts(
    entries,
    now,
    (entry): (PresetRoute & { model: string }) | null => {
      const variant = slot.variants.get(entry.driverKind);
      if (!variant) return null;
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
      return state.kind === "ready" ? { preset, state, model: preset.modelSelection.model } : null;
    },
    modelPresetMode(slot.name) === "deep build" ? "claudeAgent" : "codex",
  );
}

export function recommendModelPreset(...args: Parameters<typeof rankModelPresetAccounts>) {
  const best = rankModelPresetAccounts(...args).find((row) => isCapacityCandidate(row));
  return best?.route;
}
