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
  readonly kind: "expiry" | "refill";
  readonly at: number;
  readonly label: string;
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
    const credits = account.limits.resetCredits;
    if (!credits?.availableCount) continue;
    if (credits.options?.length) {
      for (const option of credits.options) {
        if (option.availableCount > 0) {
          add(
            `${account.key}:${option.creditId}`,
            "expiry",
            option.expiresAt,
            `${label} · ${option.label}`,
          );
        }
      }
    } else {
      for (const at of credits.expiresAt ?? []) add(account.key, "expiry", at, label);
      add(account.key, "expiry", credits.nextExpiresAt, label);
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
  return deadline.kind === "expiry"
    ? resolve(msg("Banked reset expires in {minutes} min", { minutes }))
    : resolve(msg("Quota refills in {minutes} min", { minutes }));
}
