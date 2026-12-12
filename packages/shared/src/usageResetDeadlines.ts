import type { ServerProvider, ServerProviderResetCredits } from "@t3tools/contracts";

import {
  usageCapacityPlan,
  type collectHttpQuotaSources,
  type LimitAccount,
  type LimitPoolWindow,
} from "./usageLimits.ts";

export const RESET_MINUTE = 60_000;
/** Usage shows a reset warning this long before it happens. */
const RESET_WARNING_WINDOW = 38 * RESET_MINUTE;

export interface UsageResetDeadline {
  readonly key: string;
  readonly kind: "expiry" | "global" | "refill" | "opportunity";
  readonly at: number;
  readonly label: string;
}

export function usageResetOpportunity(account: LimitAccount): number | null {
  if (account.driver !== "codex") return null;
  return (
    usageCapacityPlan(account.limits, Date.parse(account.limits.checkedAt))?.opportunityUntil ??
    null
  );
}

export function usageResetIsVisible(
  deadline: Pick<UsageResetDeadline, "at" | "kind">,
  now: number,
  window = RESET_WARNING_WINDOW,
) {
  const remaining = deadline.at - now;
  return remaining > 0 && (deadline.kind === "opportunity" || remaining <= window);
}

export function usageResetChangeDelay(
  deadline: Pick<UsageResetDeadline, "at"> & Partial<Pick<UsageResetDeadline, "kind">>,
  now: number,
  window = RESET_WARNING_WINDOW,
) {
  const remaining = deadline.at - now;
  if (remaining <= 0) return Infinity;
  if (deadline.kind === "opportunity") return remaining;
  return remaining > window ? remaining - window : remaining % RESET_MINUTE || RESET_MINUTE;
}

function bankedResetExpirations(credits: ServerProviderResetCredits | undefined) {
  if (!credits?.availableCount) return [];
  if (credits.options?.length) {
    return credits.options
      .filter((option) => option.availableCount > 0)
      .map((option) => ({ at: option.expiresAt, option }));
  }
  return [...(credits.expiresAt ?? []), credits.nextExpiresAt].map((at) => ({
    at,
    option: undefined,
  }));
}

/** The first banked reset to expire within a week. */
export function upcomingBankedResetExpiry(
  credits: ServerProviderResetCredits | undefined,
  now: number,
): number | null {
  const cutoff = now + 7 * 24 * 60 * RESET_MINUTE;
  const earliest = bankedResetExpirations(credits)
    .map(({ at }) => (at === undefined ? NaN : Date.parse(at)))
    .reduce((next, at) => (at > now && at <= cutoff ? Math.min(next, at) : next), Infinity);
  return Number.isFinite(earliest) ? earliest : null;
}

/** An announced global reset that comes before this window's own refill. */
export function upcomingGlobalReset(
  announcedAt: string | undefined,
  windowResetsAt: string | undefined,
  now: number,
): number | null {
  const at = Date.parse(announcedAt ?? "");
  if (!Number.isFinite(at) || at <= now) return null;
  const refill = Date.parse(windowResetsAt ?? "");
  return Number.isFinite(refill) && refill <= at ? null : at;
}

/** The first banked reset still to expire, however far off. */
export function nextBankedResetExpiry(
  credits: ServerProviderResetCredits | undefined,
  now: number,
): number | null {
  const earliest = bankedResetExpirations(credits)
    .map(({ at }) => (at === undefined ? NaN : Date.parse(at)))
    .reduce((next, at) => (at > now ? Math.min(next, at) : next), Infinity);
  return Number.isFinite(earliest) ? earliest : null;
}

/** Every refill, announced global reset and banked-reset expiry the visible limits will see. */
export function collectUsageResetDeadlines(
  accounts: readonly LimitAccount[],
  quotaSources: ReturnType<typeof collectHttpQuotaSources>,
  providerLabel: (driver: ServerProvider["driver"]) => string,
  showWindow: (
    account: LimitAccount,
    window: Pick<LimitPoolWindow, "id" | "kind">,
  ) => boolean = () => true,
): UsageResetDeadline[] {
  const deadlines = new Map<string, UsageResetDeadline>();
  const add = (
    id: string,
    kind: UsageResetDeadline["kind"],
    timestamp: string | number | undefined,
    label: string,
  ) => {
    const at = typeof timestamp === "number" ? timestamp : Date.parse(timestamp ?? "");
    if (!Number.isFinite(at)) return;
    const key = JSON.stringify([id, kind, at]);
    deadlines.set(key, { key, kind, at, label });
  };
  for (const account of accounts) {
    const provider = providerLabel(account.driver);
    const label =
      account.displayName && account.displayName !== provider
        ? `${provider} · ${account.displayName}`
        : provider;
    for (const window of account.limits.windows) {
      if (showWindow(account, window)) {
        add(`${account.key}:${window.id}`, "refill", window.resetsAt, `${label} · ${window.label}`);
      }
    }
    if (account.limits.announcedWeeklyResetAt) {
      add(`${account.key}:global`, "global", account.limits.announcedWeeklyResetAt, label);
    }
    const opportunityUntil = usageResetOpportunity(account);
    if (opportunityUntil !== null) {
      add(`${account.key}:opportunity`, "opportunity", opportunityUntil, label);
    }
    for (const { at, option } of bankedResetExpirations(account.limits.resetCredits)) {
      add(
        option ? `${account.key}:${option.creditId}` : account.key,
        "expiry",
        at,
        option ? `${label} · ${option.label}` : label,
      );
    }
  }
  for (const source of quotaSources) {
    for (const account of source.quotaAccounts ?? []) {
      for (const window of account.windows) {
        add(
          `${source.key}:${account.id}:${window.id}`,
          "refill",
          window.resetsAt,
          `${source.label} · ${account.label} · ${window.label}`,
        );
      }
    }
  }
  return [...deadlines.values()].sort((a, b) => a.at - b.at);
}
