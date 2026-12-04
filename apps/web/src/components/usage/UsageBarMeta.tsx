import type { TimestampFormat } from "@t3tools/contracts/settings";

import { formatShortTimestamp } from "../../timestampFormat";

/** Label column shared by every limit row, so all bars start at the same point. */
export const LIMIT_ROW =
  "grid items-center gap-x-4 gap-y-1 border-t border-border/60 py-1.5 sm:grid-cols-[12rem_minmax(0,1fr)]";

/**
 * A bar with its timing beside it, never on top of it. The side column has a fixed width so bars on
 * every row end at the same point; narrow containers move it under the bar.
 */
export const BAR_ROW =
  "grid min-w-0 grid-cols-1 items-center gap-x-3 gap-y-0.5 @lg/pool:grid-cols-[minmax(0,1fr)_16rem]";

const DAY = 24 * 60 * 60_000;

/** "1:46 AM" today, "Thu 1:46 AM" within the week, "Dec 20" beyond. */
export function limitWhen(iso: string, now: number, timestampFormat: TimestampFormat): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const ahead = date.getTime() - now;
  // A weekday name is only unambiguous less than a week away.
  if (ahead >= 7 * DAY || ahead <= -6 * DAY) return limitDay(date.getTime());
  const time = formatShortTimestamp(iso, timestampFormat);
  return date.toDateString() === new Date(now).toDateString()
    ? time
    : `${date.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
}

export const limitDay = (at: number) =>
  new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export function BarMeta({
  when,
  countdown,
  children,
}: {
  readonly when: string | null;
  readonly countdown?: string | null;
  readonly children?: React.ReactNode;
}) {
  return (
    <span className="grid min-w-0 grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-x-2 text-2xs leading-tight tabular-nums">
      <span className="min-w-0">
        {when ? <span className="block text-foreground">{when}</span> : null}
        {countdown ? <span className="block text-muted-foreground">{countdown}</span> : null}
      </span>
      <span className="flex min-w-0 flex-col items-start gap-0.5">{children}</span>
    </span>
  );
}
