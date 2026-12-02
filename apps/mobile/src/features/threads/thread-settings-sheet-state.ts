import type { ModelOption, ProviderGroup } from "../../lib/modelOptions";
import type {
  ModelSelection,
  ProviderInstanceId,
  ServerProviderUsageWindow,
} from "@t3tools/contracts";

export function modelFavoriteKey(provider: ProviderInstanceId, model: string): string {
  return `${provider}:${model}`;
}

export function favoritesFirst(
  models: ReadonlyArray<ModelOption>,
  favoriteKeys: ReadonlySet<string>,
): ReadonlyArray<ModelOption> {
  const favorites: ModelOption[] = [];
  const others: ModelOption[] = [];
  for (const model of models) {
    (favoriteKeys.has(model.key) ? favorites : others).push(model);
  }
  return [...favorites, ...others];
}

export function modelMatchesCatalogQuery(input: {
  readonly model: ModelOption;
  readonly providerLabel: string;
  readonly query: string;
}): boolean {
  const query = input.query.trim().toLocaleLowerCase();
  if (query.length === 0) {
    return true;
  }

  return [
    input.model.label,
    input.model.subtitle,
    input.model.selection.model,
    input.providerLabel,
  ].some((value) => value.toLocaleLowerCase().includes(query));
}

export function visibleCatalogModels(input: {
  readonly models: ReadonlyArray<ModelOption>;
  readonly providerLabel: string;
  readonly query: string;
  readonly favoriteKeys: ReadonlySet<string>;
  readonly favoritesOnly: boolean;
  readonly showLegacy: boolean;
  readonly isDisplayed: (model: ModelOption) => boolean;
}): ReadonlyArray<ModelOption> {
  const catalogModels =
    input.showLegacy || input.favoritesOnly || input.query.trim().length > 0
      ? input.models
      : input.models.filter(
          (model) =>
            !model.isLegacy || input.isDisplayed(model) || input.favoriteKeys.has(model.key),
        );
  return favoritesFirst(
    catalogModels.filter(
      (model) =>
        (!input.favoritesOnly || input.favoriteKeys.has(model.key)) &&
        modelMatchesCatalogQuery({
          model,
          providerLabel: input.providerLabel,
          query: input.query,
        }),
    ),
    input.favoriteKeys,
  );
}

export function pendingModelAfterPress(input: {
  readonly current: ModelOption | null;
  readonly pressed: ModelOption;
  readonly pressedIsApplied: boolean;
  readonly restoreSelection?: (selection: ModelSelection) => ModelSelection;
}): ModelOption | null {
  if (input.pressedIsApplied) {
    return null;
  }
  if (input.current?.key === input.pressed.key) {
    return input.current;
  }
  return input.restoreSelection
    ? { ...input.pressed, selection: input.restoreSelection(input.pressed.selection) }
    : input.pressed;
}

export function canCommitPendingModel(
  pending: ModelOption,
  groups: ReadonlyArray<ProviderGroup>,
): boolean {
  return groups.some((group) =>
    group.models.some(
      (model) => model.key === pending.key && !model.isUnavailable && !model.isHidden,
    ),
  );
}

export function providerSectionIsCollapsed(input: {
  readonly defaultExpanded: boolean;
  readonly hasExpansionOverride: boolean;
  readonly isNarrowed: boolean;
}): boolean {
  if (input.isNarrowed) {
    return false;
  }
  return input.defaultExpanded ? input.hasExpansionOverride : !input.hasExpansionOverride;
}

export type ProviderQuota = {
  readonly percentLeft: number;
  /** The tightest window's name, such as "Weekly". */
  readonly label: string;
  readonly resetsAt: string | undefined;
};

/**
 * The most used limit that applies to `model`, or, with no model, to the whole account. A window
 * whose reset time has passed no longer counts.
 */
export function tightestProviderQuota(input: {
  readonly windows: ReadonlyArray<ServerProviderUsageWindow> | undefined;
  readonly model: string | null;
  readonly now: number;
}): ProviderQuota | null {
  let tightest: ServerProviderUsageWindow | null = null;
  for (const window of input.windows ?? []) {
    const applies =
      input.model === null
        ? !window.modelIds && !window.providerIds
        : (!window.modelIds || window.modelIds.includes(input.model)) &&
          (!window.providerIds || window.providerIds.includes(input.model.split("/")[0] ?? ""));
    if (!applies || (window.resetsAt && Date.parse(window.resetsAt) <= input.now)) continue;
    if (tightest === null || window.usedPercent > tightest.usedPercent) tightest = window;
  }
  return tightest === null
    ? null
    : {
        percentLeft: Math.min(100, Math.max(0, Math.round(100 - tightest.usedPercent))),
        label: tightest.label,
        resetsAt: tightest.resetsAt,
      };
}

/** Accounts at or below this much quota get their reset time spelled out. */
export const LOW_QUOTA_PERCENT_LEFT = 15;

/** The account holding the applied model leads, so its checkmark is visible without scrolling. */
export function providerGroupsAppliedFirst(
  groups: ReadonlyArray<ProviderGroup>,
  isApplied: (model: ModelOption) => boolean,
): ReadonlyArray<ProviderGroup> {
  const applied = groups.filter((group) => group.models.some(isApplied));
  return applied.length === 0
    ? groups
    : [...applied, ...groups.filter((g) => !applied.includes(g))];
}
