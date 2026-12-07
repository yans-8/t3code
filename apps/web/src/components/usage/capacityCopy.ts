import type { ModelAccountCapacity } from "@t3tools/shared/usageLimits";
import { msg } from "gt-react";
import type { MessageResolver } from "../../i18n/messages";

const eastern = "America/New_York";

export function capacityDate(at: number, locale: string, dateOnly = false) {
  return new Intl.DateTimeFormat(locale, {
    timeZone: eastern,
    month: "short",
    day: "numeric",
    ...(dateOnly ? {} : { hour: "numeric", minute: "2-digit" }),
  }).format(at);
}

export function capacityDeadlineLabel(
  deadline: NonNullable<ModelAccountCapacity["deadline"]>,
  locale: string,
  m: MessageResolver,
) {
  const date = capacityDate(deadline.at, locale);
  switch (deadline.kind) {
    case "refill":
      return m(msg`Refills ${{ date }}`);
    case "global":
      return m(msg`Global reset ${{ date }}`);
    case "expiry":
      return m(msg`Reset expires ${{ date }}`);
    case "target":
      return m(msg`Redeem target ${{ date }}`);
  }
}

export const capacityStatus = {
  available: msg`Available`,
  protected: msg`Reserve protected`,
  onPace: msg`No spare`,
  low: msg`Low allowance`,
  exhausted: msg`Exhausted`,
  unknown: msg`Unknown`,
  stale: msg`Stale reading`,
  unavailable: msg`Unavailable`,
};

export function capacityReason(capacity: ModelAccountCapacity, m: MessageResolver) {
  switch (capacity.status) {
    case "available":
      if (capacity.isSonam) return m(msg`Overflow only if the work fits above Sonam’s reserve.`);
      if (capacity.plan)
        return m(msg`Use this allowance before the next deadline; preserve natural refills.`);
      return m(msg`Spare weekly allowance above pace.`);
    case "protected":
      return m(msg`Keep this allowance for Sonam’s own work.`);
    case "exhausted":
      return m(msg`Switch accounts. Refresh after a refill or manual reset.`);
    case "stale":
      return m(msg`Refresh Limits before using this reading.`);
    case "unknown":
      return m(msg`No verified weekly allowance and deadline.`);
    case "low":
      return m(msg`Save the little allowance left for work that needs this account.`);
    case "onPace":
      return m(msg`The remaining allowance is at or below weekly pace.`);
    case "unavailable":
      return m(msg`This account has no usable subscription limits.`);
  }
}

/** Show pacing separately from the full deadline allowance used to rank Yan's Codex. */
export function capacityPaceLabel(capacity: ModelAccountCapacity, m: MessageResolver) {
  if (capacity.isSonam) return m(msg`${{ percent: capacity.spendable }}% above reserve`);
  const spare = capacity.paceSpare;
  if (spare === null) return m(msg`Pace unverified`);
  if (spare < 0) return m(msg`${{ percent: -spare }}% below pace`);
  return m(msg`${{ percent: spare }}% above pace`);
}
