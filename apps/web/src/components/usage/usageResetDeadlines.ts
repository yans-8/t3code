import type { ServerProviderResetCredits } from "@t3tools/contracts";
import { msg } from "gt-react";
import {
  collectHttpQuotaSources,
  type LimitAccount,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";

import { usageCapacityPlan } from "./capacityTimeline";
import type { MessageResolver } from "../../i18n/messages";
import { providerClients } from "../settings/providerDriverMeta";

export const RESET_MINUTE = 60_000;
export const RESET_WARNING_WINDOW = 38 * RESET_MINUTE;

export interface UsageResetDeadline {
  readonly key: string;
  readonly kind: "expiry" | "global" | "refill" | "target";
  readonly at: number;
  readonly label: string;
  readonly strategy?: "prepare" | "redeem" | "early";
  /**
   * Pop-up times, soonest first. A banked reset is lost if it lapses, so it gets two. A weekly
   * refill gets one. Other refills only show in the Limits countdown.
   */
  readonly reminderMinutes: readonly number[];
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
  const weeklyRefills = new Set<string>();
  const add = (
    id: string,
    kind: UsageResetDeadline["kind"],
    timestamp: string | undefined,
    label: string,
    weeklyOwner?: string,
    strategy?: UsageResetDeadline["strategy"],
  ) => {
    const at = timestamp === undefined ? NaN : Date.parse(timestamp);
    if (!Number.isFinite(at)) return;
    const key = JSON.stringify([id, kind, at]);
    let reminderMinutes: readonly number[] =
      kind === "expiry" ? [5, 30] : kind === "target" ? [30] : [];
    if (weeklyOwner !== undefined) {
      // A model's weekly window refills with the account's; the first one listed speaks for both.
      const refill = `${weeklyOwner}:${Math.round(at / RESET_MINUTE)}`;
      if (!weeklyRefills.has(refill)) reminderMinutes = [30];
      weeklyRefills.add(refill);
    }
    deadlines.set(key, {
      key,
      kind,
      at,
      label,
      reminderMinutes,
      ...(strategy ? { strategy } : {}),
    });
  };
  for (const account of accounts) {
    const provider = providerClients.get(account.driver)?.label ?? account.driver;
    const label =
      account.displayName && account.displayName !== provider
        ? `${provider} · ${account.displayName}`
        : provider;
    const expiries = bankedResetExpirations(account.limits.resetCredits).map(({ at }) =>
      Date.parse(at ?? ""),
    );
    const weekly = account.limits.windows.find(
      (window) => window.kind === "weekly" && !window.modelIds && !window.providerIds,
    );
    const refill = Date.parse(weekly?.resetsAt ?? "");
    for (const window of account.limits.windows) {
      if (showWindow(account, window)) {
        add(
          `${account.key}:${window.id}`,
          "refill",
          window.resetsAt,
          `${label} · ${window.label}`,
          window.kind === "weekly" ? account.key : undefined,
          account.driver === "codex" &&
            window === weekly &&
            expiries.some((at) => at > refill && at - refill <= 7 * 24 * 60 * RESET_MINUTE)
            ? "prepare"
            : undefined,
        );
      }
    }
    if (account.limits.announcedWeeklyResetAt) {
      add(`${account.key}:global`, "global", account.limits.announcedWeeklyResetAt, label);
    }
    if (account.driver === "codex") {
      const plan = usageCapacityPlan(account.limits, Date.parse(account.limits.checkedAt));
      const first = plan?.steps[0];
      if (first && first.expiry - first.redeemAt > 60 * RESET_MINUTE) {
        add(
          `${account.key}:target`,
          "target",
          new Date(first.redeemAt).toISOString(),
          label,
          undefined,
          "early",
        );
      }
    }
    for (const { at, option } of bankedResetExpirations(account.limits.resetCredits)) {
      add(
        option ? `${account.key}:${option.creditId}` : account.key,
        "expiry",
        at,
        option ? `${label} · ${option.label}` : label,
        undefined,
        account.driver === "codex" && Number.isFinite(refill) && Date.parse(at ?? "") !== refill
          ? "redeem"
          : undefined,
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
          window.kind === "weekly" ? `${source.key}:${account.id}` : undefined,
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
  if (deadline.kind === "target")
    return resolve(msg("Capacity target in {minutes} min", { minutes }));
  if (deadline.kind === "expiry") {
    return resolve(msg("Banked reset expires in {minutes} min", { minutes }));
  }
  if (deadline.kind === "global") return resolve(msg("Global reset in {minutes} min", { minutes }));
  return resolve(msg("Quota refills in {minutes} min", { minutes }));
}

export function usageResetAction(deadline: UsageResetDeadline, resolve: MessageResolver) {
  if (deadline.strategy === "early")
    return resolve(
      msg(
        "Refresh usage. Redeem if near empty to bring forward future natural refills; otherwise keep using quota before expiry.",
      ),
    );
  if (deadline.strategy === "prepare")
    return resolve(
      msg(
        "Preserve this refill. Refresh the balance, then prioritize useful work before the banked reset expires.",
      ),
    );
  if (deadline.strategy === "redeem")
    return resolve(
      msg(
        "Refresh usage. If eligible, redeem before expiry after using as much quota as possible.",
      ),
    );
  return null;
}
