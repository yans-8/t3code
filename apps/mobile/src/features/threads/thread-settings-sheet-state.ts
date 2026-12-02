import type { ModelOption, ProviderGroup } from "../../lib/modelOptions";
import type { ServerProviderUsageWindow } from "@t3tools/contracts";

export function canCommitModel(picked: ModelOption, groups: ReadonlyArray<ProviderGroup>): boolean {
  return groups.some((group) =>
    group.models.some(
      (model) => model.key === picked.key && !model.isUnavailable && !model.isHidden,
    ),
  );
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
