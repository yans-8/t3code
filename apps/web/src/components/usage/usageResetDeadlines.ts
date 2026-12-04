import type { ServerProviderResetCredits } from "@t3tools/contracts";
import { msg } from "gt-react";
import {
  collectHttpQuotaSources,
  type LimitAccount,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";

import type { MessageResolver } from "../../i18n/messages";
import { providerClients } from "../settings/providerDriverMeta";

export const RESET_MINUTE = 60_000;
export const RESET_REMINDER_MINUTES = [2, 5, 15, 30, 38] as const;
export const RESET_WARNING_WINDOW = 38 * RESET_MINUTE;

export interface UsageResetDeadline {
  readonly key: string;
  readonly kind: "expiry" | "global" | "refill";
  readonly at: number;
  readonly label: string;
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

export function collectUsageResetDeadlines(
  accounts: readonly LimitAccount[],
  quotaSources: ReturnType<typeof collectHttpQuotaSources>,
  showWindow: (
    account: LimitAccount,
    window: Pick<LimitPoolWindow, "id" | "kind">,
  ) => boolean = () => true,
): UsageResetDeadline[] {
  const deadlines = new Map<string, UsageResetDeadline>();
  const add = (
    id: string,
    kind: UsageResetDeadline["kind"],
    timestamp: string | undefined,
    label: string,
  ) => {
    const at = timestamp === undefined ? NaN : Date.parse(timestamp);
    if (!Number.isFinite(at)) return;
    const key = JSON.stringify([id, kind, at]);
    deadlines.set(key, { key, kind, at, label });
  };
  for (const account of accounts) {
    const provider = providerClients.get(account.driver)?.label ?? account.driver;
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

export function usageResetMessage(
  deadline: UsageResetDeadline,
  now: number,
  resolve: MessageResolver,
) {
  const minutes = Math.ceil((deadline.at - now) / RESET_MINUTE);
  if (deadline.kind === "expiry") {
    return resolve(msg("Banked reset expires in {minutes} min", { minutes }));
  }
  if (deadline.kind === "global") return resolve(msg("Global reset in {minutes} min", { minutes }));
  return resolve(msg("Quota refills in {minutes} min", { minutes }));
}
