/** Limits raises an alert only for capacity that would be lost within this window. */
export const CAPACITY_ALERT_WINDOW_MS = 24 * 60 * 60_000;
/** Points of weekly allowance projected unused at refill before underuse is worth an alert. */
export const UNDERUSE_ALERT_POINTS = 10;

export interface CapacityAlertAccount {
  readonly id: string;
  readonly label: string;
  /** False for stale, unknown or duplicate readings, which cannot support an underuse alert. */
  readonly reliable: boolean;
  /** The account's next natural weekly refill. */
  readonly refill: number | null;
  /** Points above even pace, the allowance left unused if spending continues at pace. */
  readonly paceSpare: number | null;
  readonly bankedResetExpiry: number | null;
  readonly globalReset: number | null;
}

export interface CapacityAlertCredit {
  readonly id: string;
  readonly label: string;
  readonly endsAt: number | null;
  readonly unusedUsd: number | null;
}

export type CapacityAlert =
  | {
      readonly kind: "underuse";
      readonly key: string;
      readonly at: number;
      readonly label: string;
      readonly unused: number;
    }
  | {
      readonly kind: "bankedReset";
      readonly key: string;
      readonly at: number;
      readonly label: string;
    }
  | {
      readonly kind: "globalReset";
      readonly key: string;
      readonly at: number;
      readonly labels: readonly string[];
    }
  | {
      readonly kind: "apiCredit";
      readonly key: string;
      readonly at: number;
      readonly label: string;
      readonly unusedUsd: number;
    };

/**
 * The few capacity events critical enough for a banner, soonest first: allowance going unused at
 * a refill, a banked reset expiring, a reported global reset, or API credit ending unspent, each
 * only within the next 24 hours.
 */
export function capacityAlerts(
  accounts: readonly CapacityAlertAccount[],
  credits: readonly CapacityAlertCredit[],
  now: number,
): CapacityAlert[] {
  const soon = (at: number | null): at is number =>
    at !== null && at > now && at - now <= CAPACITY_ALERT_WINDOW_MS;
  const alerts: CapacityAlert[] = [];
  const globals = new Map<number, string[]>();
  for (const account of accounts) {
    if (
      account.reliable &&
      soon(account.refill) &&
      account.paceSpare !== null &&
      account.paceSpare > UNDERUSE_ALERT_POINTS
    ) {
      alerts.push({
        kind: "underuse",
        key: `underuse:${account.id}`,
        at: account.refill,
        label: account.label,
        unused: account.paceSpare,
      });
    }
    if (soon(account.bankedResetExpiry)) {
      alerts.push({
        kind: "bankedReset",
        key: `banked:${account.id}`,
        at: account.bankedResetExpiry,
        label: account.label,
      });
    }
    if (soon(account.globalReset)) {
      globals.set(account.globalReset, [
        ...(globals.get(account.globalReset) ?? []),
        account.label,
      ]);
    }
  }
  for (const [at, labels] of globals) {
    alerts.push({ kind: "globalReset", key: `global:${at}`, at, labels });
  }
  for (const credit of credits) {
    if (soon(credit.endsAt) && credit.unusedUsd !== null && credit.unusedUsd > 0) {
      alerts.push({
        kind: "apiCredit",
        key: `credit:${credit.id}`,
        at: credit.endsAt,
        label: credit.label,
        unusedUsd: credit.unusedUsd,
      });
    }
  }
  return alerts.sort((a, b) => a.at - b.at);
}
