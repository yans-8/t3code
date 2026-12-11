import {
  type EnvironmentId,
  type ModelSelection,
  type ServerSettings,
  type ProjectId,
  resolveProjectProviderInstanceEnabled,
  type UsageLimitsReport,
  type ProviderInstanceId,
  type ProviderConsumeResetCreditInput,
  type ServerProviderSlashCommand,
  isProviderAvailable,
  PROVIDER_DISPLAY_NAMES,
  type ServerProvider,
  type ServerProviderUsageLimits,
  type ServerProviderUsageWindow,
  type UsageLimitSourceAccount,
  type UsageLimitSourceSnapshot,
  type UsageLimitSourceSnapshots,
} from "@t3tools/contracts";

import * as DateTime from "effect/DateTime";

import { isLocalLoopbackHost, isWildcardHost } from "./hostClassification.ts";

const MINUTE = 60_000;
const WEEK_MINUTES = 7 * 24 * 60;

export function exhaustedUsageWindow(
  provider: ServerProvider | undefined,
  now: number,
  model?: string,
) {
  const windows = provider?.usageLimits?.windows ?? [];
  const exhausted = windows.filter(
    (window) =>
      (window.usedPercent ?? 0) >= 100 &&
      (model === undefined || window.modelIds === undefined || window.modelIds.includes(model)) &&
      (model === undefined ||
        window.providerIds === undefined ||
        window.providerIds.includes(model.split("/")[0] ?? "")) &&
      (!window.resetsAt ||
        !Number.isFinite(Date.parse(window.resetsAt)) ||
        Date.parse(window.resetsAt) > now),
  );
  if (model === undefined) return exhausted[0];
  switch (provider?.driver) {
    case "cursor": {
      const api = exhausted.find((window) => window.id === "apiPercentUsed");
      const auto = exhausted.find((window) => window.id === "autoPercentUsed");
      return /^(auto|default|grok|composer)/.test(model) ? auto && api : api;
    }
    case "antigravity": {
      // `agy usage` meters Gemini and Claude/GPT ("3p-") models in separate buckets.
      // A saved default is an alias of the model the instance advertises as its default.
      const slug = provider.models.find((entry) => entry.aliases?.includes(model))?.slug ?? model;
      const family = slug.match(/^(gemini|claude|gpt)-/)?.[1];
      return exhausted.find((window) => {
        const pool = window.id.match(/^(gemini|3p)-/)?.[1];
        return (
          pool === undefined ||
          family === undefined ||
          (pool === "gemini") === (family === "gemini")
        );
      });
    }
    case "codex": {
      // Seat-based plans spend credits only past their plan windows, so the credit cap blocks only plans without them.
      const hasPlanWindows = windows.some(
        (window) => window.id === "primary" || window.id === "secondary",
      );
      return exhausted.find((window) => window.id !== "individual" || !hasPlanWindows);
    }
    case "opencode":
      return exhausted.find(
        (window) => !window.id.startsWith("go_") || model.startsWith("opencode-go/"),
      );
    default:
      return exhausted[0];
  }
}

export function resolveNewThreadModelSelection(input: {
  readonly defaultSelection: ModelSelection | null;
  readonly explicitSelection?: ModelSelection | null;
  readonly fallbackSelection: ModelSelection | null;
  readonly providers: readonly ServerProvider[];
  readonly now: number;
  readonly settings?: ServerSettings;
  readonly projectId?: ProjectId | null;
}) {
  const selection = input.explicitSelection ?? input.defaultSelection;
  const unchanged = { selection, fallback: null };
  if (input.explicitSelection || !selection || !input.fallbackSelection) return unchanged;
  const provider = input.providers.find((entry) => entry.instanceId === selection.instanceId);
  const window = exhaustedUsageWindow(provider, input.now, selection.model);
  const fallback = input.providers.find(
    (entry) => entry.instanceId === input.fallbackSelection?.instanceId,
  );
  if (
    !provider ||
    !window ||
    !fallback?.enabled ||
    !fallback.installed ||
    fallback.auth.status === "unauthenticated" ||
    !isProviderAvailable(fallback) ||
    exhaustedUsageWindow(fallback, input.now, input.fallbackSelection.model) ||
    (input.settings &&
      !resolveProjectProviderInstanceEnabled(
        input.settings,
        input.projectId ?? null,
        fallback.instanceId,
      ))
  )
    return unchanged;
  return {
    selection: input.fallbackSelection,
    fallback: { provider, resetsAt: window.resetsAt ?? null },
  };
}

export const CHATGPT_USAGE_URL = "https://chatgpt.com/#settings/Usage";
export const CHATGPT_USAGE_LIMIT_CODE = "subscription_sharing_usage_limit_exceeded";
/** A ChatGPT Business admin caps plan use in other apps; only the admin can raise it. */
export const CHATGPT_WORKSPACE_USAGE_LIMIT_CODE =
  "subscription_sharing_workplace_individual_usage_limit_exceeded";
/** OpenAI's partner guidelines fix this wording; the user sends it to their admin themselves. */
export const CHATGPT_WORKSPACE_ADMIN_REQUEST =
  "I've reached the limit for using my ChatGPT plan in T3 Code. Could you increase our workspace's usage limits so I can continue?\n\nGo to admin.openai.com → Workspace → Usage limits. Thank you!";

export function usesChatGptSharing(provider: ServerProvider | null | undefined): boolean {
  return provider?.auth.status === "authenticated" && provider.auth.subscriptionSharing === true;
}

export const CURSOR_USAGE_WINDOWS = [
  {
    id: "totalPercentUsed",
    label: "Overall",
    description: "All usage on your plan this billing cycle.",
  },
  {
    id: "autoPercentUsed",
    label: "Cursor Models",
    description: "Grok, Composer, and Auto use this allowance.",
  },
  {
    id: "apiPercentUsed",
    label: "Other Models",
    description: "Usage allowance for third-party models such as Claude, GPT, and Gemini.",
  },
] as const;

export function cursorUsageWindowDetails(id: string, pool: LimitPool) {
  const details = CURSOR_USAGE_WINDOWS.find((window) => window.id === id);
  return details &&
    ((pool.windows.length === 1 && id === "totalPercentUsed") || hasDuplicateCursorTotal(pool))
    ? { ...details, label: null, description: undefined }
    : details;
}

function cursorUsageWindowRank(id: string): number {
  const rank = CURSOR_USAGE_WINDOWS.findIndex((window) => window.id === id);
  return rank < 0 ? CURSOR_USAGE_WINDOWS.length : rank;
}

export function providersWithLimits(
  providers: readonly ServerProvider[],
): readonly ServerProvider[] {
  return providers.filter(
    (provider) =>
      provider.enabled &&
      provider.installed &&
      isProviderAvailable(provider) &&
      provider.usageLimits !== undefined,
  );
}

export type LimitPresentations = ReadonlyMap<
  EnvironmentId,
  {
    readonly entry: { readonly target: { readonly label: string } };
    readonly serverConfig: {
      readonly providers: readonly ServerProvider[];
      readonly usageLimitSources?: UsageLimitSourceSnapshots | undefined;
    } | null;
  }
>;

