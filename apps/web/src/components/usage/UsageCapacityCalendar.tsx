import type { ApiGrantRow } from "@t3tools/shared/apiGrants";
import type { ModelAccountCapacity } from "@t3tools/shared/usageLimits";
import { useGT, useLocale } from "gt-react";
import { useState } from "react";
import { cn } from "~/lib/utils";
import { capacityDate } from "./capacityCopy";

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const TIGHT_WINDOW = DAY;

export type ExpiringApiCredit = ApiGrantRow & { endsAt: number; remainingUsd: number };

interface CalendarAccount {
  readonly id: string;
  readonly label: string;
  readonly capacity: ModelAccountCapacity;
  readonly bankedCount: number;
}

type EventKind = "refill" | "global" | "target" | "expiry";
interface CalendarEvent {
  readonly key: string;
  readonly at: number;
  readonly kind: EventKind;
  readonly projected?: boolean;
  readonly windowHours?: number;
  readonly redeem?: boolean;
}

function accountEvents({ capacity }: CalendarAccount, now: number) {
  if (
    capacity.status === "unknown" ||
    capacity.status === "unavailable" ||
    capacity.status === "stale"
  )
    return [];
  const events: CalendarEvent[] = [];
  const addRefill = (at: number, projected: boolean) =>
    events.push({
      key: `refill:${at}`,
      at,
      kind: at === capacity.globalReset ? "global" : "refill",
      projected,
    });
  if (capacity.plan) {
    for (const [index, step] of capacity.plan.steps.entries()) {
      for (const at of step.naturalRefills) addRefill(at, index > 0 && at !== capacity.refill);
      const early = step.expiry - step.redeemAt >= 60_000;
      if (early && step.hours > 0) {
        events.push({
          key: `${step.key}:target`,
          at: step.redeemAt,
          kind: "target",
          windowHours: step.hours,
          redeem: true,
        });
      }
      events.push({
        key: `${step.key}:expiry`,
        at: step.expiry,
        kind: "expiry",
        ...(!early
          ? { windowHours: step.hours, redeem: step.hours > 0 || step.allowance === 0 }
          : {}),
      });
    }
  } else {
    if (
      capacity.refill !== null &&
      capacity.refill > now &&
      (capacity.globalReset === null || capacity.refill <= capacity.globalReset)
    ) {
      addRefill(capacity.refill, false);
    }
    if (capacity.globalReset !== null && capacity.globalReset !== capacity.refill) {
      addRefill(capacity.globalReset, false);
    }
  }
  return events.toSorted((a, b) => a.at - b.at);
}

