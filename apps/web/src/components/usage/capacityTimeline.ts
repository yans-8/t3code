import type { ServerProviderUsageLimits } from "@t3tools/contracts";
import { remainingPercent } from "@t3tools/shared/usageLimits";

const HOUR = 3_600_000;
const WEEK = 168 * HOUR;
const MINUTE = 60_000;

/** Preserve natural refills, then balance the usable work windows while retaining the maximum
 * projected number of natural refills through the last credit. Dates after redemption are estimates. */
export function usageCapacityPlan(limits: ServerProviderUsageLimits, now: number) {
  const window = limits.windows.find((w) => w.kind === "weekly" && !w.modelIds && !w.providerIds);
  const refill = Date.parse(window?.resetsAt ?? "");
  const credits = limits.resetCredits;
  if (
    !window ||
    !Number.isFinite(refill) ||
    refill <= now ||
    limits.unavailable ||
    !credits?.availableCount
  )
    return null;
  const expiries = (credits.expiresAt ?? (credits.nextExpiresAt ? [credits.nextExpiresAt] : []))
    .map(Date.parse)
    .filter((at) => at > now)
    .sort((a, b) => a - b);
  if (!expiries.length) return null;
  const global = Date.parse(limits.announcedWeeklyResetAt ?? "");
  const remaining = remainingPercent(window);
  const simulate = (workTime: number) => {
    let nextRefill = refill;
    let pendingGlobal = global > now ? global : Infinity;
    let start = now;
    let allowance = remaining;
    let total = allowance;
    const steps = [];
    for (const [index, expiry] of expiries.entries()) {
      const naturalRefills: number[] = [];
      while (Math.min(nextRefill, pendingGlobal) < expiry) {
        const at = Math.min(nextRefill, pendingGlobal);
        if (at === pendingGlobal) pendingGlobal = Infinity;
        naturalRefills.push(at);
        start = at;
        allowance = 100;
        total += 100;
        nextRefill = at + WEEK;
      }
      // The last credit can wait until expiry. Earlier credits must leave enough room for
      // downstream natural refills and consumption; scale the first interval by remaining quota.
      const earliest = start + (workTime * allowance) / 100;
      if (earliest > expiry) return null;
      const redeemAt = index === expiries.length - 1 ? expiry : earliest;
      steps.push({
        key: `${expiry}:${index}`,
        expiry,
        redeemAt,
        start,
        naturalRefills,
        allowance,
        hours: (redeemAt - start) / HOUR,
      });
      start = redeemAt;
      allowance = 100;
      total += 100;
      nextRefill = redeemAt + WEEK;
    }
    return { steps, total };
  };
  // Find the theoretical refill count, then maximize the minimum time available to use a full
  // allowance without giving up any of that capacity. One-minute resolution avoids fake precision.
  const ceiling = simulate(0);
  if (!ceiling) return null;
  let best = ceiling;
  let low = 0;
  let high = Math.ceil(WEEK / MINUTE);
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const candidate = simulate(middle * MINUTE);
    if (candidate && candidate.total >= ceiling.total) {
      best = candidate;
      low = middle + 1;
    } else {
      high = middle - 1;
    }
  }
  const first = best.steps[0]!;
  const deadline = Math.min(refill, global > now ? global : Infinity, first.redeemAt);
  return {
    remaining,
    refill,
    deadline,
    steps: best.steps,
    total: best.total,
    active: first.redeemAt === deadline,
    expiresAt: first.expiry,
  };
}
