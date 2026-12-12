import type { ApiGrantRow } from "@t3tools/shared/apiGrants";
import type { ModelAccountCapacity } from "@t3tools/shared/usageLimits";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { useGT, useLocale } from "gt-react";
import { capacityDate } from "./capacityCopy";

export type ExpiringApiCredit = ApiGrantRow & { endsAt: number; remainingUsd: number };

interface PlanAccount {
  readonly id: string;
  readonly label: string;
  readonly capacity: ModelAccountCapacity;
  readonly bankedCount: number;
}

export function UsageCapacityActionPlan({
  accounts,
  credits,
}: {
  readonly accounts: readonly PlanAccount[];
  readonly credits: readonly ExpiringApiCredit[];
}) {
  const gt = useGT();
  const locale = useLocale();
  const date = (at: number) => capacityDate(at, locale);
  const grantDate = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const planned = accounts
    .flatMap((account) => {
      const plan = account.capacity.plan;
      return plan ? [{ ...account, plan }] : [];
    })
    .sort((a, b) => a.plan.deadline - b.plan.deadline);
  const unverified = accounts.some(
    ({ bankedCount, capacity }) => bankedCount > (capacity.plan?.expiries.length ?? 0),
  );
  const waiting =
    planned.length > 0 && planned.every(({ plan }) => plan.nextRefill <= plan.expiresAt);

  return (
    <section aria-label={gt`Action plan`} className="space-y-2 border-t border-border/70 py-2.5">
      <h3 className="text-sm font-semibold">{gt`Action plan`}</h3>
      <p className="font-medium">
        {waiting
          ? gt`Now: keep working. Wait for the scheduled resets before using banked resets.`
          : planned.length > 0
            ? gt`Now: use existing quota. Redeem a banked reset near empty before its deadline.`
            : unverified
              ? gt`Now: refresh Limits to check banked reset deadlines.`
              : gt`Now: follow the account queue. No verified banked resets to redeem.`}
      </p>
      <ol className="space-y-2">
        {credits.map((credit) => (
          <li key={credit.id}>
            <span className="font-medium">{gt`By ${{ date: grantDate.format(credit.endsAt) }}: ${{ account: credit.label }} API credit.`}</span>{" "}
            <span className="text-muted-foreground">{gt`Use for eligible paid work before it ends.`}</span>
          </li>
        ))}
        {planned.map(({ id, label, capacity, plan }) => {
          const { nextRefill, expiresAt, opportunityUntil, expiries } = plan;
          const waitForRefill = nextRefill < expiresAt;
          const later = expiries.slice(1);
          return (
            <li key={id} className="space-y-0.5">
              <p className="font-medium">
                {waitForRefill
                  ? gt`Until ${{ date: date(nextRefill) }}: ${{ account: label }}`
                  : gt`Now: ${{ account: label }}`}
              </p>
              <p className="text-muted-foreground">
                {capacity.remaining === 0
                  ? waitForRefill
                    ? gt`Wait for the scheduled reset.`
                    : gt`The weekly quota is empty.`
                  : capacity.isSonam
                    ? gt`Use current quota for Sonam’s work; use only spare above her reserve for overflow.`
                    : gt`Use the remaining weekly quota for useful work.`}
                {waitForRefill && capacity.remaining !== 0 ? (
                  <> {gt`After the scheduled reset, use the fresh allowance.`}</>
                ) : null}
              </p>
              {nextRefill === expiresAt ? (
                <p className="text-muted-foreground">
                  {gt`The credit expires at the scheduled reset; there is no separate usage window.`}
                </p>
              ) : (
                <p>
                  <span className="font-medium text-warning-foreground">
                    {gt`Redeem before ${{ date: date(expiresAt) }}`}
                  </span>
                  {" · "}
                  {opportunityUntil !== null
                    ? gt`Prioritize useful work in the first day or two. Consider redeeming early once weekly quota is nearly empty.`
                    : gt`When near empty, or before expiry if useful.`}
                </p>
              )}
              {nextRefill - expiresAt >= 60_000 ? (
                <p className="text-muted-foreground">
                  {gt`Redeeming at expiry brings quota forward by about ${{ duration: formatDuration(nextRefill - expiresAt) }} compared with the next free refill.`}
                </p>
              ) : null}
              {later.length > 0 ? (
                <p className="text-muted-foreground">
                  {gt`Later banked reset deadlines: ${{ dates: later.map(date).join(", ") }}.`}
                </p>
              ) : null}
            </li>
          );
        })}
      </ol>
      {planned.length > 0 ? (
        <p className="text-muted-foreground">{gt`Only the redemption must happen before expiry, not consumption of the new quota. Refresh after each reset.`}</p>
      ) : null}
      {unverified ? (
        <p className="text-warning-foreground">{gt`Some banked reset deadlines are unverified. Refresh Limits or check account details.`}</p>
      ) : null}
    </section>
  );
}