export function UsageCapacityCalendar({
  accounts,
  credits,
  now,
}: {
  readonly accounts: readonly CalendarAccount[];
  readonly credits: readonly ExpiringApiCredit[];
  readonly now: number;
}) {
  const gt = useGT();
  const locale = useLocale();
  const grantDate = new Intl.DateTimeFormat(locale, {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
  const rows = accounts.map((account) => ({ ...account, events: accountEvents(account, now) }));
  const rankedDeadlines = accounts
    .flatMap(({ capacity }) =>
      capacity.spendable > 0 && capacity.deadline ? [capacity.deadline.at] : [],
    )
    .sort((a, b) => a - b);
  const collision = rankedDeadlines.some(
    (at, index) => index > 0 && at - rankedDeadlines[index - 1]! < TIGHT_WINDOW,
  );
  const complex =
    accounts.some(({ capacity }) => capacity.plan !== null) || credits.length > 0 || collision;
  const [expanded, setExpanded] = useState<boolean | null>(null);
  const open = expanded ?? complex;
  const actions = [
    ...rows.flatMap(({ id, label, events }) =>
      events.map((event) => ({
        key: `${id}:${event.key}`,
        label,
        event,
        credit: null,
        at: event.at,
      })),
    ),
    ...credits.map((credit) => ({
      key: `api:${credit.id}`,
      label: credit.label,
      event: null,
      credit,
      at: credit.endsAt + DAY / 2,
    })),
  ].sort((a, b) => a.at - b.at);
  const end = Math.max(now + DAY, ...actions.map(({ at }) => at));
  const position = (at: number) => Math.max(0, Math.min(100, (100 * (at - now)) / (end - now)));
  const detail = (event: CalendarEvent) => {
    switch (event.kind) {
      case "refill":
        return event.projected ? gt`Projected natural refill` : gt`Preserve natural refill`;
      case "global":
        return gt`Announced reset · refresh allowance`;
      case "target":
        return gt`Early target · redeem near empty if useful`;
      case "expiry":
        return event.redeem
          ? gt`Hard expiry · redeem near empty if useful`
          : event.windowHours === 0
            ? gt`Hard expiry · no separate usage window`
            : gt`Hard expiry if still unused`;
    }
  };

  return (
    <details open={open} className="border-t border-border/70">
      <summary
        className="min-h-8 cursor-pointer rounded-sm py-2 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        onClick={(event) => {
          event.preventDefault();
          setExpanded(!open);
        }}
      >
        {gt`Capacity calendar`}
      </summary>
      {open ? (
        <div className="space-y-2.5 pb-2">
          {actions.length === 0 ? (
            <p className="text-muted-foreground">{gt`No verified upcoming capacity deadlines.`}</p>
          ) : (
            <>
              <div
                aria-hidden="true"
                className="grid grid-cols-[minmax(4rem,auto)_minmax(0,1fr)] items-center gap-x-3 gap-y-2"
              >
                <span />
                <div className="flex justify-between gap-2 text-muted-foreground tabular-nums">
                  {[now, now + (end - now) / 2, end].map((at) => (
                    <span key={at}>{capacityDate(at, locale, true)}</span>
                  ))}
                </div>
                {rows
                  .filter(({ events }) => events.length > 0)
                  .map(({ id, label, capacity, events }) => (
                    <div key={id} className="contents">
                      <span className="max-w-24 truncate font-medium">{label}</span>
                      <div className="relative mx-1 h-3.5 rounded-sm bg-muted">
                        <span
                          className="absolute inset-y-0 rounded-sm bg-info/50"
                          style={{
                            left: `${capacity.status === "exhausted" ? position(events[0]!.at) : 0}%`,
                            right: `${100 - position(events.at(-1)!.at)}%`,
                          }}
                        />
                        {capacity.plan?.steps
                          .filter((step) => step.hours > 0 && step.hours < 24)
                          .map((step) => (
                            <span
                              key={step.key}
                              className="absolute inset-y-0 rounded-sm bg-warning/65"
                              style={{
                                left: `${position(step.start)}%`,
                                width: `${position(step.redeemAt) - position(step.start)}%`,
                              }}
                            />
                          ))}
                        {events.map((event) => (
                          <span
                            key={event.key}
                            className={cn(
                              "absolute -translate-x-1/2",
                              event.kind === "target"
                                ? "top-1/2 size-2 -translate-y-1/2 rotate-45 border border-background bg-success"
                                : "-inset-y-0.5 border-s-2",
                              event.kind === "expiry" && "border-dashed border-warning-foreground",
                              event.kind === "refill" && "border-foreground",
                              event.kind === "global" && "border-double border-info-foreground",
                            )}
                            style={{ left: `${position(event.at)}%` }}
                          />
                        ))}
                      </div>
                    </div>
                  ))}
              </div>
              <div
                aria-hidden="true"
                className="flex flex-wrap gap-x-3 gap-y-1 text-muted-foreground"
              >
                <span>{gt`│ Natural refill`}</span>
                {accounts.some(({ capacity }) => capacity.globalReset !== null) ? (
                  <span>{gt`║ Announced reset`}</span>
                ) : null}
                {accounts.some(({ capacity }) => capacity.plan) ? (
                  <>
                    <span>{gt`┆ Hard expiry`}</span>
                    <span>{gt`◆ Early target`}</span>
                    <span className="flex items-center gap-1">
                      <span className="size-2.5 rounded-sm bg-warning/65" />
                      {gt`Under 24 hours`}
                    </span>
                  </>
                ) : null}
              </div>
              <ol className="divide-y divide-border/50">
                {actions.map(({ key, label, event, at, credit }) => (
                  <li
                    key={key}
                    className="grid gap-x-3 py-1.5 @sm/capacity:grid-cols-[9.5rem_minmax(0,1fr)]"
                  >
                    <time
                      dateTime={new Date(event ? at : (credit?.endsAt ?? at)).toISOString()}
                      className="text-muted-foreground tabular-nums"
                    >
                      {event ? capacityDate(at, locale) : grantDate.format(credit?.endsAt ?? at)}
                    </time>
                    <span>
                      <span className="font-medium">{label}</span>
                      {" · "}
                      {event
                        ? detail(event)
                        : gt`Use this API credit for eligible paid work before it ends`}
                      {event?.windowHours && event.windowHours < 24 ? (
                        <span className="ms-1.5 font-medium text-warning-foreground">
                          {gt`${{ hours: Number(event.windowHours.toFixed(1)) }} hours to use quota`}
                        </span>
                      ) : null}
                    </span>
                  </li>
                ))}
              </ol>
              <p className="text-muted-foreground">{gt`Eastern time. Use Refresh in Limits after a refill or manual redemption; later dates can move.`}</p>
            </>
          )}
          {accounts.some(
            ({ bankedCount, capacity }) => bankedCount > (capacity.plan?.steps.length ?? 0),
          ) ? (
            <p className="text-muted-foreground">{gt`Some banked resets have no verified plan. Refresh or check the account’s reset details.`}</p>
          ) : null}
        </div>
      ) : null}
    </details>
  );
}
