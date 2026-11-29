import type { ServerProviderUsageWindow } from "@t3tools/contracts";
import { paceRemainingPercent, type LimitAccount } from "@t3tools/shared/usageLimits";

const MINUTE_MS = 60_000;
const SURPLUS_DELTA_THRESHOLD = 15;
const FAST_DELTA_THRESHOLD = -15;
const LOW_REMAINING_THRESHOLD = 15;

export interface CockpitVerdictItem {
  readonly key: string;
  readonly label: string;
  readonly remaining: number;
  readonly pacePercent: number | null;
  readonly paceDelta: number | null;
  readonly resetCompact: string | null;
  readonly resetsAtMs: number | null;
}

export interface CapacityVerdict {
  readonly sparePools: ReadonlyArray<CockpitVerdictItem>;
  readonly watch: ReadonlyArray<CockpitVerdictItem>;
}

function inferredWindowDurationMins(
  window: Pick<ServerProviderUsageWindow, "kind" | "label">,
): number | null {
  if (window.kind === "weekly") return 7 * 24 * 60;
  if (window.kind === "monthly") return 30 * 24 * 60;
  const label = window.label.toLowerCase();
  if (label.includes("weekly") || label.includes("week") || label.includes("7d")) {
    return 7 * 24 * 60;
  }
  if (
    label.includes("5-hour") ||
    label.includes("5 hour") ||
    label.includes("5h") ||
    label.includes("session")
  ) {
    return 5 * 60;
  }
  if (label.includes("daily") || label.includes("24h") || label.includes("day")) {
    return 24 * 60;
  }
  return null;
}

export function isShortRollingWindow(
  window: Pick<ServerProviderUsageWindow, "kind" | "label" | "windowDurationMins">,
): boolean {
  if (window.kind === "session") return true;
  if (window.windowDurationMins !== undefined && window.windowDurationMins <= 360) return true;
  const label = window.label.toLowerCase();
  return (
    label.includes("5-hour") ||
    label.includes("5 hour") ||
    label.includes("5h") ||
    label.includes("session")
  );
}

export function windowPacePercent(window: ServerProviderUsageWindow, now: number): number | null {
  const direct = paceRemainingPercent(window, now);
  if (direct !== null) return direct;
  if (!window.resetsAt) return null;
  const resetsAt = Date.parse(window.resetsAt);
  if (!Number.isFinite(resetsAt)) return null;
  const durationMins = inferredWindowDurationMins(window);
  if (durationMins === null || durationMins <= 0) return null;
  const lengthMs = durationMins * MINUTE_MS;
  const elapsed = Math.max(0, Math.min(1, (lengthMs - (resetsAt - now)) / lengthMs));
  return Math.round((1 - elapsed) * 100);
}

export function windowPaceDelta(remaining: number, pacePercent: number | null): number | null {
  return pacePercent === null ? null : remaining - pacePercent;
}

export function windowResetMillis(
  window: Pick<ServerProviderUsageWindow, "resetsAt">,
): number | null {
  if (!window.resetsAt) return null;
  const parsed = Date.parse(window.resetsAt);
  return Number.isFinite(parsed) ? parsed : null;
}

export function toggleHiddenLimitKey(
  hiddenKeys: readonly string[] | undefined,
  key: string,
): readonly string[] {
  const current = hiddenKeys ?? [];
  if (current.includes(key)) {
    return current.filter((candidate) => candidate !== key);
  }
  return [...current, key];
}

export function codexAccountInitials(
  accounts: ReadonlyArray<Pick<LimitAccount, "key" | "displayName" | "email">>,
): ReadonlyMap<string, string> {
  const firstLetterCounts = new Map<string, number>();
  const lettersByAccount = accounts.map((account) => {
    const name = account.displayName?.trim() || account.email?.split("@")[0]?.trim() || "C";
    const [first = "C", second = ""] = Array.from(name.normalize("NFC").toUpperCase());
    firstLetterCounts.set(first, (firstLetterCounts.get(first) ?? 0) + 1);
    return { key: account.key, first, second };
  });
  return new Map(
    lettersByAccount.map(({ key, first, second }) => [
      key,
      firstLetterCounts.get(first) === 1 ? first : first + second,
    ]),
  );
}

export function buildCapacityVerdict(items: ReadonlyArray<CockpitVerdictItem>): CapacityVerdict {
  const surplus: CockpitVerdictItem[] = [];
  const untouched: CockpitVerdictItem[] = [];
  const watch: CockpitVerdictItem[] = [];

  for (const item of items) {
    if (item.remaining <= LOW_REMAINING_THRESHOLD) {
      watch.push(item);
      continue;
    }
    if (item.paceDelta !== null && item.paceDelta <= FAST_DELTA_THRESHOLD) {
      watch.push(item);
      continue;
    }
    if (item.paceDelta !== null && item.paceDelta >= SURPLUS_DELTA_THRESHOLD) {
      surplus.push(item);
      continue;
    }
    if (item.remaining >= 99 && (item.pacePercent === null || (item.paceDelta ?? 0) >= 0)) {
      untouched.push(item);
    }
  }

  surplus.sort((left, right) => {
    const deltaDiff = (right.paceDelta ?? 0) - (left.paceDelta ?? 0);
    if (deltaDiff !== 0) return deltaDiff;
    return (
      (left.resetsAtMs ?? Number.MAX_SAFE_INTEGER) - (right.resetsAtMs ?? Number.MAX_SAFE_INTEGER)
    );
  });

  watch.sort((left, right) => {
    const leftLow = left.remaining <= LOW_REMAINING_THRESHOLD ? 0 : 1;
    const rightLow = right.remaining <= LOW_REMAINING_THRESHOLD ? 0 : 1;
    if (leftLow !== rightLow) return leftLow - rightLow;
    if (leftLow === 0) return left.remaining - right.remaining;
    return (left.paceDelta ?? 0) - (right.paceDelta ?? 0);
  });

  return {
    sparePools: [...surplus, ...untouched].slice(0, 3),
    watch: watch.slice(0, 3),
  };
}
