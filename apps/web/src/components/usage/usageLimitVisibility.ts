import type { EnvironmentId, ServerProvider, ServerProviderUsageWindow } from "@t3tools/contracts";
import {
  collectHttpQuotaSources,
  displayLimitWindows,
  paceRemainingPercent,
  remainingPercent,
  usagePaceWindow,
  type LimitAccount,
  type LimitPool,
  type LimitPoolWindow,
  type LimitPresentations,
} from "@t3tools/shared/usageLimits";

import { usageCapacityPlan } from "./capacityTimeline";

type Driver = ServerProvider["driver"];
type QuotaSource = ReturnType<typeof collectHttpQuotaSources>[number];

export const limitProviderKey = (driver: Driver) => `provider:${driver}`;
export const limitAccountKey = (account: LimitAccount) =>
  `account:${account.driver}:${account.key}`;
export const limitWindowKey = (driver: Driver, window: Pick<LimitPoolWindow, "kind" | "id">) =>
  `window:${driver}:${window.kind}:${window.id}`;
export const limitSourceKey = (sourceKey: string) => `source:${sourceKey}`;
export const quotaGroupKey = (source: QuotaSource, accountId: string) =>
  `${limitSourceKey(source.key)}:group:${accountId}`;
export const quotaWindowKey = (source: QuotaSource, accountId: string, windowId: string) =>
  `${quotaGroupKey(source, accountId)}:window:${windowId}`;

export function filterLimitPresentations(
  presentations: LimitPresentations,
  driverVisible: (driver: Driver) => boolean,
  sourceVisible: (environmentId: EnvironmentId, sourceId: string, kind: string) => boolean,
): LimitPresentations {
  return new Map(
    [...presentations].map(([id, presentation]) => {
      const config = presentation.serverConfig;
      return [
        id,
        config === null
          ? presentation
          : {
              ...presentation,
              serverConfig: {
                ...config,
                providers: config.providers.filter((provider) => driverVisible(provider.driver)),
                usageLimitSources: config.usageLimitSources?.flatMap((source) => {
                  if (!sourceVisible(id, source.id, source.kind)) return [];
                  const accounts = source.accounts.filter((account) =>
                    driverVisible(account.driver),
                  );
                  return accounts.length === 0 && source.accounts.length > 0
                    ? []
                    : [{ ...source, accounts }];
                }),
              },
            },
      ] as const;
    }),
  );
}

export interface LimitVisibilityItem {
  readonly key: string;
  readonly label: string;
  readonly children?: readonly LimitVisibilityItem[];
}

export function visiblePoolWindows(pool: LimitPool, hidden: ReadonlySet<string>) {
  return displayLimitWindows(pool).filter(
    (window) => !hidden.has(limitWindowKey(pool.driver, window)),
  );
}

export interface CapacityLimit {
  readonly key: string;
  readonly label: string;
  readonly window: ServerProviderUsageWindow;
}

// Quota-only sources omit a window duration. Use the same known periods as iOS.
export function windowPace(window: ServerProviderUsageWindow, now: number): number | null {
  const direct = paceRemainingPercent(window, now);
  if (direct !== null) return direct;
  const reset = window.resetsAt ? Date.parse(window.resetsAt) : NaN;
  if (!Number.isFinite(reset)) return null;
  const minutes =
    window.kind === "weekly"
      ? 10_080
      : window.kind === "monthly"
        ? 43_200
        : window.kind === "session"
          ? 300
          : null;
  return minutes === null
    ? null
    : Math.round(Math.max(0, Math.min(100, ((reset - now) / (minutes * 60_000)) * 100)));
}

