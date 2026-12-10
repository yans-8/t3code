import { useGT, useLocale } from "gt-react";
import { AlertTriangleIcon, ChevronRightIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { formatDuration } from "@t3tools/shared/usageLimitsCopy";
import { usageTrackWidth } from "@t3tools/shared/usageLimits";

import { cn } from "~/lib/utils";
import { Alert, AlertDescription } from "../ui/alert";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { capacityDate } from "./capacityCopy";
import type { CapacityAlert } from "./usageCapacityAlerts";
import { usePaceMark } from "./UsageLimits";
import { readPlanDetailsOpen, savePlanDetailsOpen } from "./usagePagePreferences";

export interface CapacityRow {
  readonly key: string;
  readonly label: string;
  /** "64% left", "$43 left", or an unverified note. */
  readonly value: string;
  readonly percent: number | null;
  /** Share of the window left, where even spending would be. */
  readonly timeLeft: number | null;
  readonly when: string | null;
  /** When the weekly allowance refills, for the countdown. */
  readonly refillAt: number | null;
  /** Weekly plan size in Codex Pro 100 weeks; 0 when unknown (track stays full width). */
  readonly planCapacity: number;
  readonly next: boolean;
  readonly color: string;
}

/** One short line per critical capacity event, with the action to take. */
export function UsageCapacityAlerts({ alerts }: { readonly alerts: readonly CapacityAlert[] }) {
  const gt = useGT();
  const locale = useLocale();
  if (alerts.length === 0) return null;
  const dollars = new Intl.NumberFormat(locale, {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  });
  // Grant end dates are calendar days.
  const day = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" });
  const text = (alert: CapacityAlert) => {
    const time = capacityDate(alert.at, locale);
    switch (alert.kind) {
      case "underuse":
        return gt`${{ account: alert.label }}: about ${{ percent: alert.unused }}% will go unused at the ${{ time }} refill. Use it first.`;
      case "bankedReset":
        return gt`${{ account: alert.label }} banked reset: redeem before ${{ time }}.`;
      case "globalReset":
        return gt`Global reset ${{ time }} for ${{ accounts: alert.labels.join(", ") }}. Use remaining quota before then.`;
      case "apiCredit":
        return gt`${{ account: alert.label }} API credit ends ${{ date: day.format(alert.at) }} with about ${{ amount: dollars.format(alert.unusedUsd) }} unused. Use it for paid work.`;
    }
  };
  return (
    <Alert variant="warning" aria-label={gt`Capacity alerts`} role="group">
      <AlertTriangleIcon aria-hidden="true" />
      <AlertDescription>
        <ul className="space-y-0.5">
          {alerts.map((alert) => (
            <li key={alert.key}>{text(alert)}</li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}

const COUNTDOWN_WINDOW = 24 * 3_600_000;

/** Wall-clock time, ticking each minute only while a refill is inside the countdown window. */
function useCountdownNow(at: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  const ticking = at !== null && at - now <= COUNTDOWN_WINDOW && at > now;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a minute timer keeps the visible refill countdown in step with the clock, only inside the last 24 hours
  useEffect(() => {
    if (!ticking) return;
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, [ticking]);
  return now;
}

/** Rendered when the tooltip opens, so the time left is read at hover. */
function TimeLeft({ at }: { readonly at: number }) {
  const gt = useGT();
  const [openedAt] = useState(() => Date.now());
  return <>{gt`In ${{ duration: formatDuration(at - openedAt) }}`}</>;
}

/** Refill date, with the time left on hover; inside 24 hours the countdown replaces the date. */
function RefillTime({ row }: { readonly row: CapacityRow }) {
  const gt = useGT();
  const now = useCountdownNow(row.refillAt);
  if (row.refillAt === null) return <>{row.when ?? ""}</>;
  const close = row.refillAt - now <= COUNTDOWN_WINDOW;
  return (
    <SharedTooltipTrigger
      render={<span />}
      label={close ? row.when : <TimeLeft at={row.refillAt} />}
    >
      {close ? gt`Refills in ${{ duration: formatDuration(row.refillAt - now) }}` : row.when}
    </SharedTooltipTrigger>
  );
}

function CapacityBar({
  row,
  maxCapacity,
}: {
  readonly row: CapacityRow;
  readonly maxCapacity: number;
}) {
  const [barRef, paceMark] = usePaceMark(row.timeLeft);
  if (row.percent === null) {
    return (
      <span aria-hidden className="block h-1.5 rounded-full border border-dashed border-border" />
    );
  }
  return (
    <div
      ref={barRef}
      aria-hidden
      className="relative h-4 min-w-0"
      style={{ width: usageTrackWidth(row.planCapacity, maxCapacity) }}
    >
      <div className="absolute inset-0" style={paceMark?.gap}>
        <div className="absolute inset-x-0 inset-y-1 rounded-full bg-muted" />
        {row.percent > 0 ? (
          <div
            className="absolute inset-y-1 left-0 rounded-full"
            style={{ width: `${row.percent}%`, backgroundColor: row.color }}
          />
        ) : null}
      </div>
      {paceMark ? (
        <span
          aria-hidden
          className="absolute inset-y-0.5 w-0.5 -translate-x-1/2 rounded-full bg-foreground"
          style={paceMark.tick}
        />
      ) : null}
    </div>
  );
}

/** Capacity at a glance: one row per account with what is left and when it refills. */
export function UsageCapacitySummary({
  rows,
  environmentLabel,
}: {
  readonly rows: readonly CapacityRow[];
  readonly environmentLabel?: string | undefined;
}) {
  const gt = useGT();
  if (rows.length === 0) return null;
  const maxCapacity = Math.max(0, ...rows.map((row) => row.planCapacity));
  return (
    <section aria-label={gt`Capacity`} className="@container/capacity min-w-0 text-xs">
      <div className="flex items-baseline justify-between gap-3 pb-1">
        <h2 className="text-sm font-semibold">{gt`Capacity`}</h2>
        {environmentLabel ? (
          <span className="text-muted-foreground">{environmentLabel}</span>
        ) : null}
      </div>
      <ul className="divide-y divide-border/60 border-y border-border/60">
        {rows.map((row) => (
          <li
            key={row.key}
            aria-label={[row.label, row.value, row.when].filter(Boolean).join(", ")}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 py-1.5 @md/capacity:grid-cols-[11rem_5.5rem_minmax(4rem,1fr)_9rem]"
          >
            <span className="flex min-w-0 items-center gap-1.5">
              <span className="truncate font-medium">{row.label}</span>
              {row.next ? (
                <span className="shrink-0 rounded bg-success/15 px-1.5 py-px text-2xs font-medium text-success-foreground">
                  {gt`Use next`}
                </span>
              ) : null}
            </span>
            <span className="text-end font-medium tabular-nums @md/capacity:text-start">
              {row.value}
            </span>
            <div className="col-span-2 @md/capacity:col-span-1">
              <CapacityBar row={row} maxCapacity={maxCapacity} />
            </div>
            <span
              className={cn(
                "col-span-2 text-muted-foreground tabular-nums @md/capacity:col-span-1 @md/capacity:text-end",
                row.when === null && "hidden @md/capacity:block",
              )}
            >
              <RefillTime row={row} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Everything behind the numbers, closed until opened; the choice is remembered per browser. */
export function UsagePlanDetails({ children }: { readonly children: ReactNode }) {
  const gt = useGT();
  const [open, setOpen] = useState(readPlanDetailsOpen);
  return (
    <details
      open={open}
      onToggle={(event) => {
        const next = event.currentTarget.open;
        if (next === open) return;
        setOpen(next);
        savePlanDetailsOpen(next);
      }}
      className="group/plan text-xs"
    >
      <summary className="flex min-h-8 w-fit cursor-pointer list-none items-center gap-1 rounded-sm text-sm text-muted-foreground outline-none select-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
        <ChevronRightIcon
          aria-hidden="true"
          className="size-4 transition-transform group-open/plan:rotate-90"
        />
        {gt`Plan details`}
      </summary>
      {open ? <div className="flex flex-col gap-4 pt-2">{children}</div> : null}
    </details>
  );
}
