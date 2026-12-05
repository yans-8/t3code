import type { ServerProvider } from "@t3tools/contracts";
import type {
  collectHttpQuotaSources,
  LimitAccount,
  LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import {
  collectUsageResetDeadlines,
  RESET_MINUTE,
  type UsageResetDeadline,
} from "@t3tools/shared/usageResetDeadlines";

// The Mac pops a toast anywhere in the app 30 min before a weekly refill (once per account, since a
// model's weekly window refills with the account's) and 30 and 5 min before a banked reset
// expires. The phone's home is Needs you, so those same moments show there.

export const NEEDS_YOU_RESET_WINDOW = 30 * RESET_MINUTE;

const weeklyOnly = (_: LimitAccount, window: Pick<LimitPoolWindow, "kind">) =>
  window.kind === "weekly";

/** Weekly refills (one per account and refill time) and banked-reset expiries. */
export function needsYouResetDeadlines(
  accounts: readonly LimitAccount[],
  quotaSources: ReturnType<typeof collectHttpQuotaSources>,
  providerLabel: (driver: ServerProvider["driver"]) => string,
): UsageResetDeadline[] {
  const result: UsageResetDeadline[] = [];
  const onePerRefill = (deadlines: readonly UsageResetDeadline[]) => {
    const seen = new Set<number>();
    for (const deadline of deadlines) {
      if (deadline.kind === "global") continue;
      if (deadline.kind === "refill") {
        const minute = Math.round(deadline.at / RESET_MINUTE);
        if (seen.has(minute)) continue;
        seen.add(minute);
      }
      result.push(deadline);
    }
  };
  for (const account of accounts) {
    onePerRefill(collectUsageResetDeadlines([account], [], providerLabel, weeklyOnly));
  }
  for (const source of quotaSources) {
    for (const quotaAccount of source.quotaAccounts ?? []) {
      const weekly = {
        ...quotaAccount,
        windows: quotaAccount.windows.filter(({ kind }) => kind === "weekly"),
      };
      onePerRefill(
        collectUsageResetDeadlines([], [{ ...source, quotaAccounts: [weekly] }], providerLabel),
      );
    }
  }
  result.sort((a, b) => a.at - b.at);
  return result;
}

export function alertingResetDeadlines(
  deadlines: readonly UsageResetDeadline[],
  now: number,
): UsageResetDeadline[] {
  return deadlines.filter(({ at }) => at > now && at - now <= NEEDS_YOU_RESET_WINDOW);
}

/** When the shown list next changes: a deadline enters the window or a shown minute passes. */
export function nextResetChange(
  deadlines: readonly Pick<UsageResetDeadline, "at">[],
  now: number,
): number | null {
  let next = Infinity;
  for (const { at } of deadlines) {
    const remaining = at - now;
    if (remaining <= 0) continue;
    const delay =
      remaining > NEEDS_YOU_RESET_WINDOW
        ? remaining - NEEDS_YOU_RESET_WINDOW
        : remaining % RESET_MINUTE || RESET_MINUTE;
    next = Math.min(next, delay);
  }
  return Number.isFinite(next) ? now + next : null;
}
