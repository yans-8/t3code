import { useGT } from "gt-react";
import type { LimitAccount } from "@t3tools/shared/usageLimits";
import { usageCapacityPlan } from "./capacityTimeline";

export function UsageCapacityPlan({
  accounts,
  now,
}: {
  accounts: readonly LimitAccount[];
  now: number;
}) {
  const gt = useGT();
  const date = (at: number) =>
    new Date(at).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
    });
  const plans = accounts.flatMap((account) => {
    if (account.driver !== "codex") return [];
    const plan = usageCapacityPlan(account.limits, now);
    return plan ? [{ account, plan }] : [];
  });
  if (!plans.length) return null;
  return (
    <section className="space-y-3 rounded-lg border border-border/60 px-3 py-3 text-xs">
      <div>
        <h2 className="text-sm font-medium">{gt`Maximize weekly capacity`}</h2>
        <p className="text-muted-foreground">
          {gt`Use quota before each refill. Switch accounts if one runs out early; preserve natural refills and redeem expiring credits only after useful work.`}
        </p>
      </div>
      {plans.map(({ account, plan }) => (
        <div key={account.key} className="space-y-1.5 border-t border-border/60 pt-2">
          <div className="flex flex-wrap justify-between gap-2 font-medium">
            <span>{account.displayName ?? account.driver}</span>
            <span className="text-success-foreground">
              {gt`Up to ${{ percent: plan.total }}% capacity through final redemption`}
            </span>
          </div>
          <p>
            {plan.remaining === 0
              ? gt`Allowance exhausted. Switch accounts and preserve the next refill unless this banked reset expires first.`
              : gt`Use ${{ percent: plan.remaining }}% remaining by ${{ date: date(plan.deadline) }} (${{ rate: Math.round((plan.remaining / ((plan.deadline - now) / 3_600_000)) * 10) / 10 }}% per hour).`}
          </p>
          {plan.steps.length < (account.limits.resetCredits?.availableCount ?? 0) ? (
            <p className="text-warning-foreground">
              {gt`Some reset expiry dates are unavailable; capacity estimate includes only dated credits.`}
            </p>
          ) : null}
          {plan.steps.map((step, index) => (
            <div key={step.key} className="space-y-0.5 pl-3 border-l border-border">
              {step.naturalRefills.map((at) => (
                <p key={at} className="text-muted-foreground">
                  {gt`Preserve refill ${{ date: date(at) }}`}
                </p>
              ))}
              <p className="font-medium text-warning-foreground">
                {gt`Reset ${{ number: index + 1 }} expires ${{ date: date(step.expiry) }}`}
              </p>
              {step.expiry - step.redeemAt > 60 * 60_000 ? (
                <p className="font-medium text-success-foreground">
                  {gt`Target redemption ${{ date: date(step.redeemAt) }} to preserve more future capacity`}
                </p>
              ) : null}
              <p>
                {step.hours > 0
                  ? gt`Use up to ${{ percent: step.allowance }}% from ${{ start: date(step.start) }} in ${{ hours: Math.round(step.hours * 10) / 10 }} hours (${{ rate: Math.round((step.allowance / step.hours) * 10) / 10 }}% per hour); redeem near empty by the target.`
                  : gt`Expires alongside another credit; you need separate usage between redemptions.`}
              </p>
              {index === 0 && plan.active && plan.remaining >= 80 ? (
                <p className="text-muted-foreground">
                  {gt`Use more than 20% of the allowance before manual redemption becomes eligible.`}
                </p>
              ) : null}
            </div>
          ))}
          <p className="text-muted-foreground">
            {gt`Future refills are projected; dates change after redemption. Refresh after every refill or reset. Account routing and reserves still apply.`}
          </p>
        </div>
      ))}
    </section>
  );
}
