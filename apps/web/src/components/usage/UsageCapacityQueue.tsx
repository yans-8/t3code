import type { ModelAccountCapacity } from "@t3tools/shared/usageLimits";
import { useGT, useLocale, useMessages } from "gt-react";
import type { ReactNode } from "react";
import { cn } from "~/lib/utils";
import { Button } from "../ui/button";
import {
  capacityDeadlineLabel,
  capacityPaceLabel,
  capacityReason,
  capacityStatus,
} from "./capacityCopy";
import { type ExpiringApiCredit, UsageCapacityCalendar } from "./UsageCapacityCalendar";

interface QueueAccount {
  readonly id: string;
  readonly label: string;
  readonly model: string | null;
  readonly capacity: ModelAccountCapacity;
  readonly duplicate: boolean;
  readonly ready: boolean;
  readonly bankedCount: number;
}

export function UsageCapacityQueue({
  accounts,
  credits,
  now,
  environmentLabel,
  presetPicker,
  onPick,
}: {
  readonly accounts: readonly QueueAccount[];
  readonly credits: readonly ExpiringApiCredit[];
  readonly now: number;
  readonly environmentLabel?: string | undefined;
  readonly presetPicker?: ReactNode;
  readonly onPick?: ((id: string) => void) | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const dollars = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });
  const grantDate = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const ranked = accounts.filter(({ model, capacity }) => model && capacity.status === "available");
  if (accounts.length === 0 && credits.length === 0) return null;
  return (
    <section
      aria-label={gt`Account capacity queue`}
      className="@container/capacity min-w-0 rounded-lg border border-border/70 bg-card px-3 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2.5">
        <h2 className="text-sm font-semibold">{gt`Account capacity queue`}</h2>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
          {environmentLabel ? <span>{environmentLabel}</span> : null}
          {presetPicker}
          <span>{gt`Weekly · Eastern time`}</span>
        </div>
      </div>
      <ol className="divide-y divide-border/60 border-t border-border/70">
        {accounts.map((account) => {
          const { id, label, model, capacity, duplicate, ready } = account;
          const index = ranked.indexOf(account);
          const eligible = index >= 0;
          const status = duplicate || !ready ? "unavailable" : capacity.status;
          const usable = eligible
            ? Math.max(0, capacity.isSonam ? capacity.spendable : (capacity.paceSpare ?? 0))
            : 0;
          const paceLabel = capacityPaceLabel(capacity, m);
          const reserve = duplicate ? 0 : capacity.protected;
          const remaining = duplicate ? null : capacity.remaining;
          const statusLabel = eligible
            ? index === 0
              ? gt`Use next`
              : index === 1
                ? gt`Use after`
                : gt`Alternative`
            : ready && !duplicate && !model
              ? gt`No matching model`
              : m(capacityStatus[status]);
          const reason = duplicate
            ? gt`Signed into the same Codex account as Sonam. Use the Sonam row for this balance.`
            : !ready
              ? gt`Check this account in Provider settings.`
              : !model
                ? gt`No eligible model for this preset on this account.`
                : capacityReason(capacity, m);
          return (
            <li
              key={id}
              className="grid items-center gap-x-4 gap-y-1 py-2.5 @lg/capacity:grid-cols-[minmax(8rem,1fr)_minmax(9rem,1fr)_minmax(9rem,auto)]"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <h3 className="text-sm font-medium">{label}</h3>
                  <span
                    className={cn(
                      "rounded px-1.5 py-0.5 font-medium",
                      index === 0
                        ? "bg-success/15 text-success-foreground"
                        : status === "protected" || status === "stale"
                          ? "bg-warning/15 text-warning-foreground"
                          : "bg-muted text-muted-foreground",
                    )}
                  >
                    {statusLabel}
                  </span>
                </div>
                <p className="mt-0.5 text-muted-foreground">{reason}</p>
              </div>
              <div className="min-w-0">
                {remaining !== null ? (
                  <>
                    <div className="flex flex-wrap gap-x-2 tabular-nums">
                      <span className="font-medium">
                        {status === "stale"
                          ? gt`${{ percent: remaining }}% last reported`
                          : gt`${{ percent: remaining }}% left`}
                      </span>
                      {eligible ? (
                        <span
                          className={
                            usable > 0 ? "text-success-foreground" : "text-muted-foreground"
                          }
                        >
                          {paceLabel}
                        </span>
                      ) : null}
                      {reserve > 0 ? (
                        <span className="text-warning-foreground">{gt`${{ percent: reserve }}% protected`}</span>
                      ) : null}
                    </div>
                    <div
                      aria-hidden="true"
                      className="relative mt-1 h-1.5 overflow-hidden rounded-full bg-muted"
                    >
                      <span
                        className="absolute inset-y-0 start-0 rounded-full bg-foreground/25"
                        style={{ width: `${remaining}%` }}
                      />
                      <span
                        className="absolute inset-y-0 start-0 bg-success"
                        style={{ width: `${usable}%` }}
                      />
                      <span
                        className="absolute inset-y-0 border-s border-background bg-warning/65"
                        style={{ insetInlineStart: `${usable}%`, width: `${reserve}%` }}
                      />
                    </div>
                  </>
                ) : (
                  <span className="text-muted-foreground">{gt`Weekly balance unverified`}</span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 @lg/capacity:flex-col @lg/capacity:items-end">
                {!duplicate && capacity.deadline ? (
                  <time
                    className="text-muted-foreground tabular-nums"
                    dateTime={new Date(capacity.deadline.at).toISOString()}
                  >
                    {capacityDeadlineLabel(capacity.deadline, locale, m)}
                  </time>
                ) : null}
                {eligible && onPick ? (
                  <Button
                    variant="outline"
                    size="xs"
                    onClick={() => onPick(id)}
                    aria-label={gt`Choose ${{ account: label }} · ${{ model }} · ${{ pace: paceLabel }}`}
                  >
                    {model}
                  </Button>
                ) : model ? (
                  <span className="text-muted-foreground">{model}</span>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>
      {ranked.length === 0 ? (
        <p className="border-t border-border/60 py-2 text-muted-foreground">{gt`No verified spare for these models.`}</p>
      ) : null}
      {credits.length > 0 ? (
        <div className="space-y-1 border-t border-border/70 py-2">
          {credits.map((credit) => (
            <div key={credit.id} className="flex flex-wrap justify-between gap-x-2 gap-y-1">
              <span className="font-medium text-warning-foreground">
                {credit.projection
                  ? gt`${{ name: credit.label }} API credit · about ${{ amount: dollars.format(credit.projection.unusedUsd) }} projected unused`
                  : gt`${{ name: credit.label }} API credit · ${{ amount: dollars.format(credit.remainingUsd) }} left`}
              </span>
              <span className="text-muted-foreground">{gt`Ends ${{ date: grantDate.format(credit.endsAt) }}`}</span>
            </div>
          ))}
        </div>
      ) : null}
      <UsageCapacityCalendar
        accounts={accounts.filter(({ duplicate, ready }) => !duplicate && ready)}
        credits={credits}
        now={now}
      />
      <details className="border-t border-border/70 pb-1">
        <summary className="min-h-8 cursor-pointer rounded-sm py-2 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">{gt`How capacity is ranked`}</summary>
        <div className="space-y-1 pb-2 text-muted-foreground">
          <p>{gt`The green portion shows spare above weekly pace (or above Sonam’s reserve). Yan’s Codex is ranked by the full remaining allowance before its next planned deadline, not by how much to spend right now. Five-hour limits are not used in ranking.`}</p>
          <p>{gt`Sonam keeps her remaining weekly pace plus the larger of 30% of that pace or five points. Work that needs Yan’s account stays on Yan’s account.`}</p>
          {accounts.flatMap(({ id, label, capacity, duplicate }) =>
            capacity.plan && !duplicate
              ? [
                  <p
                    key={id}
                  >{gt`${{ label }}: up to ${{ percent: capacity.plan.total }}% of one weekly allowance through the final redemption, before routing and reserves.`}</p>,
                ]
              : [],
          )}
        </div>
      </details>
    </section>
  );
}