export function collectExternalUsageLinks(
  presentations: LimitPresentations,
  accountLabel = (provider: string, environment: string) => `${provider} on ${environment}`,
) {
  const links = new Map<
    string,
    {
      readonly label: string;
      readonly url: string;
      readonly driver: ServerProvider["driver"];
      readonly message: string | undefined;
      readonly accounts: readonly string[];
    }
  >();
  for (const presentation of presentations.values()) {
    for (const provider of providersWithLimits(presentation.serverConfig?.providers ?? [])) {
      const external = provider.usageLimits?.externalUsage;
      if (external && provider.auth.status === "authenticated") {
        const account = accountLabel(
          provider.displayName ?? provider.instanceId,
          presentation.entry.target.label,
        );
        const key = `${provider.driver}\0${external.url}`;
        const existing = links.get(key);
        links.set(key, {
          ...external,
          driver: provider.driver,
          message: existing?.message ?? provider.usageLimits?.unavailable?.message,
          accounts: [...new Set([...(existing?.accounts ?? []), account])],
        });
      }
    }
  }
  return [...links.values()];
}

function accountKey(
  driver: ServerProvider["driver"],
  email: string | undefined,
  limits?: ServerProviderUsageLimits,
): string | null {
  const normalizedEmail = email?.trim().toLowerCase();
  if (normalizedEmail) return `${driver}:${normalizedEmail}`;
  return limits?.credentialFingerprint
    ? `${driver}:credential:${limits.credentialFingerprint}`
    : null;
}

interface AccountReport {
  readonly driver: ServerProvider["driver"];
  readonly email?: string | undefined;
  readonly workspaceId?: string | undefined;
  readonly usageLimits?: ServerProviderUsageLimits | undefined;
}

const nativeReport = (provider: ServerProvider): AccountReport => ({
  driver: provider.driver,
  email: provider.auth.email,
  workspaceId: provider.auth.workspaceId,
  usageLimits: provider.usageLimits,
});

export function sharedCodexLogin(providers: readonly ServerProvider[]) {
  const yan = providers.find((provider) => provider.instanceId === "codex");
  const sonam = providers.find((provider) => provider.instanceId === SONAM_CODEX_ACCOUNT);
  if (!yan || !sonam) return false;
  const reports = [nativeReport(yan), nativeReport(sonam)];
  const resolveKey = accountKeyResolver(reports);
  const [first, second] = reports.map(resolveKey);
  return first != null && first === second;
}

// Include every enabled login, even unreadable workspaces.
function accountKeyResolver(reports: Iterable<AccountReport>) {
  const workspaces = new Map<string, Set<string>>();
  for (const report of reports) {
    const key = accountKey(report.driver, report.email, report.usageLimits);
    if (key && report.workspaceId) {
      workspaces.set(key, (workspaces.get(key) ?? new Set()).add(report.workspaceId));
    }
  }
  return (report: AccountReport): string | null => {
    const key = accountKey(report.driver, report.email, report.usageLimits);
    if (!key) return null;
    if (report.workspaceId) return `${key}:${report.workspaceId}`;
    const known = workspaces.get(key);
    if (!known) return key;
    return known.size === 1 ? `${key}:${[...known][0]}` : null;
  };
}

const hubAccountName = (account: { readonly id: string }) => account.id.replace(/\.json$/i, "");

function limitAccountKeyResolver(presentations: LimitPresentations) {
  return accountKeyResolver(
    [...presentations.values()].flatMap((presentation) => [
      ...(presentation.serverConfig?.providers ?? [])
        .filter((provider) => provider.enabled)
        .map(nativeReport),
      ...(presentation.serverConfig?.usageLimitSources ?? []).flatMap((source) => source.accounts),
    ]),
  );
}

const nativeRowKey = (
  resolveKey: ReturnType<typeof accountKeyResolver>,
  environmentId: EnvironmentId,
  provider: ServerProvider,
) => resolveKey(nativeReport(provider)) ?? `${environmentId}:${provider.instanceId}`;

const hubRowKey = (
  resolveKey: ReturnType<typeof accountKeyResolver>,
  environmentId: EnvironmentId,
  source: UsageLimitSourceSnapshot,
  account: UsageLimitSourceAccount,
) =>
  resolveKey(account) ??
  `${hubIdentity(environmentId, source)}:${account.id}${account.workspaceId ? `:${account.workspaceId}` : ""}`;

