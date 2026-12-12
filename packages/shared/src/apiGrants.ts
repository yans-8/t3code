import type { ApiGrantAccount, ApiGrantSnapshot, ApiGrantSnapshots } from "@t3tools/contracts";

/** The two ChatGPT Pro API grants Usage shows, in display order. */
export const API_GRANT_ACCOUNTS = [
  ["yan", "Yan"],
  ["sonam", "Sonam"],
] as const satisfies ReadonlyArray<readonly [ApiGrantAccount, string]>;

export const API_GRANT_PROVIDER_IDS = {
  yan: "opencode_opencode_yan",
  sonam: "opencode_sonam",
} as const satisfies Record<ApiGrantAccount, string>;

const REFRESH_AFTER = 30 * 60_000;

/** A page entry reads only accounts whose last successful reading (or recent attempt) is stale. */
export function dueApiGrantAccounts(
  snapshots: ApiGrantSnapshots | null | undefined,
  now: number,
  attemptedAt: Partial<Record<ApiGrantAccount, number>> = {},
): ApiGrantAccount[] {
  return API_GRANT_ACCOUNTS.flatMap(([account]) => {
    const checked = Date.parse(snapshots?.[account]?.checkedAt ?? "");
    const last = Math.max(Number.isFinite(checked) ? checked : 0, attemptedAt[account] ?? 0);
    return last === 0 || now - last >= REFRESH_AFTER ? [account] : [];
  });
}

const DAY = 24 * 60 * 60_000;
const STALE_AFTER = DAY;

/**
 * Credit that will lapse if spending carries on as it has. Uses the rate since an earlier reading,
 * else the average since the grant began; says nothing until there is half a day or two days of it.
 */
export function apiGrantProjection(snapshot: ApiGrantSnapshot | undefined, now: number) {
  if (!snapshot) return null;
  const { remainingUsd, totalUsd, earlier } = snapshot;
  const checkedAt = Date.parse(snapshot.checkedAt);
  const endsAt = Date.parse(snapshot.expiresOn ?? "");
  const startsAt = Date.parse(snapshot.startsOn ?? "");
  if (totalUsd === undefined || !(endsAt > now) || !(checkedAt < endsAt) || remainingUsd <= 0)
    return null;
  const sinceEarlier = (checkedAt - Date.parse(earlier?.checkedAt ?? "")) / DAY;
  const sinceStart = (checkedAt - startsAt) / DAY;
  const perDayUsd =
    earlier && sinceEarlier >= 0.5
      ? Math.max(0, earlier.remainingUsd - remainingUsd) / sinceEarlier
      : sinceStart >= 2
        ? Math.max(0, totalUsd - remainingUsd) / sinceStart
        : null;
  if (perDayUsd === null) return null;
  const unusedUsd = remainingUsd - perDayUsd * ((endsAt - checkedAt) / DAY);
  if (unusedUsd < Math.max(5, totalUsd * 0.05)) return null;
  return { unusedUsd, perDayUsd, neededPerDayUsd: remainingUsd / ((endsAt - now) / DAY) };
}

/** Keeps the older reading until the last one is a day old, so quick refreshes don't erase the rate. */
export function earlierApiGrantReading(
  previous: ApiGrantSnapshot | undefined,
  next: ApiGrantSnapshot,
): ApiGrantSnapshot["earlier"] {
  if (
    !previous ||
    previous.startsOn !== next.startsOn ||
    previous.expiresOn !== next.expiresOn ||
    next.remainingUsd > previous.remainingUsd
  )
    return undefined;
  return previous.earlier && Date.parse(next.checkedAt) - Date.parse(previous.checkedAt) < DAY
    ? previous.earlier
    : { remainingUsd: previous.remainingUsd, checkedAt: previous.checkedAt };
}

/** The saved snapshot after a new balance reading, carrying the earlier reading for the rate. */
export function recordApiGrantReading(
  snapshots: ApiGrantSnapshots | null,
  account: ApiGrantAccount,
  reading: Omit<ApiGrantSnapshot, "earlier">,
): ApiGrantSnapshots {
  const current = snapshots ?? {};
  // Paired and desktop clients can receive the same single-flight result; never
  // replace the earlier sample (or a more recent reading) with a duplicate.
  const previous = current[account];
  if (previous && Date.parse(previous.checkedAt) >= Date.parse(reading.checkedAt)) return current;
  const earlier = earlierApiGrantReading(current[account], reading);
  return { ...current, [account]: earlier ? { ...reading, earlier } : reading };
}

/** What each grant row shows. Dates are milliseconds; null where the snapshot cannot vouch for it. */
export function apiGrantRows(snapshots: ApiGrantSnapshots | null | undefined, now: number) {
  return API_GRANT_ACCOUNTS.map(([id, label]) => {
    const snapshot = snapshots?.[id];
    const checkedAt = Date.parse(snapshot?.checkedAt ?? "");
    const endsAt = Date.parse(snapshot?.expiresOn ?? "");
    const startsAt = Date.parse(snapshot?.startsOn ?? "");
    const recorded = snapshot !== undefined && Number.isFinite(checkedAt);
    const total = snapshot?.totalUsd;
    const measured =
      recorded &&
      total !== undefined &&
      total > 0 &&
      snapshot.remainingUsd <= total &&
      checkedAt >= startsAt &&
      checkedAt < endsAt;
    return {
      id,
      label,
      remainingUsd: recorded ? snapshot.remainingUsd : null,
      totalUsd: measured ? total : null,
      startsAt: measured ? startsAt : null,
      endsAt: Number.isFinite(endsAt) ? endsAt : null,
      checkedAt: recorded ? checkedAt : null,
      stale: recorded && now - checkedAt > STALE_AFTER,
      projection: apiGrantProjection(snapshot, now),
    };
  });
}

export type ApiGrantRow = ReturnType<typeof apiGrantRows>[number];

/** Percent left, the even-pace mark and the track's share of the largest grant, for one bar. */
export function apiGrantBar(row: ApiGrantRow, largestUsd: number, now: number) {
  const { remainingUsd, totalUsd, startsAt, endsAt } = row;
  return {
    remaining:
      remainingUsd !== null && totalUsd !== null
        ? Math.round((remainingUsd / totalUsd) * 100)
        : null,
    timeLeft:
      startsAt !== null && endsAt !== null && endsAt > startsAt
        ? Math.round(Math.max(0, Math.min(1, (endsAt - now) / (endsAt - startsAt))) * 100)
        : null,
    // Tracks share one dollar scale, so a $65 grant draws a third the length of a $200 one.
    trackShare: totalUsd !== null && largestUsd > 0 ? totalUsd / largestUsd : null,
    daysLeft: endsAt === null ? null : Math.ceil((endsAt - now) / DAY),
  };
}