export const SONAM_CODEX_ACCOUNT = "codex_codex_sonam";
function modelAccountCapacity(provider: ServerProvider, model: string, now: number) {
  const limits = provider.usageLimits;
  if (!limits || limits.unavailable) return null;
  const isSonam = provider.instanceId === SONAM_CODEX_ACCOUNT;
  // Every account paces on its weekly window (Yan, 2026-12-06). Session windows only
  // count when an older snapshot reports no weekly window.
  const weeklyOnly =
    limits.announcedWeeklyResetAt !== undefined ||
    limits.windows.some((window) => window.kind === "weekly");
  const windows = limits.windows.filter(
    (window) =>
      (!weeklyOnly || window.kind === "weekly") &&
      (!window.resetsAt || Date.parse(window.resetsAt) > now) &&
      (!window.modelIds || window.modelIds.includes(model)) &&
      (!window.providerIds || window.providerIds.includes(model.split("/")[0] ?? "")),
  );
  if (windows.length === 0) return null;
  const measured = windows.flatMap((window) => {
    const remaining = remainingPercent(window);
    const pacingWindow = usagePaceWindow(provider.driver, limits, window, now);
    const beforeAnnouncement =
      Boolean(limits.announcedWeeklyResetAt) &&
      pacingWindow.resetsAt === limits.announcedWeeklyResetAt &&
      Date.parse(pacingWindow.resetsAt ?? "") > now;
    const plan =
      provider.driver === "codex" && !window.modelIds && !window.providerIds
        ? usageCapacityPlan(limits, now)
        : null;
    const resetsAt = plan && !isSonam ? plan.deadline : Date.parse(pacingWindow.resetsAt ?? "");
    if (!isSonam && remaining <= 15 && !beforeAnnouncement && !plan) {
      return [{ spare: -Infinity, spendable: -Infinity, resetsAt }];
    }
    const pace = windowPace(pacingWindow, now);
    if (pace === null) {
      // An untouched window without a clock has no measurable pace.
      return remaining === 100 ? [] : [{ spare: -Infinity, spendable: -Infinity, resetsAt }];
    }
    const spare = remaining - pace;
    const buffer = isSonam ? Math.ceil(Math.max(pace * 0.3, 5)) : 0;
    return [
      {
        spare,
        spendable: plan && !isSonam ? (remaining > 0 ? remaining : -Infinity) : spare - buffer,
        resetsAt,
      },
    ];
  });
  const binding = measured.reduce<(typeof measured)[number] | undefined>(
    (tightest, item) => (tightest && tightest.spendable <= item.spendable ? tightest : item),
    undefined,
  );
  return {
    spare: measured.length ? Math.min(...measured.map(({ spare }) => spare)) : 0,
    spendable: binding?.spendable ?? 0,
    // Hours until the weekly window refills; spare left then is lost. A session-only reading
    // is not expiring weekly capacity, so it gets no deadline.
    hoursLeft:
      weeklyOnly && binding && Number.isFinite(binding.resetsAt)
        ? (binding.resetsAt - now) / 3_600_000
        : null,
  };
}

// Spare under this many hours counts as this many, so a sliver about to refill does not
// outrank real capacity.
const MIN_HOURS_LEFT = 3;
// Points that must be spent per hour to use the spare before it refills. Without a refill
// time the spare is spread over a full week.
function pointsPerHour(points: number | null, hoursLeft: number | null | undefined) {
  return points === null ? null : points / Math.max(hoursLeft ?? 168, MIN_HOURS_LEFT);
}

// Weekly capacity relative to Sonam's Codex Pro 100 = 100, from published quota studies
// (FinOps LLM, Sep-Oct 2026 logs; Electricity Bench W40 2026): Codex Pro 200 holds about 2x
// Pro 100 under the Oct 30 limits, and Claude Max 5x about 1.15-1.27x Pro 100 on flagship models.
const ACCOUNT_CAPACITY: Readonly<Record<string, number>> = {
  codex: 200,
  [SONAM_CODEX_ACCOUNT]: 100,
};
const accountCapacity = (provider: ServerProvider) =>
  ACCOUNT_CAPACITY[provider.instanceId] ?? (provider.driver === "claudeAgent" ? 120 : 100);

// Quota per task relative to each provider's flagship (Sol, Opus) at medium effort,
// from Electricity Bench W40 2026 tasks-per-week measurements.
const MODEL_COST: ReadonlyArray<readonly [string, number]> = [
  ["astra", 3.7],
  ["fable", 4],
  ["terra", 1.3],
  ["luna", 0.2],
  ["sonnet", 0.5],
  ["haiku", 0.5],
];
export const modelQuotaCost = (model: string) =>
  MODEL_COST.find(([family]) => model.toLowerCase().includes(family))?.[1] ?? 1;

