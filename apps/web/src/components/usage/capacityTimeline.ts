import type { ServerProviderUsageLimits } from "@t3tools/contracts";
import { remainingPercent } from "@t3tools/shared/usageLimits";

const HOUR = 3_600_000;
const WEEK = 168 * HOUR;

/** Assume useful work can fill every available interval; future dates are projections. */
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
  let nextRefill = refill;
  let pendingGlobal = global > now ? global : Infinity;
  let start = now;
  let allowance = remainingPercent(window);
  let total = allowance;
  const steps = expiries.map((expiry, index) => {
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
    const step = {
      key: `${expiry}:${index}`,
      expiry,
      start,
      naturalRefills,
      allowance,
      hours: (expiry - start) / HOUR,
      replacesRefill: nextRefill,
    };
    // Each redemption starts a new weekly period; never count the displaced refill again.
    start = expiry;
    allowance = 100;
    total += 100;
    nextRefill = expiry + WEEK;
    return step;
  });
  const first = steps[0]!;
  const deadline = Math.min(refill, global > now ? global : Infinity, first.expiry);
  return {
    remaining: remainingPercent(window),
    refill,
    deadline,
    steps,
    total,
    active: first.expiry === deadline,
  };
}