// Source ids are environment-local, so only a remote endpoint names the same hub across environments.
function hubIdentity(environmentId: EnvironmentId, source: UsageLimitSourceSnapshot): string {
  // The server supplies canonical endpoints; native URL polyfills can misparse IPv6 hosts.
  const endpoint = source.endpoint;
  const host = endpoint?.match(/^https?:\/\/(\[[\da-f:.]+\]|[^:/?#@]+)(?::\d+)?(?:\/|$)/)?.[1];
  const local =
    !host ||
    isLocalLoopbackHost(host) ||
    isWildcardHost(host) ||
    // Each machine resolves these to itself too; shared host classification leaves them out.
    /\.localhost\.*$|^\[::ffff:(?:127\.|7f[\da-f]{2}:)/i.test(host);
  return endpoint && !local ? endpoint : `${environmentId}:${source.id}`;
}

export interface LimitAccount {
  readonly key: string;
  readonly driver: ServerProvider["driver"];
  readonly displayName: string | null;
  readonly email: string | undefined;
  readonly plan: string | undefined;
  readonly accentColor: string | undefined;
  readonly environments: ReadonlyArray<{
    readonly environmentId: EnvironmentId;
    readonly label: string;
  }>;
  readonly sourceLabel: string | null;
  readonly redeem: {
    readonly environmentId: EnvironmentId;
    readonly input: ProviderConsumeResetCreditInput;
  } | null;
  readonly limits: ServerProviderUsageLimits;
}

// Display estimates in units of one Codex Pro 100 week.
export function weeklyPlanCapacity(
  account: Pick<LimitAccount, "driver" | "plan">,
  window: Pick<ServerProviderUsageWindow, "kind" | "id" | "modelIds" | "providerIds">,
): number {
  if (window.kind !== "weekly" || window.modelIds?.length || window.providerIds?.length) return 0;
  if (account.driver === "codex") {
    switch (account.plan) {
      case "ChatGPT Pro 100 Subscription":
        return 1;
      case "ChatGPT Pro 200 Subscription":
        return 2;
    }
  }
  if (account.driver === "claudeAgent" && window.id === "seven_day") {
    if (account.plan === "Max") return 2;
    if (account.plan === "Ultra") return 4;
  }
  return 0;
}

// The built-in Antigravity source reports the model group, not the subscription tier.
export function geminiWeeklyCapacity(kind: string, group: string, windowKind: string): number {
  return kind === "agy" && group === "gemini-models" && windowKind === "weekly" ? 0.2 : 0;
}

export function usageTrackWidth(capacity: number, maximum: number): `${number}%` {
  return capacity > 0 && maximum > 0 ? `${Math.min(100, (100 * capacity) / maximum)}%` : "100%";
}

// agy names no account, but one Google account reports the same weekly refill on every machine.
function agyAccountFingerprint(source: UsageLimitSourceSnapshot): string | null {
  const resets = (source.quotaAccounts ?? []).flatMap((account) =>
    account.windows.flatMap((window) => {
      const at = window.kind === "weekly" && window.resetsAt ? Date.parse(window.resetsAt) : NaN;
      // An unused group reports the epoch, which every account shares.
      return Number.isFinite(at) && at > 0 ? [`${account.id}:${Math.round(at / MINUTE)}`] : [];
    }),
  );
  return resets.length > 0 ? [...resets].sort().join("|") : null;
}

export function collectHttpQuotaSources(presentations: Parameters<typeof collectLimitAccounts>[0]) {
  // One block per quota source: a remote hub several machines reach shows once, and so does one
  // Google account's Antigravity quota, read from whichever machine checked last.
  const groups = new Map<
    string,
    Array<{ environmentId: EnvironmentId; hostLabel: string; source: UsageLimitSourceSnapshot }>
  >();
  for (const [environmentId, presentation] of presentations) {
    for (const source of presentation.serverConfig?.usageLimitSources ?? []) {
      if (source.kind === "cliproxy" || !source.quotaAccounts?.length) continue;
      const fingerprint = source.kind === "agy" ? agyAccountFingerprint(source) : null;
      const key = fingerprint
        ? `agy:${fingerprint}`
        : source.kind === "http"
          ? hubIdentity(environmentId, source)
          : `${environmentId}:${source.id}`;
      const reading = { environmentId, hostLabel: presentation.entry.target.label, source };
      groups.set(key, [...(groups.get(key) ?? []), reading]);
    }
  }
  const prefixHosts = presentations.size > 1 && groups.size > 1;
  return [...groups].map(([groupKey, group]) => {
    const { hostLabel, source } = group.reduce((freshest, reading) =>
      Date.parse(reading.source.checkedAt) > Date.parse(freshest.source.checkedAt)
        ? reading
        : freshest,
    );
    const label = source.kind === "agy" ? "Antigravity" : source.label;
    const hostLabels = new Set(group.map((reading) => reading.hostLabel));
    return {
      ...source,
      // An Antigravity block keeps the first machine's key, so hidden-limit choices survive
      // which machine read last.
      key: source.kind === "http" ? groupKey : `${group[0]!.environmentId}:${group[0]!.source.id}`,
      label: prefixHosts && hostLabels.size === 1 ? `${hostLabel} · ${label}` : label,
    };
  });
}

/** Providers on one environment that resolve to the same login, so they render as a single row. */
export function collectSharedLogins(presentations: LimitPresentations) {
  const resolveKey = limitAccountKeyResolver(presentations);
  return [...presentations].flatMap(([environmentId, presentation]) => {
    const logins = new Map<string, ServerProvider[]>();
    for (const provider of providersWithLimits(presentation.serverConfig?.providers ?? [])) {
      if (!provider.usageLimits || limitsNotice(provider.usageLimits) !== null) continue;
      const key = nativeRowKey(resolveKey, environmentId, provider);
      logins.set(key, [...(logins.get(key) ?? []), provider]);
    }
    return [...logins]
      .filter(([, providers]) => providers.length > 1)
      .map(([key, providers]) => ({
        key: `${environmentId}:${key}`,
        names: providers.map((provider) => provider.displayName?.trim() || provider.instanceId),
        environmentLabel: presentation.entry.target.label,
      }));
  });
}

export function collectLimitAccounts(presentations: LimitPresentations): readonly LimitAccount[] {
  const accounts = new Map<string, LimitAccount>();
  const creditSources = new Map<string, LimitAccount>();
  const hubRedeems = new Map<string, LimitAccount>();
  const planSources = new Map<string, LimitAccount>();
  const merge = (key: string, next: LimitAccount) => {
    // Prefer hub redemption to clear its routing cooldown too; displayed balance still follows the freshest read.
    const previousHub = hubRedeems.get(key);
    if (
      next.redeem &&
      "sourceId" in next.redeem.input &&
      (!previousHub || Date.parse(next.limits.checkedAt) > Date.parse(previousHub.limits.checkedAt))
    ) {
      hubRedeems.set(key, next);
    }
    const previousCredit = creditSources.get(key);
    if (
      next.limits.resetCredits &&
      (!previousCredit ||
        Date.parse(next.limits.checkedAt) > Date.parse(previousCredit.limits.checkedAt))
    ) {
      creditSources.set(key, next);
    }
    const previousPlan = planSources.get(key);
    if (
      next.plan &&
      (!previousPlan ||
        Date.parse(next.limits.checkedAt) > Date.parse(previousPlan.limits.checkedAt))
    ) {
      planSources.set(key, next);
    }
    const previous = accounts.get(key);
    if (!previous) {
      accounts.set(key, next);
      return;
    }
    const fresher = Date.parse(next.limits.checkedAt) > Date.parse(previous.limits.checkedAt);
    const environments = [
      ...previous.environments,
      ...next.environments.filter(
        (candidate) =>
          !previous.environments.some((seen) => seen.environmentId === candidate.environmentId),
      ),
    ];
    const winner = fresher ? next : previous;
    const creditSource = creditSources.get(key);
    // A hub e-mail names the account better than the driver's default instance name.
    const hubEmail = [previous, next].some(
      (account) => account.environments.length === 0 && account.email,
    );
    const displayName = previous.displayName ?? next.displayName;
    accounts.set(key, {
      ...previous,
      displayName:
        hubEmail &&
        displayName?.toLowerCase() === PROVIDER_DISPLAY_NAMES[previous.driver]?.toLowerCase()
          ? null
          : displayName,
      plan: planSources.get(key)?.plan ?? previous.plan ?? next.plan,
      accentColor: previous.accentColor ?? next.accentColor,
      environments,
      sourceLabel: environments.length > 0 ? null : (previous.sourceLabel ?? next.sourceLabel),
      redeem:
        hubRedeems.get(key)?.redeem ??
        (creditSource ? creditSource.redeem : (winner.redeem ?? previous.redeem ?? next.redeem)),
      limits: {
        ...winner.limits,
        ...(creditSource?.limits.resetCredits
          ? { resetCredits: creditSource.limits.resetCredits }
          : { resetCredits: undefined }),
      },
    });
  };
  const resolveKey = limitAccountKeyResolver(presentations);
  for (const [environmentId, presentation] of presentations) {
    const label = presentation.entry.target.label;
    for (const provider of providersWithLimits(presentation.serverConfig?.providers ?? [])) {
      if (!provider.usageLimits || limitsNotice(provider.usageLimits) !== null) continue;
      merge(nativeRowKey(resolveKey, environmentId, provider), {
        key: `${environmentId}:${provider.instanceId}`,
        driver: provider.driver,
        displayName: provider.displayName?.trim() || null,
        email: provider.auth.email,
        plan: provider.auth.label,
        accentColor: provider.accentColor,
        environments: [{ environmentId, label }],
        sourceLabel: null,
        redeem: { environmentId, input: { instanceId: provider.instanceId } },
        limits: provider.usageLimits,
      });
    }
  }
  const labelEnvironment = presentations.size > 1;
  for (const [environmentId, presentation] of presentations) {
    for (const source of presentation.serverConfig?.usageLimitSources ?? []) {
      const sourceLabel = labelEnvironment
        ? `${presentation.entry.target.label} · ${source.label}`
        : source.label;
      for (const account of source.accounts) {
        if (limitsNotice(account.usageLimits) !== null) continue;
        const resolved = resolveKey(account);
        // A resolved account already has an identity; its public key must stay distinct from others'.
        const hub = resolved ? `${environmentId}:${source.id}` : hubIdentity(environmentId, source);
        const key = `${hub}:${account.id}${account.workspaceId ? `:${account.workspaceId}` : ""}`;
        merge(hubRowKey(resolveKey, environmentId, source, account), {
          key,
          driver: account.driver,
          displayName: account.email ? null : hubAccountName(account),
          email: account.email,
          plan: account.plan,
          accentColor: undefined,
          environments: [],
          sourceLabel,
          redeem: account.usageLimits.resetCredits?.nextCreditId
            ? {
                environmentId,
                input: {
                  sourceId: source.id,
                  accountId: account.id,
                  creditId: account.usageLimits.resetCredits.nextCreditId,
                },
              }
            : null,
          limits: account.usageLimits,
        });
      }
    }
  }
  return [...accounts.values()];
}

/** Hub accounts whose read failed and that no other report shows as a row, with their names. */
export function unshownFailedHubAccounts(
  presentations: LimitPresentations,
): ReadonlyMap<UsageLimitSourceAccount, string> {
  const resolveKey = limitAccountKeyResolver(presentations);
  const shownRows = new Set<string>();
  for (const [environmentId, presentation] of presentations) {
    for (const provider of providersWithLimits(presentation.serverConfig?.providers ?? [])) {
      if (provider.usageLimits && limitsNotice(provider.usageLimits) === null) {
        shownRows.add(nativeRowKey(resolveKey, environmentId, provider));
      }
    }
    for (const source of presentation.serverConfig?.usageLimitSources ?? []) {
      for (const account of source.accounts) {
        if (limitsNotice(account.usageLimits) === null) {
          shownRows.add(hubRowKey(resolveKey, environmentId, source, account));
        }
      }
    }
  }
  const failed = new Map<UsageLimitSourceAccount, string>();
  for (const [environmentId, presentation] of presentations) {
    for (const source of presentation.serverConfig?.usageLimitSources ?? []) {
      for (const account of source.accounts) {
        if (account.usageLimits.unavailable?.reason !== "probeFailed") continue;
        const row = hubRowKey(resolveKey, environmentId, source, account);
        if (shownRows.has(row)) continue;
        shownRows.add(row);
        failed.set(account, account.email ?? hubAccountName(account));
      }
    }
  }
  return failed;
}

export interface LimitPoolMember {
  readonly account: LimitAccount;
  readonly window: ServerProviderUsageWindow;
  readonly refillPercent: number;
}

export interface LimitPoolWindow {
  readonly id: string;
  readonly kind: ServerProviderUsageWindow["kind"];
  readonly label: string;
  readonly members: readonly LimitPoolMember[];
  readonly columns: ReadonlyArray<
    LimitPoolMember | { readonly account: LimitAccount; readonly window: null }
  >;
  readonly remainingPercent: number;
  readonly usedPercent: number;
  readonly pace: LimitPace | null;
  readonly paceRemainingPercent: number | null;
  readonly resets: ReadonlyArray<{
    readonly member: LimitPoolMember;
    readonly at: number;
    readonly restoresPercent: number;
  }>;
}

export interface LimitPool {
  readonly driver: ServerProvider["driver"];
  readonly accounts: readonly LimitAccount[];
  readonly windows: readonly LimitPoolWindow[];
}

function hasDuplicateCursorTotal(pool: LimitPool): boolean {
  if (pool.windows.length !== 2) return false;
  const total = pool.windows.find((window) => window.id === "totalPercentUsed");
  const auto = pool.windows.find((window) => window.id === "autoPercentUsed");
  return (
    total !== undefined &&
    auto !== undefined &&
    total.members.length === auto.members.length &&
    total.members.every(({ account, window }) =>
      account.limits.windows.some(
        (candidate) =>
          candidate.id === auto.id &&
          candidate.kind === auto.kind &&
          candidate.usedPercent === window.usedPercent &&
          candidate.resetsAt === window.resetsAt,
      ),
    )
  );
}

export function displayLimitWindows(pool: LimitPool) {
  if (pool.driver !== "cursor") return pool.windows;
  const hasAuto = pool.windows.some((window) => window.id === "autoPercentUsed");
  const hasApi = pool.windows.some((window) => window.id === "apiPercentUsed");
  const hideTotal = (hasAuto && hasApi) || hasDuplicateCursorTotal(pool);
  return pool.windows
    .filter((window) => !hideTotal || window.id !== "totalPercentUsed")
    .sort((left, right) => cursorUsageWindowRank(left.id) - cursorUsageWindowRank(right.id));
}

const WINDOW_KIND_ORDER: Record<ServerProviderUsageWindow["kind"], number> = {
  session: 0,
  weekly: 1,
  monthly: 2,
  other: 3,
};

export function collectLimitPools(
  accounts: readonly LimitAccount[],
  now: number,
): readonly LimitPool[] {
  const byDriver = new Map<ServerProvider["driver"], LimitAccount[]>();
  for (const account of accounts) {
    const list = byDriver.get(account.driver);
    if (list) list.push(account);
    else byDriver.set(account.driver, [account]);
  }
  return [...byDriver].map(([driver, members]) => {
    const orderWindow = members
      .flatMap((account) => account.limits.windows)
      .sort((left, right) => WINDOW_KIND_ORDER[left.kind] - WINDOW_KIND_ORDER[right.kind])[0];
    const orderReset = (account: LimitAccount) => {
      const window = account.limits.windows.find(
        (window) => orderWindow && poolKey(driver, window) === poolKey(driver, orderWindow),
      );
      return (
        (window ? resetMillis(poolMember(account, window, now).window) : null) ??
        Number.POSITIVE_INFINITY
      );
    };
    const sorted = [...members].sort(
      (left, right) =>
        orderReset(left) - orderReset(right) ||
        accountSortName(left).localeCompare(accountSortName(right)) ||
        left.key.localeCompare(right.key),
    );
    return { driver, accounts: sorted, windows: poolWindows(sorted, now) };
  });
}

function accountSortName(account: LimitAccount): string {
  return (account.displayName ?? account.email ?? account.key).toLowerCase();
}

const CODEX_PLAN_CAPACITY: Record<string, number> = {
  "ChatGPT Plus Subscription": 1,
  "ChatGPT Pro 100 Subscription": 5,
  "ChatGPT Pro 200 Subscription": 20,
};
// Claude's published plan multipliers describe the session allowance only.
const CLAUDE_SESSION_CAPACITY: Record<string, number> = { Pro: 1, Max: 5, Ultra: 20 };

function planCapacity(account: LimitAccount, kind: ServerProviderUsageWindow["kind"]) {
  if (!account.plan) return undefined;
  if (account.driver === "codex" && (kind === "session" || kind === "weekly")) {
    return CODEX_PLAN_CAPACITY[account.plan];
  }
  if (account.driver === "claudeAgent" && kind === "session") {
    return CLAUDE_SESSION_CAPACITY[account.plan];
  }
  return undefined;
}

// Codex ids name slots, so pool by kind; other drivers' ids identify distinct allowances.
function poolKey(driver: ServerProvider["driver"], window: ServerProviderUsageWindow): string {
  return driver === "codex" ? window.kind : `${window.kind}:${window.id}`;
}

function poolMember(account: LimitAccount, reported: ServerProviderUsageWindow, now: number) {
  const spentWeekly =
    reported.kind === "session"
      ? account.limits.windows.find(
          (window) =>
            window.usedPercent >= 100 &&
            (account.driver === "claudeAgent"
              ? window.id === "seven_day"
              : account.driver === "codex" && window.kind === "weekly"),
        )
      : undefined;
  if (!spentWeekly) return { account, window: reported, refillPercent: reported.usedPercent };

  const weeklyReset = resetMillis(spentWeekly);
  const sessionReset = resetMillis(reported);
  const cutoff = Math.max(now, Date.parse(account.limits.checkedAt));
  let resetsAt: string | undefined;
  let refillPercent = 0;
  // A stale or missing clock cannot tell us when blocked quota becomes usable.
  if (
    weeklyReset !== null &&
    sessionReset !== null &&
    weeklyReset > cutoff &&
    sessionReset > cutoff
  ) {
    if (sessionReset <= weeklyReset) {
      resetsAt = spentWeekly.resetsAt;
      refillPercent = 100;
    } else if (reported.usedPercent >= 100) {
      resetsAt = reported.resetsAt;
      refillPercent = 100;
    } else {
      resetsAt = spentWeekly.resetsAt;
      refillPercent = 100 - Math.max(0, Math.min(100, reported.usedPercent));
    }
  }
  return {
    account,
    // Suppression is not session spending, so it has no session pace clock.
    window: { ...reported, usedPercent: 100, resetsAt, windowDurationMins: undefined },
    refillPercent,
  };
}

/** Neumaier compensated summation. */
function compensatedSum(values: readonly number[]): number {
  let sum = 0;
  let correction = 0;
  for (const value of values) {
    const next = sum + value;
    correction += Math.abs(sum) >= Math.abs(value) ? sum - next + value : value - next + sum;
    sum = next;
  }
  return sum + correction;
}

function poolWindows(accounts: readonly LimitAccount[], now: number): readonly LimitPoolWindow[] {
  const byKey = new Map<string, LimitPoolMember[]>();
  for (const account of accounts) {
    for (const reported of account.limits.windows) {
      const member = poolMember(account, reported, now);
      const { window } = member;
      const pooled = poolKey(account.driver, window);
      const key = byKey.get(pooled)?.some((member) => member.account === account)
        ? `${window.kind}:${window.id}`
        : pooled;
      const list = byKey.get(key);
      if (list) list.push(member);
      else byKey.set(key, [member]);
    }
  }
  const pools = [...byKey].map(([key, members]): LimitPoolWindow => {
    const memberByAccount = new Map(members.map((member) => [member.account.key, member]));
    const first = members[0]!.window;
    const id = members[0]!.account.driver === "codex" ? key : first.id;
    // One unknown plan makes the pool incomparable by plan, so every member then counts once.
    const capacities = members.map((m) => planCapacity(m.account, first.kind));
    const weights = capacities.every((capacity) => capacity !== undefined)
      ? capacities
      : members.map(() => 1);
    const weightOf = new Map(members.map((m, index) => [m, weights[index]!]));
    const totalWeight = weights.reduce((sum, weight) => sum + weight, 0);
    // Sum in value order so reset order cannot change the rounded result.
    const usedPercent =
      compensatedSum(
        members.map((m) => m.window.usedPercent * weightOf.get(m)!).sort((a, b) => a - b),
      ) / totalWeight;
    // Judge pace only for windows with reset clocks; others add spend without elapsed time.
    const timed = members.flatMap((m) => {
      const share = elapsedShare(
        usagePaceWindow(m.account.driver, m.account.limits, m.window, now),
        now,
      );
      return share === null
        ? []
        : [{ used: m.window.usedPercent, elapsed: share, weight: weightOf.get(m)! }];
    });
    const timedWeight = timed.reduce((sum, t) => sum + t.weight, 0);
    const timedUsed = timed.reduce((sum, t) => sum + t.used * t.weight, 0) / timedWeight;
    const meanElapsed =
      timed.length > 0
        ? timed.reduce((sum, t) => sum + t.elapsed * t.weight, 0) / timedWeight
        : null;
    const resets = members
      .flatMap((member) => {
        const at = resetMillis(member.window);
        return at === null
          ? []
          : [
              {
                member,
                at,
                restoresPercent: Math.round(
                  (member.refillPercent * weightOf.get(member)!) / totalWeight,
                ),
              },
            ];
      })
      .sort((left, right) => left.at - right.at);
    const clampedUsed = Math.max(0, Math.min(100, usedPercent));
    return {
      id,
      kind: first.kind,
      label: first.label,
      members,
      columns: accounts.map(
        (account) => memberByAccount.get(account.key) ?? { account, window: null },
      ),
      usedPercent: Math.round(clampedUsed),
      remainingPercent: Math.round(100 - clampedUsed),
      pace: meanElapsed === null ? null : paceOfShares(timedUsed, meanElapsed),
      paceRemainingPercent: meanElapsed === null ? null : Math.round((1 - meanElapsed) * 100),
      resets,
    };
  });
  return pools.sort((left, right) => WINDOW_KIND_ORDER[left.kind] - WINDOW_KIND_ORDER[right.kind]);
}

function limitsNotice(limits: ServerProviderUsageLimits): string | null {
  if (limits.unavailable?.reason === "unsupported") {
    return limits.unavailable.message ?? "This account has no subscription limits.";
  }
  if (limits.unavailable?.reason === "probeFailed") {
    return limits.unavailable.message ?? "Could not read limits.";
  }
  return limits.windows.length === 0 ? "No limits reported." : null;
}

export function remainingPercent(window: ServerProviderUsageWindow): number {
  return Math.round(100 - Math.max(0, Math.min(100, window.usedPercent)));
}

export function usageLimitDisplayPercent(remaining: number, showUsed: boolean): number {
  return showUsed ? 100 - remaining : remaining;
}

function resetMillis(window: ServerProviderUsageWindow): number | null {
  if (window.resetsAt === undefined) return null;
  const at = Date.parse(window.resetsAt);
  return Number.isFinite(at) ? at : null;
}

export function elapsedShare(window: ServerProviderUsageWindow, now: number): number | null {
  const resetsAt = resetMillis(window);
  if (resetsAt === null || window.windowDurationMins === undefined) return null;
  const length = window.windowDurationMins * MINUTE;
  if (length <= 0) return null;
  return Math.max(0, Math.min(1, (length - (resetsAt - now)) / length));
}

/** An earlier redemption deadline can guide pace without changing the reported refill. */
export function usagePaceWindow(
  driver: ServerProvider["driver"],
  limits: ServerProviderUsageLimits,
  window: ServerProviderUsageWindow,
  now: number,
): ServerProviderUsageWindow {
  if (
    driver !== "codex" ||
    window.kind !== "weekly" ||
    window.modelIds ||
    window.providerIds ||
    limits.unavailable
  )
    return window;

  const refill = resetMillis(window);
  if (refill !== null && refill <= now) return window;
  const cutoff = Math.min(refill ?? Infinity, now + WEEK_MINUTES * MINUTE);
  const deadline = [
    ...bankedResetTimes(limits, now),
    Date.parse(limits.announcedWeeklyResetAt ?? ""),
  ]
    .filter((at) => at > now && at <= cutoff && at !== refill)
    .reduce((earliest, at) => Math.min(earliest, at), Infinity);
  return Number.isFinite(deadline)
    ? {
        ...window,
        resetsAt: DateTime.formatIso(DateTime.makeUnsafe(deadline)),
        windowDurationMins: WEEK_MINUTES,
      }
    : window;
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

const PLAN_HOUR = 3_600_000;
const PLAN_WEEK = 168 * PLAN_HOUR;

function bankedResetTimes(limits: ServerProviderUsageLimits, now: number) {
  const credits = limits.resetCredits;
  if (!credits?.availableCount) return [];
  const dates = credits.options?.length
    ? credits.options.flatMap((option) =>
        Array.from(
          { length: Math.min(option.availableCount, credits.availableCount) },
          () => option.expiresAt,
        ),
      )
    : credits.expiresAt?.length
      ? credits.expiresAt
      : [credits.nextExpiresAt];
  return dates
    .map((date) => Date.parse(date ?? ""))
    .filter((at) => at > now)
    .sort((a, b) => a - b)
    .slice(0, credits.availableCount);
}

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
  const expiries = bankedResetTimes(limits, now);
  if (!expiries.length) return null;
  const global = Date.parse(limits.announcedWeeklyResetAt ?? "");
  const remaining = remainingPercent(window);
  const simulate = (workTime: number) => {
    let nextRefill = refill;
    let pendingGlobal = global > now ? global : Infinity;
    let start = now;
    let lastRefill = -Infinity;
    let allowance = remaining;
    let total = allowance;
    const steps = [];
    for (const [index, expiry] of expiries.entries()) {
      const naturalRefills: number[] = [];
      while (Math.min(nextRefill, pendingGlobal) <= expiry) {
        const at = Math.min(nextRefill, pendingGlobal);
        if (at === pendingGlobal) pendingGlobal = Infinity;
        naturalRefills.push(at);
        lastRefill = at;
        start = at;
        allowance = 100;
        total += 100;
        nextRefill = at + PLAN_WEEK;
      }
      // The last credit can wait until expiry. Earlier credits must leave enough room for
      // downstream natural refills and consumption; scale the first interval by remaining quota.
      // A credit expiring at the exact refill leaves no separate allowance to use.
      const coincidesWithRefill = lastRefill === expiry;
      const earliest = coincidesWithRefill ? expiry : start + (workTime * allowance) / 100;
      if (earliest > expiry) return null;
      const redeemAt = index === expiries.length - 1 ? expiry : earliest;
      steps.push({
        key: `${expiry}:${index}`,
        expiry,
        redeemAt,
        start,
        naturalRefills,
        allowance,
        hours: (redeemAt - start) / PLAN_HOUR,
      });
      if (coincidesWithRefill) continue;
      start = redeemAt;
      allowance = 100;
      total += 100;
      nextRefill = redeemAt + PLAN_WEEK;
    }
    return { steps, total };
  };
  // Find the theoretical refill count, then maximize the minimum time available to use a full
  // allowance without giving up any of that capacity. One-minute resolution avoids fake precision.
  const ceiling = simulate(0);
  if (!ceiling) return null;
  let best = ceiling;
  let low = 0;
  let high = Math.ceil(PLAN_WEEK / MINUTE);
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

export const SONAM_CODEX_ACCOUNT = "codex_codex_sonam";
const YAN_CODEX_ACCOUNT = "codex";
const CAPACITY_FRESHNESS = 30 * MINUTE;

// Weekly capacity relative to Sonam's Codex Pro 100 = 100, from published quota studies
// (FinOps LLM, Sep-Oct 2026 logs; Electricity Bench W40 2026): Codex Pro 200 holds about 2x
// Pro 100 under the Oct 30 limits, and Claude Max 5x about 1.15-1.27x Pro 100 on flagship models.
const ACCOUNT_CAPACITY: Readonly<Record<string, number>> = {
  [YAN_CODEX_ACCOUNT]: 200,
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

type CapacityStatus =
  | "available"
  | "protected"
  | "onPace"
  | "low"
  | "exhausted"
  | "unknown"
  | "stale"
  | "unavailable";
type CapacityDeadline = { at: number; kind: "refill" | "global" | "expiry" | "target" };

export function modelAccountCapacity(provider: ServerProvider, model: string | null, now: number) {
  const limits = provider.usageLimits;
  const announcement =
    provider.driver === "codex" ? Date.parse(limits?.announcedWeeklyResetAt ?? "") : NaN;
  const checkedAt = Date.parse(limits?.checkedAt ?? "");
  const isSonam = provider.instanceId === SONAM_CODEX_ACCOUNT;
  const windows = (limits?.windows ?? []).filter(
    (window) =>
      window.kind === "weekly" &&
      (!window.modelIds || (model !== null && window.modelIds.includes(model))) &&
      (!window.providerIds ||
        (model !== null && window.providerIds.includes(model.split("/")[0] ?? ""))),
  );
  const stale =
    now - checkedAt > CAPACITY_FRESHNESS ||
    (announcement <= now && !(checkedAt >= announcement)) ||
    windows.some((window) => Date.parse(window.resetsAt ?? "") <= now);
  const plan =
    limits && provider.driver === "codex" && !stale ? usageCapacityPlan(limits, now) : null;
  const measured = windows.map((window) => {
    const remaining = remainingPercent(window);
    const refill = resetMillis(window);
    const accountWindow = !window.modelIds && !window.providerIds;
    const pacingWindow = limits ? usagePaceWindow(provider.driver, limits, window, now) : window;
    const paceAt = resetMillis(pacingWindow);
    const paceDeadline: CapacityDeadline | null =
      paceAt === null || paceAt <= now
        ? null
        : {
            at: paceAt,
            kind: paceAt === refill ? "refill" : paceAt === announcement ? "global" : "expiry",
          };
    const fullAllowance = provider.instanceId === YAN_CODEX_ACCOUNT && accountWindow ? plan : null;
    const deadline: CapacityDeadline | null = fullAllowance
      ? {
          at: fullAllowance.deadline,
          kind:
            fullAllowance.deadline === refill
              ? "refill"
              : fullAllowance.deadline === announcement
                ? "global"
                : fullAllowance.deadline === fullAllowance.expiresAt
                  ? "expiry"
                  : "target",
        }
      : paceDeadline;
    const pace = windowPace({ ...pacingWindow, windowDurationMins: WEEK_MINUTES }, now);
    const reserve = pace === null || !isSonam ? 0 : pace + Math.ceil(Math.max(pace * 0.3, 5));
    const spendable = fullAllowance
      ? remaining
      : Math.max(0, remaining - (isSonam ? reserve : (pace ?? 100)));
    const low = !isSonam && remaining <= 15 && paceDeadline?.kind !== "global" && !fullAllowance;
    return { remaining, refill, deadline, pace, reserve, spendable: low ? 0 : spendable, low };
  });
  // A model-specific weekly limit can bind ahead of its account-wide weekly limit.
  const binding = measured.reduce<(typeof measured)[number] | undefined>((tightest, item) => {
    if (!tightest || item.remaining === 0) return item;
    if (tightest.remaining === 0) return tightest;
    if (!item.deadline || item.spendable < tightest.spendable) return item;
    return tightest;
  }, undefined);
  let status: CapacityStatus;
  if (limits?.unavailable?.reason === "unsupported") status = "unavailable";
  else if (stale) status = "stale";
  else if (!binding || !Number.isFinite(checkedAt) || limits?.unavailable) status = "unknown";
  else if (binding.remaining === 0) status = "exhausted";
  else if (!binding.deadline || binding.pace === null) status = "unknown";
  else if (binding.spendable > 0) status = "available";
  else if (isSonam) status = "protected";
  else status = binding.low ? "low" : "onPace";
  const spendable = status === "available" ? (binding?.spendable ?? 0) : 0;
  const points = (spendable * accountCapacity(provider)) / modelQuotaCost(model ?? "");
  const deadline = binding?.deadline ?? null;
  return {
    status,
    remaining: binding?.remaining ?? null,
    protected:
      isSonam && (status === "protected" || status === "available")
        ? Math.min(binding?.remaining ?? 0, binding?.reserve ?? 0)
        : 0,
    isSonam,
    plan,
    refill: binding?.refill ?? null,
    deadline,
    globalReset: announcement > now ? announcement : null,
    spendable,
    // This is the signed pacing surplus, not the allowance ranked through a planned deadline.
    paceSpare: binding?.pace == null ? null : binding.remaining - binding.pace,
    points,
    // A sliver about to reset should not outrank substantial capacity.
    pointsPerHour: deadline ? points / Math.max(3, (deadline.at - now) / PLAN_HOUR) : 0,
  };
}

export type ModelAccountCapacity = ReturnType<typeof modelAccountCapacity>;

export function modelAccountRecommendationCapacity(
  provider: ServerProvider,
  model: string,
  now: number,
) {
  const capacity = modelAccountCapacity(provider, model, now);
  return capacity.status === "available" ? capacity : null;
}

export function compareModelAccountCapacity(a: ModelAccountCapacity, b: ModelAccountCapacity) {
  return (
    b.pointsPerHour - a.pointsPerHour ||
    (a.deadline?.at ?? Infinity) - (b.deadline?.at ?? Infinity) ||
    0
  );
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
    // filter() already copied the array; Hermes has no toSorted.
    .sort((a, b) => {
      if (a.remaining <= 15 || b.remaining <= 15) return a.remaining - b.remaining;
      return (a.spare ?? 0) - (b.spare ?? 0);
    })
    .slice(0, 3);
  const spare = measured
    .filter(({ remaining, spare }) => remaining === 100 || (remaining > 15 && (spare ?? 0) >= 15))
    .sort((a, b) => (b.spare ?? 0) - (a.spare ?? 0))
    .slice(0, 3);
  return { spare, watch };
}

/** Short codes for Codex accounts with no display name: one letter, or two when letters clash. */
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

// The remaining view places even pace at time remaining.
export function paceRemainingPercent(
  window: ServerProviderUsageWindow,
  now: number,
): number | null {
  const elapsed = elapsedShare(window, now);
  return elapsed === null ? null : Math.round((1 - elapsed) * 100);
}

export type LimitPace = "ahead" | "on" | "under";

export function paceOf(window: ServerProviderUsageWindow, now: number): LimitPace | null {
  const elapsed = elapsedShare(window, now);
  return elapsed === null ? null : paceOfShares(window.usedPercent, elapsed);
}

function paceOfShares(usedPercent: number, elapsed: number): LimitPace {
  const gap = usedPercent - elapsed * 100;
  if (gap > 5) return "ahead";
  if (gap < -5) return "under";
  return "on";
}

/** One redeemable reset as clients offer it; `input` already names the chosen credit. */
export interface ResetCreditChoice {
  readonly key: string;
  readonly summary: string;
  readonly actionLabel: string;
  readonly confirmDescription: string;
  readonly availableCount: number;
  readonly input: ProviderConsumeResetCreditInput;
}

export type ResetCountdown =
  | { readonly kind: "now" }
  | { readonly kind: "momentarily" }
  | { readonly kind: "in"; readonly ms: number };

export function resetCountdown(
  window: ServerProviderUsageWindow,
  now: number,
): ResetCountdown | null {
  const resetsAt = resetMillis(window);
  if (resetsAt === null) return null;
  if (resetsAt <= now) return { kind: "now" };
  if (resetsAt - now < MINUTE) return { kind: "momentarily" };
  return { kind: "in", ms: resetsAt - now };
}

export const USAGE_LIMITS_COMMAND = {
  name: "usage-limits",
  description: "Show this provider's usage limits",
} satisfies ServerProviderSlashCommand;

export function isUsageLimitsCommand(prompt: string): boolean {
  return prompt.trim().toLowerCase() === "/usage-limits";
}

// A hub that could not be read may route any driver. An HTTP quota source never lists accounts
// here, so its failure says nothing about which providers have limits.
const unreadableHub = (source: UsageLimitSourceSnapshots[number]) =>
  source.kind === "cliproxy" && source.error !== undefined && source.accounts.length === 0;

export function hasProviderUsageLimits(
  driver: ServerProvider["driver"],
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
): boolean {
  return (
    providersWithLimits(providers).some((provider) => provider.driver === driver) ||
    sources.some(
      (source) =>
        source.accounts.some((account) => account.driver === driver) || unreadableHub(source),
    )
  );
}

export function sameUsageLimitCommandCoverage(
  previous: UsageLimitSourceSnapshots,
  next: UsageLimitSourceSnapshots,
): boolean {
  const coverage = (sources: UsageLimitSourceSnapshots) =>
    new Set(
      sources.flatMap((source) =>
        unreadableHub(source) ? ["*"] : source.accounts.map((account) => String(account.driver)),
      ),
    );
  const before = coverage(previous);
  const after = coverage(next);
  return before.size === after.size && [...before].every((driver) => after.has(driver));
}

/** Advertise on workspace catalogs too, which replace the global command list. */
export function withUsageLimitsCommands(
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
): ServerProvider[] {
  const supportedDrivers = new Set([
    ...providersWithLimits(providers).map((provider) => provider.driver),
    ...sources.flatMap((source) => source.accounts.map((account) => account.driver)),
  ]);
  const unreadableSource = sources.some(unreadableHub);
  return providers.map((provider) => {
    if (!unreadableSource && !supportedDrivers.has(provider.driver)) return provider;
    const commands = (items: readonly ServerProviderSlashCommand[]) => [
      ...items.filter((command) => command.name !== USAGE_LIMITS_COMMAND.name),
      USAGE_LIMITS_COMMAND,
    ];
    return {
      ...provider,
      slashCommands: commands(provider.slashCommands),
      ...(provider.workspaceSnapshots
        ? {
            workspaceSnapshots: provider.workspaceSnapshots.map((snapshot) => ({
              ...snapshot,
              slashCommands: commands(snapshot.slashCommands),
            })),
          }
        : {}),
    };
  });
}

/** The hubs an instance sends its requests through: those whose address is its endpoint. */
export function instanceHubs(
  provider: ServerProvider,
  sources: UsageLimitSourceSnapshots,
): UsageLimitSourceSnapshots {
  const endpoint = provider.auth.endpoint;
  return endpoint === undefined ? [] : sources.filter((source) => source.origin === endpoint);
}

/** The hub accounts that serve a model: those that list it, else every account of the driver. */
export function hubRoutes(
  sources: UsageLimitSourceSnapshots,
  driver: ServerProvider["driver"],
  model: string | null,
): (account: UsageLimitSourceAccount) => boolean {
  // Claude Code's 1M-context suffix is not part of the model id a hub routes.
  const full = model?.replace(/\[1m\]$/i, "");
  // The hub routes a thinking suffix such as "gpt-5.2(high)" by its base model when one lists it.
  const base = full?.replace(/\([^)]*\)$/, "");
  const lists = (id: string | undefined) =>
    sources.some((source) => source.accounts.some((account) => account.models?.includes(id ?? "")));
  const slug = lists(base) ? base : full;
  const listed = (account: UsageLimitSourceAccount) =>
    slug !== undefined && account.models?.includes(slug) === true;
  const serving = new Set(
    sources.flatMap((source) => source.accounts.filter(listed).map((account) => account.driver)),
  );
  // Model ids such as "opus" are aliases no hub lists, so no listing falls back to the driver.
  if (serving.size === 0)
    return (account) => account.driver === driver && account.models?.length !== 0;
  // An account whose model list was unreadable may serve the model too.
  return (account) =>
    account.models ? listed(account) : serving.has(account.driver) || account.driver === driver;
}

export function collectProviderUsageLimits(
  instanceId: ProviderInstanceId,
  providers: readonly ServerProvider[],
  sources: UsageLimitSourceSnapshots,
  now: number,
  model: string | null = null,
): UsageLimitsReport | null {
  const selected = providers.find((provider) => provider.instanceId === instanceId);
  if (!selected) return null;
  // Only an instance sent to a hub is known to reach the accounts that hub routes its model to.
  const hubs = instanceHubs(selected, sources);
  const routes =
    hubs.length > 0
      ? hubRoutes(hubs, selected.driver, model)
      : (account: UsageLimitSourceAccount) => account.driver === selected.driver;
  const shownHubs = hubs.length > 0 ? hubs : sources;
  const drivers = new Set(
    shownHubs.flatMap((source) => source.accounts.filter(routes).map((account) => account.driver)),
  );
  if (drivers.size === 0) drivers.add(selected.driver);
  if (![...drivers].some((driver) => hasProviderUsageLimits(driver, providers, sources))) {
    return null;
  }
  const resolveKey = accountKeyResolver([
    ...providers.filter((provider) => provider.enabled).map(nativeReport),
    ...sources.flatMap((source) => source.accounts),
  ]);
  // Behind a hub, a local login counts only when it is one of the accounts the hub routes to.
  const routedKeys =
    hubs.length > 0
      ? new Set(hubs.flatMap((source) => source.accounts.filter(routes).map(resolveKey)))
      : null;
  type NativeSnapshot = { provider: ServerProvider; limits: ServerProviderUsageLimits };
  const nativeByAccount = new Map<
    string,
    { usage: NativeSnapshot; credits: NativeSnapshot | null }
  >();
  for (const provider of providersWithLimits(providers)) {
    if (!drivers.has(provider.driver) || !provider.usageLimits) continue;
    const accountKey = resolveKey(nativeReport(provider));
    if (routedKeys && (accountKey === null || !routedKeys.has(accountKey))) continue;
    const snapshot = { provider, limits: provider.usageLimits };
    const key = accountKey ?? `instance:${provider.instanceId}`;
    const previous = nativeByAccount.get(key);
    const previousUsable = previous ? limitsNotice(previous.usage.limits) === null : false;
    const usable = limitsNotice(snapshot.limits) === null;
    const providerWins =
      !previous ||
      (usable && !previousUsable) ||
      (usable === previousUsable &&
        Date.parse(snapshot.limits.checkedAt) > Date.parse(previous.usage.limits.checkedAt));
    const previousCredit = previous?.credits;
    const credits =
      snapshot.limits.resetCredits &&
      (!previousCredit ||
        Date.parse(snapshot.limits.checkedAt) > Date.parse(previousCredit.limits.checkedAt))
        ? snapshot
        : (previousCredit ?? null);
    nativeByAccount.set(key, {
      usage: providerWins ? snapshot : previous.usage,
      credits,
    });
  }
  const native = [...nativeByAccount.values()];
  const nativeAccountKeys = new Set(
    native.flatMap(({ usage: { provider, limits } }) => {
      const key = resolveKey(nativeReport(provider));
      return key && limits.windows.length && !limits.unavailable ? [key] : [];
    }),
  );
  const accounts: Array<UsageLimitsReport["accounts"][number]> = [];
  const notices: string[] = [];
  for (const {
    usage: { provider, limits },
    credits,
  } of native) {
    const key = resolveKey(nativeReport(provider));
    // Only a hub this instance reaches may redeem a credit for its thread.
    const hubCredits = shownHubs
      .flatMap((source) => source.accounts.map((account) => ({ source, account })))
      .filter(
        ({ account }) =>
          key !== null &&
          resolveKey(account) === key &&
          account.usageLimits.resetCredits &&
          !limitsNotice(account.usageLimits),
      )
      .sort(
        (a, b) =>
          Date.parse(b.account.usageLimits.checkedAt) - Date.parse(a.account.usageLimits.checkedAt),
      )[0];
    const hubCreditId = hubCredits?.account.usageLimits.resetCredits?.nextCreditId;
    const showHubCredits =
      hubCredits &&
      (!credits ||
        Date.parse(hubCredits.account.usageLimits.checkedAt) >
          Date.parse(credits.limits.checkedAt));
    const shownCredits = showHubCredits
      ? hubCredits.account.usageLimits.resetCredits
      : credits?.limits.resetCredits;
    accounts.push({
      id: provider.instanceId,
      driver: provider.driver,
      label: `${provider.displayName?.trim() || String(provider.driver)} [${provider.instanceId}]`,
      ...(provider.auth.label ? { plan: provider.auth.label } : {}),
      instanceId: provider.instanceId,
      resetCreditInput:
        hubCreditId && hubCredits
          ? {
              sourceId: hubCredits.source.id,
              accountId: hubCredits.account.id,
              creditId: hubCreditId,
            }
          : { instanceId: credits?.provider.instanceId ?? provider.instanceId },
      ...(provider.displayName ? { displayName: provider.displayName } : {}),
      ...(provider.accentColor ? { accentColor: provider.accentColor } : {}),
      ...(provider.auth.email ? { email: provider.auth.email } : {}),
      limits: shownCredits ? { ...limits, resetCredits: shownCredits } : limits,
    });
  }
  for (const source of shownHubs) {
    const matching = source.accounts.filter(routes);
    for (const account of matching) {
      const key = resolveKey(account);
      if (key && nativeAccountKeys.has(key)) continue;
      accounts.push({
        id: `${source.id}:${account.id}`,
        driver: account.driver,
        label: `${source.label} · ${hubAccountName(account)}`,
        sourceLabel: "CLI Proxy",
        ...(account.usageLimits.resetCredits?.nextCreditId
          ? {
              resetCreditInput: {
                sourceId: source.id,
                accountId: account.id,
                creditId: account.usageLimits.resetCredits.nextCreditId,
              },
            }
          : {}),
        ...(account.plan ? { plan: account.plan } : {}),
        ...(account.email ? { email: account.email } : {}),
        limits: account.usageLimits,
      });
    }
    if (source.error && (matching.length > 0 || source.accounts.length === 0)) {
      notices.push(`${source.label}: ${source.error}`);
    }
  }
  return { createdAt: DateTime.formatIso(DateTime.makeUnsafe(now)), accounts, notices };
}