// Spare quota in comparable units: percent spare x account size / quota per task.
function capacityPoints(provider: ServerProvider, model: string, spendable: number | null) {
  return spendable === null
    ? null
    : (spendable * accountCapacity(provider)) / modelQuotaCost(model);
}

export function modelAccountRecommendationCapacity(
  provider: ServerProvider,
  model: string,
  now: number,
) {
  const announcement = Date.parse(provider.usageLimits?.announcedWeeklyResetAt ?? "");
  const checkedAt = Date.parse(provider.usageLimits?.checkedAt ?? "");
  if (provider.driver === "codex" && announcement <= now && !(checkedAt >= announcement)) {
    return null;
  }
  const capacity = modelAccountCapacity(provider, model, now);
  const fresh = Number.isFinite(checkedAt) && now - checkedAt <= 30 * 60_000;
  const resetPriority =
    provider.driver === "codex" &&
    fresh &&
    ((provider.usageLimits && usageCapacityPlan(provider.usageLimits, now)?.active) === true ||
      (announcement > now &&
        announcement - now <= 7 * 24 * 60 * 60_000 &&
        (capacity?.spendable ?? 0) > 0 &&
        provider.usageLimits?.windows.some(
          (window) =>
            window.kind === "weekly" &&
            !window.modelIds &&
            !window.providerIds &&
            (!window.resetsAt || announcement <= Date.parse(window.resetsAt)),
        ) === true)) &&
    (capacity?.spendable ?? 0) > 0;
  if (provider.instanceId !== SONAM_CODEX_ACCOUNT) {
    const { spare, spendable, hoursLeft } = capacity ?? {
      spare: null,
      spendable: null,
      hoursLeft: null,
    };
    const points = capacityPoints(provider, model, spendable);
    return {
      spare,
      spendable,
      points,
      hoursLeft,
      pointsPerHour: pointsPerHour(points, hoursLeft),
      resetPriority,
    };
  }

  if (!fresh || !capacity || capacity.spendable <= 0) return null;
  const points = capacityPoints(provider, model, capacity.spendable);
  return {
    ...capacity,
    points,
    pointsPerHour: pointsPerHour(points, capacity.hoursLeft),
    resetPriority,
  };
}

// Untouched windows are fallback capacity. Measurable spare budget ranks above them.
export function capacityVerdict(items: readonly CapacityLimit[], now: number) {
  const measured = items.map((item) => {
    const remaining = remainingPercent(item.window);
    const pace = windowPace(item.window, now);
    return { ...item, remaining, spare: pace === null ? null : remaining - pace };
  });
  const watch = measured
    .filter(({ remaining, spare }) => remaining <= 15 || (spare !== null && spare <= -15))
    .toSorted((a, b) => {
      if (a.remaining <= 15 || b.remaining <= 15) return a.remaining - b.remaining;
      return (a.spare ?? 0) - (b.spare ?? 0);
    })
    .slice(0, 3);
  const spare = measured
    .filter(({ remaining, spare }) => remaining === 100 || (remaining > 15 && (spare ?? 0) >= 15))
    .toSorted((a, b) => (b.spare ?? 0) - (a.spare ?? 0))
    .slice(0, 3);
  return { spare, watch };
}

export function codexAccountInitials(accounts: readonly LimitAccount[]) {
  const initials = accounts.map((account) => {
    const name = account.displayName?.trim() || account.email?.split("@")[0]?.trim() || "C";
    return [account.key, Array.from(name.normalize("NFC").toUpperCase())] as const;
  });
  const counts = new Map<string, number>();
  for (const [, [first = "C"]] of initials) counts.set(first, (counts.get(first) ?? 0) + 1);
  return new Map(
    initials.map(([key, [first = "C", second = ""]]) => [
      key,
      counts.get(first) === 1 ? first : first + second,
    ]),
  );
}
