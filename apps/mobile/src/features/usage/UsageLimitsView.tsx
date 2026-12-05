import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  AuthSettingsWriteScope,
  isProviderAvailable,
  ProviderDriverKind,
  type EnvironmentId,
  type ModelSelection,
  type ServerConfig,
  type ServerProvider,
  type ServerProviderUsageWindow,
} from "@t3tools/contracts";
import { apiGrantBar, apiGrantRows, type ApiGrantRow } from "@t3tools/shared/apiGrants";
import { modelSelectionsEqual, pickModelSelection } from "@t3tools/shared/model";
import {
  CHATGPT_USAGE_URL,
  capacityVerdict,
  codexAccountInitials,
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  collectSharedLogins,
  displayLimitWindows,
  geminiWeeklyCapacity,
  modelAccountRecommendationCapacity,
  paceRemainingPercent,
  providersWithLimits,
  remainingPercent,
  usagePaceWindow,
  usageTrackWidth,
  weeklyPlanCapacity,
  windowPace,
  type CapacityLimit,
  type LimitAccount,
  type LimitPool,
  type LimitPoolMember,
  type LimitPoolWindow,
  type LimitPresentations,
} from "@t3tools/shared/usageLimits";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  cursorUsageWindowDetails,
  formatDuration,
  formatResetsIn,
} from "@t3tools/shared/usageLimitsCopy";
import {
  collectUsageResetDeadlines,
  nextBankedResetExpiry,
  RESET_MINUTE,
  RESET_WARNING_WINDOW,
  upcomingBankedResetExpiry,
  upcomingGlobalReset,
  type UsageResetDeadline,
} from "@t3tools/shared/usageResetDeadlines";
import { AsyncResult } from "effect/reactivity";
import { msg, T, useGT, useMessages, Var } from "gt-react-native";
import { type ReactNode, useId, useState } from "react";
import { ThreadAccountSwapSheet } from "./ThreadAccountSwapSheet";
import { SONAM_CODEX_ACCOUNT } from "./threadAccountSwap";
import { Pressable, View } from "react-native";
import { Defs, Path, Pattern, Rect, Svg } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ProviderIcon } from "../../components/ProviderIcon";
import { RelativeTime } from "../../components/RelativeTime";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { Menu } from "../../components/ui/Menu";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { Sheet } from "../../components/ui/Sheet";
import * as Haptics from "../../lib/appHaptics";
import { cn } from "../../lib/cn";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import type { MessageResolver } from "../../i18n/messages";
import {
  resolveRecommendedModelPresets,
  withoutSpeed,
} from "../personal/presets/recommendedModelPresets";
import { modelPresetReadiness } from "../personal/playbooks/playbookLaunch";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { environmentPresentations } from "../../state/presentation";
import { serverEnvironment } from "../../state/server";
import { readEnvironmentScope, useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { usageProviderKind, useProviderColors } from "./usageProviders";

const ANTIGRAVITY_DRIVER = ProviderDriverKind.make("antigravity");
const CREDIT_GRANTS_URL = "https://platform.openai.com/settings/organization/billing/credit-grants";
const DAY = 24 * 60 * 60_000;

// Same keys as the Mac's Visible limits, so a hidden limit means the same thing on both.
const limitProviderKey = (driver: ServerProvider["driver"]) => `provider:${driver}`;
const limitAccountKey = (account: LimitAccount) => `account:${account.driver}:${account.key}`;
const limitWindowKey = (
  driver: ServerProvider["driver"],
  window: Pick<LimitPoolWindow, "kind" | "id">,
) => `window:${driver}:${window.kind}:${window.id}`;
const limitSourceKey = (sourceKey: string) => `source:${sourceKey}`;
type QuotaSource = ReturnType<typeof collectHttpQuotaSources>[number];
const quotaGroupKey = (source: QuotaSource, accountId: string) =>
  `${limitSourceKey(source.key)}:group:${accountId}`;
const quotaWindowKey = (source: QuotaSource, accountId: string, windowId: string) =>
  `${quotaGroupKey(source, accountId)}:window:${windowId}`;

interface VisibilityItem {
  readonly key: string;
  readonly label: string;
  readonly children?: readonly VisibilityItem[];
}

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
// Grant dates are calendar days, so read them in UTC.
const grantDate = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const limitDay = (at: number) =>
  new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });

/** "1:46 AM" today, "Thu 1:46 AM" within the week, "Dec 20" beyond. */
function limitWhen(iso: string, now: number): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const ahead = date.getTime() - now;
  // A weekday name is only unambiguous less than a week away.
  if (ahead >= 7 * DAY || ahead <= -6 * DAY) return limitDay(date.getTime());
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return date.toDateString() === new Date(now).toDateString()
    ? time
    : `${date.toLocaleDateString(undefined, { weekday: "short" })} ${time}`;
}

const PACE_ICON = {
  ahead: {
    icon: { ios: "chart.line.uptrend.xyaxis", android: "bolt" },
    label: msg("Ahead of pace: spending faster than the window elapses"),
  },
  on: {
    icon: { ios: "gauge.with.dots.needle.50percent", android: "bolt" },
    label: msg("On pace with the window"),
  },
  under: {
    icon: { ios: "chart.line.downtrend.xyaxis", android: "bolt" },
    label: msg("Under pace: headroom left for the rest of the window"),
  },
} as const;

function PaceIcon({ pace }: { readonly pace: keyof typeof PACE_ICON }) {
  const m = useMessages();
  return (
    <View accessible accessibilityRole="image" accessibilityLabel={m(PACE_ICON[pace].label)}>
      <SymbolView name={PACE_ICON[pace].icon} size={13} tintColorClassName="accent-icon-muted" />
    </View>
  );
}

/** A 24 pt bar with the even-pace tick in a gap cut from it, like the Mac's. */
function LimitBar({
  remaining,
  timeLeft,
  color,
  opacity = 0.35,
  refillPercent = 0,
  trackShare = 1,
  dashed = false,
  children,
}: {
  readonly remaining: number;
  readonly timeLeft: number | null;
  readonly color: string;
  readonly opacity?: number;
  readonly refillPercent?: number;
  readonly trackShare?: number;
  readonly dashed?: boolean;
  readonly children?: ReactNode;
}) {
  const [width, setWidth] = useState(0);
  const track = width * Math.max(0, Math.min(1, trackShare));
  const tickX =
    timeLeft === null || track < 6
      ? null
      : Math.min(Math.max((track * timeLeft) / 100, 3), track - 3);
  const fill = (
    <View className="absolute inset-0 rounded-md bg-subtle">
      <BarFill remaining={remaining} color={color} opacity={opacity} refill={refillPercent} />
    </View>
  );
  return (
    <View className="h-6 min-w-0" onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {dashed ? (
        <View className="h-6 rounded-md border border-dashed border-border" />
      ) : track > 0 ? (
        <View className="absolute top-0 bottom-0 left-0" style={{ width: track }}>
          <View className="absolute inset-0 overflow-hidden rounded-md">
            {tickX === null
              ? fill
              : (
                  [
                    [0, tickX - 3],
                    [tickX + 3, track],
                  ] as const
                ).map(([start, end]) => (
                  <View
                    key={start}
                    className="absolute top-0 bottom-0 overflow-hidden"
                    style={{ left: start, width: Math.max(0, end - start) }}
                  >
                    <View
                      className="absolute top-0 bottom-0"
                      style={{ left: -start, width: track }}
                    >
                      {fill}
                    </View>
                  </View>
                ))}
          </View>
          {tickX !== null ? (
            <View
              className="absolute top-0.5 bottom-0.5 w-0.5 rounded-full bg-foreground"
              style={{ left: tickX - 1 }}
            />
          ) : null}
        </View>
      ) : null}
      {children ? (
        <View className="absolute inset-0 flex-row items-center gap-1.5 px-2">{children}</View>
      ) : null}
    </View>
  );
}

/** The fill, and stripes for the part a pending refill restores. */
function BarFill({
  remaining,
  color,
  opacity,
  refill,
}: {
  readonly remaining: number;
  readonly color: string;
  readonly opacity: number;
  readonly refill: number;
}) {
  const patternId = useId().replace(/:/g, "");
  const [size, setSize] = useState({ width: 0, height: 0 });
  const stripes = remaining < 100 ? Math.min(100 - remaining, refill) : 0;
  return (
    <View
      pointerEvents="none"
      className="absolute inset-0"
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setSize((previous) =>
          previous.width === width && previous.height === height ? previous : { width, height },
        );
      }}
    >
      {size.width > 0 && size.height > 0 ? (
        <Svg width={size.width} height={size.height} accessible={false}>
          <Defs>
            <Pattern id={patternId} width={7} height={7} patternUnits="userSpaceOnUse">
              <Path d="M-1 1L1 -1M0 7L7 0M6 8L8 6" stroke={color} strokeWidth={1} opacity={0.2} />
            </Pattern>
          </Defs>
          {stripes > 0 ? (
            <Rect
              x={`${100 - stripes}%`}
              width={`${stripes}%`}
              height="100%"
              fill={`url(#${patternId})`}
            />
          ) : null}
          <Rect width={`${remaining}%`} height="100%" rx={6} fill={color} opacity={opacity} />
        </Svg>
      ) : null}
    </View>
  );
}

/** Timing under a bar: refill time and countdown on the left, anything else beside them. */
function BarMeta({
  when,
  countdown,
  children,
}: {
  readonly when: string | null;
  readonly countdown?: string | null;
  readonly children?: ReactNode;
}) {
  if (!when && !countdown && !children) return null;
  return (
    <View className="flex-row items-start gap-2">
      <View className="w-[104px]">
        {when ? <Text className="text-[11px] tabular-nums text-foreground">{when}</Text> : null}
        {countdown ? (
          <Text className="text-[11px] tabular-nums text-foreground-muted">{countdown}</Text>
        ) : null}
      </View>
      <View className="min-w-0 flex-1 flex-row flex-wrap items-center gap-1">{children}</View>
    </View>
  );
}

function WarningTag({
  icon,
  label,
}: {
  readonly icon: "ticket" | "alarm";
  readonly label: string;
}) {
  return (
    <View className="flex-row items-center gap-0.5 rounded-sm bg-warning px-1">
      <SymbolView name={icon} size={11} tintColorClassName="accent-warning-foreground" />
      <Text className="text-[11px] font-t3-medium tabular-nums text-warning-foreground">
        {label}
      </Text>
    </View>
  );
}

function LimitWindowRow({
  label,
  remaining,
  pace,
  detail,
  first = false,
  children,
}: {
  readonly label: string | null;
  readonly remaining: number | null;
  readonly pace?: keyof typeof PACE_ICON | null;
  readonly detail?: ReactNode;
  readonly first?: boolean;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  return (
    <View className={cn("gap-1 py-1.5", !first && "border-t border-border-subtle")}>
      <View className="flex-row flex-wrap items-center gap-x-2 gap-y-0.5">
        {label ? <Text className="text-xs font-t3-medium text-foreground">{label}</Text> : null}
        {remaining !== null ? (
          <Text className="text-xs font-t3-semibold tabular-nums text-foreground">
            {gt("{remaining}% left", { remaining })}
          </Text>
        ) : null}
        {pace ? <PaceIcon pace={pace} /> : null}
        {detail ? (
          <Text className="text-xs tabular-nums text-foreground-muted">{detail}</Text>
        ) : null}
      </View>
      {children}
    </View>
  );
}

function LimitServiceHeading({
  driver,
  label,
  checkedAt,
}: {
  readonly driver: ServerProvider["driver"];
  readonly label: string;
  readonly checkedAt?: string | undefined;
}) {
  return (
    <View className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1 pb-1.5">
      <View className="flex-row items-center gap-2">
        <ProviderIcon provider={driver} size={18} />
        <Text className="text-sm font-t3-medium text-foreground">{label}</Text>
      </View>
      {checkedAt ? (
        <Text className="text-xs text-foreground-muted">
          <T>
            Checked <RelativeTime timestamp={checkedAt} />
          </T>
        </Text>
      ) : null}
    </View>
  );
}

function accountLabel(account: LimitAccount, code: string | undefined) {
  return (
    account.displayName ??
    code ??
    (account.email
      ? `${account.email.split("@")[0]?.[0] ?? ""}${account.email.split("@")[1]?.[0] ?? ""}`.toUpperCase()
      : (providerClients.get(account.driver)?.label ?? account.driver))
  );
}

function useSegmentTimings(account: LimitAccount, window: LimitPoolMember["window"], now: number) {
  const m = useMessages();
  const gt = useGT();
  const expiry = upcomingBankedResetExpiry(account.limits.resetCredits, now);
  const globalReset =
    window.kind === "weekly"
      ? upcomingGlobalReset(account.limits.announcedWeeklyResetAt, window.resetsAt, now)
      : null;
  return {
    credits: account.limits.resetCredits?.availableCount ?? 0,
    firstExpiry: nextBankedResetExpiry(account.limits.resetCredits, now),
    refillIn: formatResetsIn(window, now, m, "refill"),
    expiryLabel:
      expiry === null
        ? null
        : gt("Reset expires in {duration}", { duration: formatDuration(expiry - now, m) }),
    globalLabel:
      globalReset === null
        ? null
        : gt("Global reset {when} · {duration} left", {
            when: new Date(globalReset).toLocaleString(undefined, {
              month: "short",
              day: "numeric",
              hour: "numeric",
              minute: "2-digit",
            }),
            duration: formatDuration(globalReset - now, m),
          }),
  };
}

function ExpiryTags(props: {
  readonly globalLabel: string | null;
  readonly expiryLabel: string | null;
}) {
  return (
    <>
      {props.globalLabel ? <WarningTag icon="alarm" label={props.globalLabel} /> : null}
      {props.expiryLabel ? <WarningTag icon="ticket" label={props.expiryLabel} /> : null}
    </>
  );
}

interface SegmentProps {
  readonly account: LimitAccount;
  readonly window: LimitPoolMember["window"];
  readonly refillPercent: number;
  readonly hasReset: boolean;
  readonly color: string;
  readonly now: number;
  readonly index: number;
  readonly showAccountName: boolean;
  readonly accountCode?: string | undefined;
  readonly trackShare: number;
  readonly onPress: () => void;
}

/** One account's allowance as its own bar, with its timing underneath. */
function StackedSegment(props: SegmentProps) {
  const { account, window, now } = props;
  const gt = useGT();
  const remaining = remainingPercent(window);
  const timeLeft = paceRemainingPercent(
    usagePaceWindow(account.driver, account.limits, window, now),
    now,
  );
  const timings = useSegmentTimings(account, window, now);
  const name = accountLabel(account, props.accountCode);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("{name}: {remaining}% left", { name, remaining })}
      accessibilityHint={gt("Show account details")}
      onPress={props.onPress}
      className="gap-0.5 active:opacity-70"
    >
      <LimitBar
        remaining={remaining}
        timeLeft={timeLeft}
        color={props.color}
        refillPercent={props.hasReset ? props.refillPercent : 0}
        trackShare={props.trackShare}
      >
        {props.showAccountName ? (
          <>
            <Text numberOfLines={1} className="shrink text-xs font-t3-medium text-foreground">
              {name}
            </Text>
            <Text className="text-xs font-t3-semibold tabular-nums text-foreground">
              {remaining}%
            </Text>
          </>
        ) : null}
      </LimitBar>
      <BarMeta
        when={window.resetsAt ? limitWhen(window.resetsAt, now) : null}
        countdown={timings.refillIn}
      >
        {timings.credits ? (
          <View className="flex-row items-center gap-1">
            <SymbolView name="ticket" size={11} tintColorClassName="accent-icon-muted" />
            <Text className="text-[11px] font-t3-semibold tabular-nums text-foreground">
              {timings.credits}
            </Text>
            {timings.firstExpiry !== null && timings.expiryLabel === null ? (
              <Text className="text-[11px] text-foreground-muted">
                {gt("first expires {date}", { date: limitDay(timings.firstExpiry) })}
              </Text>
            ) : null}
          </View>
        ) : null}
        <ExpiryTags globalLabel={timings.globalLabel} expiryLabel={timings.expiryLabel} />
      </BarMeta>
    </Pressable>
  );
}

/** A narrow side-by-side segment's legend row: number, account, share and timing. */
function LegendRow(props: SegmentProps) {
  const { account, window, now } = props;
  const remaining = remainingPercent(window);
  const timings = useSegmentTimings(account, window, now);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={props.onPress}
      className="min-h-8 flex-row flex-wrap items-center gap-1.5 active:opacity-70"
    >
      <View className="size-4 items-center justify-center rounded-sm">
        <View
          className="absolute inset-0 rounded-sm"
          style={{ backgroundColor: props.color, opacity: 0.35 }}
        />
        <Text className="text-[10px] font-t3-semibold tabular-nums text-foreground">
          {props.index}
        </Text>
      </View>
      <Text numberOfLines={1} className="shrink text-xs font-t3-medium text-foreground">
        {accountLabel(account, props.accountCode)}
      </Text>
      <Text className="text-xs font-t3-semibold tabular-nums text-foreground">{remaining}%</Text>
      <ExpiryTags globalLabel={timings.globalLabel} expiryLabel={timings.expiryLabel} />
      <View className="ms-auto flex-row items-center gap-1.5">
        {timings.refillIn ? (
          <Text className="text-[11px] tabular-nums text-foreground-muted">{timings.refillIn}</Text>
        ) : null}
        {timings.credits ? (
          <View className="flex-row items-center gap-0.5">
            <SymbolView name="ticket" size={11} tintColorClassName="accent-icon-muted" />
            <Text className="text-[11px] font-t3-semibold tabular-nums text-foreground">
              {timings.credits}
            </Text>
          </View>
        ) : null}
      </View>
    </Pressable>
  );
}

function PoolBar({
  pool,
  driver,
  maxWeeklyCapacity,
  color,
  now,
  accountCodes,
  environmentIds,
}: {
  readonly pool: LimitPoolWindow;
  readonly driver: ServerProvider["driver"];
  readonly maxWeeklyCapacity: number;
  readonly color: string;
  readonly now: number;
  readonly accountCodes?: ReadonlyMap<string, string> | undefined;
  readonly environmentIds: readonly string[] | null;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const restores = new Map(pool.resets.map((reset) => [reset.member.account.key, reset]));
  const stacked =
    accountCodes !== undefined ||
    pool.columns.length === 1 ||
    pool.members.some(({ account, window }) => weeklyPlanCapacity(account, window) > 0);
  const segments = pool.columns.flatMap((member, position) => {
    if (!member.window) return [];
    const props: SegmentProps = {
      account: member.account,
      window: member.window,
      refillPercent: member.refillPercent,
      hasReset: restores.has(member.account.key),
      color: normalizeProviderAccentColor(member.account.accentColor) ?? color,
      now,
      index: position + 1,
      showAccountName: pool.columns.length > 1 || accountCodes !== undefined,
      accountCode: member.account.displayName ? undefined : accountCodes?.get(member.account.key),
      trackShare:
        Number.parseFloat(
          usageTrackWidth(weeklyPlanCapacity(member.account, member.window), maxWeeklyCapacity),
        ) / 100,
      onPress: () =>
        navigation.navigate("SettingsUsageAccount", {
          accountKey: member.account.key,
          windowId: pool.id,
          windowKind: pool.kind,
          environmentIds,
        }),
    };
    return [props];
  });
  const zeroCaps = pool.columns.filter(
    (member) => !member.window && pool.kind === "monthly" && member.account.limits.zeroSpendCap,
  );
  void driver;
  if (stacked) {
    return (
      <View className="gap-1">
        {segments.map((segment) => (
          <StackedSegment key={segment.account.key} {...segment} />
        ))}
        {zeroCaps.map((member) => (
          <View
            key={member.account.key}
            className="h-6 items-center justify-center rounded-md border border-dashed border-border"
          >
            <Text className="text-[10px] text-foreground-muted">{gt("$0 cap")}</Text>
          </View>
        ))}
      </View>
    );
  }
  return (
    <View className="gap-1">
      <View className="flex-row gap-1">
        {pool.columns.map((member, position) => {
          const segment = segments.find((entry) => entry.account.key === member.account.key);
          return (
            <View key={member.account.key} className="min-w-0 flex-1">
              {segment ? (
                <Pressable onPress={segment.onPress} accessibilityRole="button">
                  <LimitBar
                    remaining={remainingPercent(segment.window)}
                    timeLeft={paceRemainingPercent(
                      usagePaceWindow(
                        segment.account.driver,
                        segment.account.limits,
                        segment.window,
                        now,
                      ),
                      now,
                    )}
                    color={segment.color}
                    refillPercent={segment.hasReset ? segment.refillPercent : 0}
                  >
                    <Text className="flex-1 text-center text-[10px] font-t3-semibold tabular-nums text-foreground">
                      {position + 1}
                    </Text>
                  </LimitBar>
                </Pressable>
              ) : pool.kind === "monthly" && member.account.limits.zeroSpendCap ? (
                <View className="h-6 items-center justify-center rounded-md border border-dashed border-border">
                  <Text className="text-[10px] text-foreground-muted">{gt("$0 cap")}</Text>
                </View>
              ) : null}
            </View>
          );
        })}
      </View>
      {segments.map((segment) => (
        <LegendRow key={segment.account.key} {...segment} />
      ))}
    </View>
  );
}

function PoolSection({
  pool,
  maxWeeklyCapacity,
  now,
  accountCodes,
  environmentIds,
}: {
  readonly pool: LimitPool;
  readonly maxWeeklyCapacity: number;
  readonly now: number;
  readonly accountCodes: ReadonlyMap<string, string>;
  readonly environmentIds: readonly string[] | null;
}) {
  const colors = useProviderColors();
  const m = useMessages();
  const color = colors[usageProviderKind(pool.driver) ?? "codex"];
  const label = providerClients.get(pool.driver)?.label ?? String(pool.driver);
  const separateAccounts = pool.driver === "codex";
  return (
    <View>
      <LimitServiceHeading
        driver={pool.driver}
        label={label}
        checkedAt={pool.accounts
          .map((account) => account.limits.checkedAt)
          .sort()
          .at(-1)}
      />
      {pool.windows.map((window) => {
        const details =
          pool.driver === "cursor" ? cursorUsageWindowDetails(window.id, pool, m) : undefined;
        const nextRefill = window.resets.find(
          (reset) => reset.at > now && reset.restoresPercent > 0,
        );
        return (
          <LimitWindowRow
            key={`${window.kind}:${window.id}`}
            label={details?.label ?? window.label}
            remaining={separateAccounts ? null : window.remainingPercent}
            pace={separateAccounts ? null : window.pace}
            detail={
              !separateAccounts && nextRefill && window.columns.length > 1 ? (
                <T context="usage limit refill">
                  ↻ +<Var>{nextRefill.restoresPercent}</Var>% in{" "}
                  <Var>{formatDuration(nextRefill.at - now, m)}</Var>
                </T>
              ) : null
            }
          >
            <PoolBar
              pool={window}
              driver={pool.driver}
              maxWeeklyCapacity={maxWeeklyCapacity}
              color={color}
              now={now}
              accountCodes={separateAccounts && accountCodes.size > 1 ? accountCodes : undefined}
              environmentIds={environmentIds}
            />
          </LimitWindowRow>
        );
      })}
    </View>
  );
}

function QuotaSourceSection({
  source,
  maxWeeklyCapacity,
  now,
}: {
  readonly source: QuotaSource & {
    readonly quotaAccounts: NonNullable<QuotaSource["quotaAccounts"]>;
  };
  readonly maxWeeklyCapacity: number;
  readonly now: number;
}) {
  const colors = useProviderColors();
  const m = useMessages();
  return (
    <View>
      <LimitServiceHeading
        driver={ANTIGRAVITY_DRIVER}
        label={source.label}
        checkedAt={source.checkedAt}
      />
      {source.quotaAccounts.map((account) => (
        <View key={account.id} className="border-t border-border-subtle pt-1.5 pb-0.5">
          <Text className="text-xs font-t3-medium text-foreground">{account.label}</Text>
          {account.windows.map((window, index) => (
            <LimitWindowRow
              key={window.id}
              first={index === 0}
              label={window.label}
              remaining={remainingPercent(window)}
            >
              <View className="gap-0.5">
                <LimitBar
                  remaining={remainingPercent(window)}
                  timeLeft={windowPace(window, now)}
                  color={colors.antigravity}
                  trackShare={
                    Number.parseFloat(
                      usageTrackWidth(
                        geminiWeeklyCapacity(source.kind, account.id, window.kind),
                        maxWeeklyCapacity,
                      ),
                    ) / 100
                  }
                />
                <BarMeta
                  when={window.resetsAt ? limitWhen(window.resetsAt, now) : null}
                  countdown={formatResetsIn(window, now, m, "refill")}
                />
              </View>
            </LimitWindowRow>
          ))}
        </View>
      ))}
    </View>
  );
}

function usageResetMessage(deadline: UsageResetDeadline, now: number, resolve: MessageResolver) {
  const minutes = Math.ceil((deadline.at - now) / RESET_MINUTE);
  if (deadline.kind === "expiry") {
    return resolve(msg("Banked reset expires in {minutes} min", { minutes }));
  }
  if (deadline.kind === "global") return resolve(msg("Global reset in {minutes} min", { minutes }));
  return resolve(msg("Quota refills in {minutes} min", { minutes }));
}

function Callout({
  tone,
  title,
  description,
}: {
  readonly tone: "info" | "warning" | "error";
  readonly title: string;
  readonly description?: string;
}) {
  return (
    <View
      accessible
      accessibilityRole="alert"
      className={cn(
        "flex-row items-start gap-2 rounded-xl border px-3.5 py-3",
        tone === "error"
          ? "border-danger-border bg-danger"
          : tone === "warning"
            ? "border-warning-border bg-warning"
            : "border-border-subtle bg-grouped-card",
      )}
    >
      <SymbolView
        name="exclamationmark.triangle"
        size={15}
        tintColorClassName={
          tone === "error"
            ? "accent-danger-foreground"
            : tone === "warning"
              ? "accent-warning-foreground"
              : "accent-icon-muted"
        }
      />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text
          className={cn(
            "text-sm font-t3-medium",
            tone === "error"
              ? "text-danger-foreground"
              : tone === "warning"
                ? "text-warning-foreground"
                : "text-foreground",
          )}
        >
          {title}
        </Text>
        {description ? <Text className="text-xs text-foreground-muted">{description}</Text> : null}
      </View>
    </View>
  );
}

function UsageResetWarnings({
  deadlines,
  now,
}: {
  readonly deadlines: readonly UsageResetDeadline[];
  readonly now: number;
}) {
  const m = useMessages();
  const upcoming = deadlines.filter(({ at }) => at > now && at - now <= RESET_WARNING_WINDOW);
  if (upcoming.length === 0) return null;
  return (
    <View className="gap-2">
      {upcoming.map((deadline) => (
        <Callout
          key={deadline.key}
          tone={
            deadline.kind === "refill"
              ? "info"
              : deadline.at - now <= 5 * RESET_MINUTE
                ? "error"
                : "warning"
          }
          title={usageResetMessage(deadline, now, m)}
          description={deadline.label}
        />
      ))}
    </View>
  );
}

function CapacitySummary({
  verdict,
  expiring,
  now,
}: {
  readonly verdict: ReturnType<typeof capacityVerdict>;
  readonly expiring: readonly string[];
  readonly now: number;
}) {
  const m = useMessages();
  const gt = useGT();
  if (!verdict.spare.length && !verdict.watch.length && !expiring.length) return null;
  const describe = (limits: typeof verdict.spare) =>
    limits.map((limit) => (
      <Text key={limit.key} className="max-w-full text-xs text-foreground">
        {limit.label}{" "}
        <Text className="text-xs tabular-nums text-foreground-muted">
          {limit.spare !== null && limit.spare > 0
            ? gt("{percent}% spare", { percent: limit.spare })
            : gt("{remaining}% left", { remaining: limit.remaining })}
          {limit.window.resetsAt ? ` ${formatResetsIn(limit.window, now, m, "in") ?? ""}` : ""}
        </Text>
      </Text>
    ));
  // Wraps like the Mac: the items drop under the label when they don't fit beside it.
  const row = (label: string, tone: string, items: ReactNode) => (
    <View className="flex-row flex-wrap items-baseline gap-x-4 gap-y-1">
      <Text className={cn("min-w-24 text-sm font-t3-medium", tone)}>{label}</Text>
      {items}
    </View>
  );

  return (
    <View className="gap-1.5 rounded-lg border border-border-subtle px-3 py-2">
      {verdict.spare.length
        ? row(gt("Spare to use"), "text-adaptive-emerald-700-300", describe(verdict.spare))
        : null}
      {expiring.length
        ? row(
            gt("Expiring soon"),
            "text-warning-foreground",
            expiring.map((item) => (
              <Text key={item} className="max-w-full text-xs text-foreground">
                {item}
              </Text>
            )),
          )
        : null}
      {verdict.watch.length
        ? row(gt("Watch"), "text-warning-foreground", describe(verdict.watch))
        : null}
    </View>
  );
}

function GrantRow({
  grant,
  largestUsd,
  now,
}: {
  readonly grant: ApiGrantRow;
  readonly largestUsd: number;
  readonly now: number;
}) {
  const gt = useGT();
  const { label, remainingUsd, totalUsd, endsAt, checkedAt, stale, projection } = grant;
  const { remaining, timeLeft, trackShare, daysLeft } = apiGrantBar(grant, largestUsd, now);
  return (
    <View className="gap-1 border-t border-border-subtle py-1.5">
      <View className="flex-row flex-wrap items-center gap-x-2">
        <Text className="text-xs font-t3-medium text-foreground">{label}</Text>
        <Text className="text-xs font-t3-semibold tabular-nums text-foreground">
          {remainingUsd === null
            ? gt("Balance unverified")
            : gt("{amount} left", { amount: dollars.format(remainingUsd) })}
        </Text>
      </View>
      <View
        accessible
        accessibilityRole="progressbar"
        accessibilityLabel={gt("{label} API credit remaining", { label })}
        accessibilityValue={remaining === null ? undefined : { min: 0, max: 100, now: remaining }}
        className="gap-0.5"
      >
        <LimitBar
          remaining={remaining ?? 0}
          timeLeft={timeLeft}
          color="#22c55e"
          opacity={0.5}
          trackShare={trackShare ?? 1}
          dashed={remaining === null}
        />
        <BarMeta
          when={endsAt === null ? null : gt("Ends {date}", { date: grantDate.format(endsAt) })}
          countdown={
            daysLeft === null
              ? null
              : daysLeft > 0
                ? gt("{days, plural, one {{days} day left} other {{days} days left}}", {
                    days: daysLeft,
                  })
                : gt("Ended")
          }
        >
          <View className="gap-0.5">
            {totalUsd !== null ? (
              <Text className="text-[11px] text-foreground-muted">
                {gt("of {amount}", { amount: dollars.format(totalUsd) })}
              </Text>
            ) : null}
            {checkedAt !== null ? (
              <Text
                className={cn(
                  "text-[11px]",
                  stale ? "font-t3-medium text-warning-foreground" : "text-foreground-muted",
                )}
              >
                {gt("As of {when}", { when: limitWhen(new Date(checkedAt).toISOString(), now) })}
              </Text>
            ) : null}
          </View>
        </BarMeta>
      </View>
      {projection ? (
        <Text className="text-xs font-t3-medium text-warning-foreground">
          {gt(
            "Behind pace: about {unused} will go unused at {rate} a day. Using it all takes {needed} a day.",
            {
              unused: dollars.format(projection.unusedUsd),
              rate: dollars.format(projection.perDayUsd),
              needed: dollars.format(projection.neededPerDayUsd),
            },
          )}
        </Text>
      ) : null}
    </View>
  );
}

function UsageApiGrants({
  grants,
  now,
}: {
  readonly grants: readonly ApiGrantRow[];
  readonly now: number;
}) {
  const gt = useGT();
  const largestUsd = Math.max(0, ...grants.map((grant) => grant.totalUsd ?? 0));
  return (
    <View accessibilityLabel={gt("ChatGPT Pro API credits")}>
      <View className="flex-row flex-wrap items-center justify-between gap-2 pb-1.5">
        <Text className="text-sm font-t3-medium text-foreground">
          <T>ChatGPT Pro API credits</T>
        </Text>
        <Pressable
          accessibilityRole="link"
          className="min-h-8 justify-center active:opacity-60"
          onPress={() => void tryOpenExternalUrl(CREDIT_GRANTS_URL)}
        >
          <Text className="text-xs text-foreground-muted">
            <T>Open Credit grants</T>
          </Text>
        </Pressable>
      </View>
      {grants.map((grant) => (
        <GrantRow key={grant.id} grant={grant} largestUsd={largestUsd} now={now} />
      ))}
    </View>
  );
}

function pickableProviders(config: ServerConfig) {
  return config.providers.filter(
    (provider) =>
      provider.enabled &&
      provider.installed &&
      provider.auth.status !== "unauthenticated" &&
      isProviderAvailable(provider) &&
      provider.models.length > 0,
  );
}

/** Mac's Recommended by capacity: accounts with the most spare quota for the default's model. */
function capacityRecommendations(
  config: ServerConfig,
  visible: ReadonlySet<string>,
  selection: ModelSelection | null,
  now: number,
) {
  const hidden = (provider: ServerProvider, slug: string) =>
    config.settings.providerModelPreferences?.[provider.instanceId]?.hiddenModels.includes(slug) ===
    true;
  return pickableProviders(config)
    .flatMap((provider) => {
      if (!visible.has(provider.instanceId)) return [];
      // Keep the current default's model when this account can run it. Otherwise use a catalog model.
      const models = provider.models.filter((model) => !hidden(provider, model.slug));
      const model =
        models.find(({ slug }) => slug === selection?.model) ??
        models.find(({ isCustom }) => !isCustom);
      if (!model) return [];
      const capacity = modelAccountRecommendationCapacity(provider, model.slug, now);
      if (!capacity || capacity.spendable === null || capacity.spendable < 0) return [];
      return [
        {
          provider,
          model,
          spendable: capacity.spendable,
          points: capacity.points ?? 0,
          resetPriority: capacity.resetPriority,
        },
      ];
    })
    .sort((a, b) => Number(b.resetPriority) - Number(a.resetPriority) || b.points - a.points)
    .slice(0, 3);
}

function RecommendedByCapacity({
  recommendations,
  now,
  disabled,
  onPick,
}: {
  readonly recommendations: ReturnType<typeof capacityRecommendations>;
  readonly now: number;
  readonly disabled: boolean;
  readonly onPick: (entry: ReturnType<typeof capacityRecommendations>[number]) => void;
}) {
  const gt = useGT();
  const top = recommendations[0];
  if (!top) return null;
  const weekly = top.provider.usageLimits?.windows.find(
    (window) => window.kind === "weekly" && !window.modelIds,
  );
  const name = top.provider.displayName ?? top.provider.instanceId;
  return (
    <View className="gap-1.5">
      <Text className="text-xs text-foreground-muted">
        <T>Recommended by capacity</T>
        {top.resetPriority ? (
          <>
            {" · "}
            <T>Upcoming reset</T>
          </>
        ) : null}
        {weekly?.resetsAt && Date.parse(weekly.resetsAt) > now
          ? ` · ${gt("{name} refills {when}", { name, when: limitWhen(weekly.resetsAt, now) })}`
          : null}
      </Text>
      <View className="flex-row flex-wrap gap-2">
        {recommendations.map((entry, index) => (
          <Pressable
            key={entry.provider.instanceId}
            accessibilityRole="button"
            disabled={disabled}
            onPress={() => onPick(entry)}
            className={cn(
              "min-h-9 flex-row items-center gap-1.5 rounded-lg px-3 active:opacity-70 disabled:opacity-50",
              index === 0 ? "bg-subtle-strong" : "border border-border",
            )}
          >
            <Text className="text-sm text-foreground">
              {entry.provider.displayName ?? entry.provider.instanceId} · {entry.model.name}
            </Text>
            <Text className="text-xs text-foreground-muted">
              {entry.spendable > 0
                ? gt("{percent}% spare", { percent: entry.spendable })
                : gt("On pace")}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

function NewThreadDefault({
  config,
  environmentLabel,
  now,
  disabled,
  onChange,
}: {
  readonly config: ServerConfig;
  readonly environmentLabel: string | undefined;
  readonly now: number;
  readonly disabled: boolean;
  readonly onChange: (selection: ModelSelection | null) => void;
}) {
  const gt = useGT();
  const automatic = gt("Automatic", { $context: "automatic default model selection" });
  const presets = config.settings.modelPresets ?? [];
  const current = config.settings.defaultModelSelection ?? null;
  const selected =
    current === null
      ? undefined
      : presets.find((preset) =>
          modelSelectionsEqual(withoutSpeed(preset.modelSelection), withoutSpeed(current)),
        );
  const describe = (selection: ModelSelection) => {
    const provider = config.providers.find(
      (candidate) => candidate.instanceId === selection.instanceId,
    );
    const model = provider?.models.find((candidate) => candidate.slug === selection.model);
    return gt("{account} · {model}", {
      account: provider?.displayName ?? selection.instanceId,
      model: model?.name ?? selection.model,
    });
  };
  const automaticSelection =
    current === null
      ? (resolveRecommendedModelPresets(config, null, null, now).find(({ mode }) => mode === "work")
          ?.selection ?? null)
      : null;
  const value = current === null ? automatic : (selected?.name ?? describe(current));
  return (
    <View className="gap-2 border-t border-border-subtle pt-3">
      <View className="flex-row flex-wrap items-baseline gap-x-2">
        <Text className="text-sm font-t3-medium text-foreground">
          <T>New-thread default</T>
        </Text>
        {environmentLabel ? (
          <Text className="text-xs text-foreground-muted">{environmentLabel}</Text>
        ) : null}
      </View>
      <View className="overflow-hidden rounded-[14px] border-continuous bg-grouped-card px-3.5">
        <Menu
          accessibilityRole="button"
          accessibilityLabel={gt("New-thread default, {value}", { value })}
          actions={[
            { id: "automatic", title: automatic, state: current === null ? "on" : "off" },
            ...presets.map((preset) => {
              const readiness = modelPresetReadiness(config, preset, null);
              return {
                id: `preset:${preset.id}`,
                title: preset.name,
                subtitle: readiness.reason ?? readiness.summary,
                state: selected?.id === preset.id ? ("on" as const) : ("off" as const),
                attributes: { disabled: disabled || !readiness.ready },
              };
            }),
          ]}
          onPressAction={({ nativeEvent }) => {
            if (disabled) return;
            if (nativeEvent.event === "automatic") {
              onChange(null);
              return;
            }
            const preset = presets.find(
              (candidate) => `preset:${candidate.id}` === nativeEvent.event,
            );
            if (preset && modelPresetReadiness(config, preset, null).ready) {
              onChange(preset.modelSelection);
            }
          }}
        >
          <ListRowLayout
            label={value}
            description={
              current !== null && selected
                ? describe(current)
                : automaticSelection
                  ? describe(automaticSelection)
                  : undefined
            }
            accessory={
              <SymbolView name="chevron.down" size={14} tintColorClassName="accent-chevron" />
            }
          />
        </Menu>
      </View>
    </View>
  );
}

function VisibleLimitsSheet({
  options,
  hidden,
  onChange,
  onClose,
}: {
  readonly options: readonly VisibilityItem[];
  readonly hidden: ReadonlySet<string>;
  readonly onChange: (keys: readonly string[]) => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const toggle = (key: string) => {
    void Haptics.selectionAsync();
    onChange(hidden.has(key) ? [...hidden].filter((entry) => entry !== key) : [...hidden, key]);
  };
  const rows = (items: readonly VisibilityItem[], depth: number, ancestorVisible: boolean) =>
    items.flatMap((item): ReactNode[] => [
      <View
        key={item.key}
        className="border-t border-border-subtle pe-3.5"
        style={{ paddingStart: 14 + depth * 16 }}
      >
        <ListToggleRow
          label={item.label}
          value={!hidden.has(item.key)}
          disabled={!ancestorVisible}
          onValueChange={() => toggle(item.key)}
        />
      </View>,
      ...rows(item.children ?? [], depth + 1, ancestorVisible && !hidden.has(item.key)),
    ]);
  return (
    <Sheet title={gt("Visible limits")} onClose={onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-4 px-5 pt-3"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 24 }}
      >
        <Button
          label={gt("Show all limits")}
          tone="secondary"
          disabled={hidden.size === 0}
          onPress={() => onChange([])}
        />
        {options.map((option) => (
          <View
            key={option.key}
            className="-mt-px overflow-hidden rounded-[18px] border-continuous bg-grouped-card"
          >
            {rows([option], 0, true)}
          </View>
        ))}
      </ScrollView>
    </Sheet>
  );
}

function filterLimitPresentations<P extends LimitPresentations>(
  presentations: P,
  driverVisible: (driver: ServerProvider["driver"]) => boolean,
  sourceVisible: (environmentId: EnvironmentId, sourceId: string, kind: string) => boolean,
): P {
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
  ) as unknown as P;
}

/** Usage → Limits, laid out as the Mac page is at phone width. */
export function UsageLimitsSection({
  now,
  failedLabels,
  selectedEnvironmentIds,
  customizeOpen,
  onOpenCustomize,
  onCloseCustomize,
}: {
  readonly now: number;
  readonly failedLabels: readonly string[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly customizeOpen: boolean;
  readonly onOpenCustomize: () => void;
  readonly onCloseCustomize: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const allPresentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const hiddenList = AsyncResult.isSuccess(preferences)
    ? preferences.value.hiddenUsageLimitKeys
    : undefined;
  const hidden = new Set(hiddenList ?? []);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const setHidden = (keys: readonly string[]) =>
    void savePreferences({ hiddenUsageLimitKeys: [...keys] });
  const updateSettings = useAtomCommand(serverEnvironment.updateSettings, {
    label: "new-thread default update",
    reportFailure: true,
  });

  const presentations =
    selectedEnvironmentIds === null
      ? allPresentations
      : new Map([...allPresentations].filter(([id]) => selectedEnvironmentIds.has(id)));
  const [defaultEnvironmentId, defaultEnvironment] =
    [...presentations].find(
      ([, presentation]) =>
        presentation.serverConfig && presentation.connection.phase === "connected",
    ) ??
    [...presentations].find(([, presentation]) => presentation.serverConfig) ??
    [];
  const defaultConfig = defaultEnvironment?.serverConfig ?? null;
  const [swapEnvironment, setSwapEnvironment] = useState<{
    readonly environmentId: EnvironmentId;
    readonly from: string;
  } | null>(null);
  // As on the Mac, threads move between accounts from Usage; Sonam's Codex is the usual source.
  const swapEnvironments = [...presentations].flatMap(([environmentId, presentation]) => {
    const providers = presentation.serverConfig?.providers ?? [];
    if (presentation.connection.phase !== "connected" || providers.length < 2) return [];
    return [
      {
        environmentId,
        label: presentation.entry.target.label,
        from: providers.some(({ instanceId }) => instanceId === SONAM_CODEX_ACCOUNT)
          ? SONAM_CODEX_ACCOUNT
          : "",
      },
    ];
  });
  const canWriteDefault = useEnvironmentScope(defaultEnvironmentId ?? null, AuthSettingsWriteScope);
  const environmentIds = selectedEnvironmentIds === null ? null : [...selectedEnvironmentIds];

  const rawAccounts = collectLimitAccounts(presentations);
  const rawPools = collectLimitPools(rawAccounts, now);
  const rawQuota = collectHttpQuotaSources(presentations);
  const accountCodes = codexAccountInitials(
    rawAccounts.filter((account) => account.driver === "codex"),
  );

  const options = new Map<string, VisibilityItem>();
  for (const { serverConfig } of presentations.values()) {
    for (const { driver } of providersWithLimits(serverConfig?.providers ?? [])) {
      const key = limitProviderKey(driver);
      options.set(key, { key, label: providerClients.get(driver)?.label ?? driver });
    }
  }
  for (const pool of rawPools) {
    const key = limitProviderKey(pool.driver);
    options.set(key, {
      key,
      label: providerClients.get(pool.driver)?.label ?? pool.driver,
      children: [
        ...(pool.accounts.length < 2 && !hidden.has(limitAccountKey(pool.accounts[0]!))
          ? []
          : pool.accounts.map((account) => ({
              key: limitAccountKey(account),
              label:
                account.displayName ??
                accountCodes.get(account.key) ??
                options.get(key)?.label ??
                pool.driver,
            }))),
        ...displayLimitWindows(pool).map((window) => ({
          key: limitWindowKey(pool.driver, window),
          label:
            pool.driver === "cursor"
              ? (cursorUsageWindowDetails(window.id, pool, m)?.label ?? window.label)
              : window.label,
        })),
      ],
    });
  }
  for (const source of rawQuota) {
    const sourceKey = limitSourceKey(source.key);
    const quotaOption = {
      key: sourceKey,
      label: source.label,
      children: (source.quotaAccounts ?? []).map((account) => ({
        key: quotaGroupKey(source, account.id),
        label: account.label,
        children: account.windows.map((window) => ({
          key: quotaWindowKey(source, account.id, window.id),
          label: window.label,
        })),
      })),
    };
    if (source.kind === "agy") {
      const key = limitProviderKey(ANTIGRAVITY_DRIVER);
      const current = options.get(key);
      options.set(key, {
        key,
        label: current?.label ?? "Antigravity",
        children: [
          ...(current?.children ?? []),
          source.label === "Antigravity" ? { ...quotaOption, label: gt("Models") } : quotaOption,
        ],
      });
    } else {
      options.set(sourceKey, quotaOption);
    }
  }

  const visiblePresentations =
    hidden.size === 0
      ? presentations
      : filterLimitPresentations(
          presentations,
          (driver) => !hidden.has(limitProviderKey(driver)),
          (environmentId, sourceId, kind) =>
            !hidden.has(limitSourceKey(`${environmentId}:${sourceId}`)) &&
            (kind !== "agy" || !hidden.has("provider:antigravity")),
        );
  const visibleAccounts = rawAccounts.filter(
    (account) =>
      !hidden.has(limitProviderKey(account.driver)) && !hidden.has(limitAccountKey(account)),
  );
  const pools = (
    visibleAccounts.length === rawAccounts.length
      ? rawPools
      : collectLimitPools(visibleAccounts, now)
  )
    .map((pool) => ({
      ...pool,
      windows: displayLimitWindows(pool).filter(
        (window) => !hidden.has(limitWindowKey(pool.driver, window)),
      ),
    }))
    .filter((pool) => pool.windows.length > 0);
  const quotaSources = (
    visiblePresentations === presentations
      ? rawQuota
      : collectHttpQuotaSources(visiblePresentations)
  ).flatMap((source) => {
    const quotaAccounts = (source.quotaAccounts ?? []).flatMap((account) => {
      if (hidden.has(quotaGroupKey(source, account.id))) return [];
      const windows = account.windows.filter(
        (window) => !hidden.has(quotaWindowKey(source, account.id, window.id)),
      );
      return windows.length ? [{ ...account, windows }] : [];
    });
    return quotaAccounts.length ? [{ ...source, quotaAccounts }] : [];
  });
  const maxWeeklyCapacity = Math.max(
    0,
    ...pools.flatMap((pool) =>
      pool.windows.flatMap((window) =>
        window.members.map((member) => weeklyPlanCapacity(member.account, member.window)),
      ),
    ),
  );
  const notices = collectLimitNotices(visiblePresentations, m);
  const externalLinks = collectExternalUsageLinks(visiblePresentations, m);

  const capacity = new Map<string, CapacityLimit>();
  for (const pool of pools) {
    const provider = providerClients.get(pool.driver)?.label ?? pool.driver;
    for (const window of pool.windows) {
      for (const { account, window: allowance } of window.members) {
        const key =
          pool.driver === "codex" ? limitAccountKey(account) : limitWindowKey(pool.driver, window);
        const existing = capacity.get(key);
        if (existing && (allowance.kind !== "weekly" || existing.window.kind === "weekly"))
          continue;
        capacity.set(key, {
          key,
          label:
            pool.driver === "codex"
              ? `${provider} ${account.displayName ?? accountCodes.get(account.key) ?? ""}`.trim()
              : `${provider} · ${window.label}`,
          window: usagePaceWindow(account.driver, account.limits, allowance, now),
        });
      }
    }
  }
  for (const source of quotaSources) {
    for (const account of source.quotaAccounts) {
      const window =
        account.windows.find((candidate) => candidate.kind === "weekly") ?? account.windows[0];
      if (window) {
        const key = quotaGroupKey(source, account.id);
        capacity.set(key, { key, label: account.label, window });
      }
    }
  }
  const verdict = capacityVerdict([...capacity.values()], now);

  // The host keeps the API grant balances; an older host without them shows no grant rows.
  const grantSnapshots = defaultConfig?.settings.apiGrantSnapshots;
  const grants =
    grantSnapshots === undefined || grantSnapshots === null
      ? []
      : apiGrantRows(grantSnapshots, now);
  const codexHidden = hidden.has(limitProviderKey(ProviderDriverKind.make("codex")));
  const expiringCredits = grants.flatMap(({ label, remainingUsd, endsAt, projection }) => {
    if (!remainingUsd || endsAt === null || endsAt <= now) return [];
    // Grant ends are calendar days; noon keeps the day in any timezone.
    const date = limitDay(endsAt + 12 * 3_600_000);
    // Credit on course to lapse is listed however far off its end is.
    if (projection) {
      return [
        gt("{label} API credit: about {amount} will go unused on {date}", {
          label,
          amount: `$${projection.unusedUsd.toFixed(0)}`,
          date,
        }),
      ];
    }
    if (endsAt - now > 7 * DAY) return [];
    return [
      gt("{label} API credit {amount}, ends {date}", {
        label,
        amount: `$${remainingUsd.toFixed(2)}`,
        date,
      }),
    ];
  });
  const expiringResets = visibleAccounts.flatMap((account) => {
    const at = upcomingBankedResetExpiry(account.limits.resetCredits, now);
    const name =
      account.displayName ?? providerClients.get(account.driver)?.label ?? account.driver;
    return at === null ? [] : [gt("{name} banked reset, {date}", { name, date: limitDay(at) })];
  });

  const defaultSelection = defaultConfig?.settings.defaultModelSelection ?? null;
  const recommendations = defaultConfig
    ? capacityRecommendations(
        defaultConfig,
        new Set(
          (visiblePresentations.get(defaultEnvironmentId!)?.serverConfig?.providers ?? []).map(
            (provider) => provider.instanceId,
          ),
        ),
        defaultSelection ??
          resolveRecommendedModelPresets(defaultConfig, null, null, now).find(
            ({ mode }) => mode === "work",
          )?.selection ??
          null,
        now,
      )
    : [];
  const saveDefault = (selection: ModelSelection | null) => {
    if (
      !defaultEnvironmentId ||
      !readEnvironmentScope(defaultEnvironmentId, AuthSettingsWriteScope)
    )
      return;
    void updateSettings({
      environmentId: defaultEnvironmentId,
      input: { patch: { defaultModelSelection: selection } },
    });
  };
  const pickRecommendation = (entry: (typeof recommendations)[number]) => {
    const next = pickModelSelection(defaultSelection, entry.provider.instanceId, entry.model.slug);
    const label = `${entry.provider.displayName ?? entry.provider.instanceId} · ${entry.model.name}`;
    Dialog.alert(gt("Save as the new-thread default?"), label, [
      { text: gt("Cancel"), style: "cancel" },
      { text: gt("Save default"), onPress: () => saveDefault(next) },
    ]);
  };

  return (
    <View className="gap-4">
      {recommendations.length > 0 ? (
        <RecommendedByCapacity
          recommendations={recommendations}
          now={now}
          disabled={!canWriteDefault}
          onPick={pickRecommendation}
        />
      ) : null}
      <UsageResetWarnings
        now={now}
        deadlines={collectUsageResetDeadlines(
          visibleAccounts,
          quotaSources,
          (driver) => providerClients.get(driver)?.label ?? driver,
          (account, window) => !hidden.has(limitWindowKey(account.driver, window)),
        )}
      />
      {collectSharedLogins(presentations).map((login) => (
        <Callout
          key={login.key}
          tone="warning"
          title={gt(
            "{names} are signed into the same account on {environment}, so their limits show as one row.",
            { names: login.names.join(", "), environment: login.environmentLabel },
          )}
        />
      ))}
      <CapacitySummary
        verdict={defaultConfig ? { ...verdict, spare: [] } : verdict}
        expiring={[...(codexHidden ? [] : expiringCredits), ...expiringResets]}
        now={now}
      />
      {pools.length === 0 &&
      notices.length === 0 &&
      externalLinks.length === 0 &&
      quotaSources.length === 0 ? (
        <Text className="text-sm text-foreground-muted">
          {presentations.size === 0
            ? gt("Select an environment to see limits.")
            : hidden.size > 0 && options.size > 0
              ? gt("No limits are visible. Use Visible limits to show them.")
              : gt("No provider on the selected environments reports subscription limits.")}
        </Text>
      ) : null}
      {quotaSources.map((source) => (
        <QuotaSourceSection
          key={source.key}
          source={source}
          maxWeeklyCapacity={maxWeeklyCapacity}
          now={now}
        />
      ))}
      {pools.map((pool) => (
        <PoolSection
          key={pool.driver}
          pool={pool}
          maxWeeklyCapacity={maxWeeklyCapacity}
          now={now}
          accountCodes={accountCodes}
          environmentIds={environmentIds}
        />
      ))}
      {externalLinks.map((link) => (
        <View
          key={link.url}
          className="flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-border-subtle pt-2"
        >
          <View className="min-w-0 flex-1 flex-row items-center gap-3">
            {link.url === CHATGPT_USAGE_URL ? <ProviderIcon provider="codex" size={18} /> : null}
            <View className="min-w-0 flex-1 gap-1">
              <Text className="text-sm font-t3-medium text-foreground">{link.label}</Text>
              <Text className="text-xs text-foreground-muted">{link.accounts.join(", ")}</Text>
              {link.url === CHATGPT_USAGE_URL ? (
                <Text className="text-xs text-foreground-muted">
                  <T>View usage in ChatGPT with your connected account.</T>
                </Text>
              ) : link.message ? (
                <Text className="text-xs text-foreground-muted">{link.message}</Text>
              ) : null}
            </View>
          </View>
          <Pressable
            accessibilityRole="link"
            className="min-h-9 justify-center active:opacity-60"
            onPress={() => void tryOpenExternalUrl(link.url)}
          >
            <Text className="text-xs text-foreground-muted">
              <T>Manage usage</T> ↗
            </Text>
          </Pressable>
        </View>
      ))}
      {notices.length > 0 || failedLabels.length > 0 ? (
        <Callout
          tone="warning"
          title={[
            ...notices,
            ...(failedLabels.length > 0
              ? [
                  gt("{environments} could not refresh limits. Showing the last known values.", {
                    environments: failedLabels.join(", "),
                  }),
                ]
              : []),
          ].join("\n")}
        />
      ) : null}
      {options.size > 0 ? (
        <View className="flex-row justify-end">
          <Pressable
            accessibilityRole="button"
            onPress={onOpenCustomize}
            className="min-h-9 flex-row items-center gap-1.5 rounded-lg border border-border px-3 active:opacity-70"
          >
            <SymbolView
              name="slider.horizontal.3"
              size={14}
              tintColorClassName="accent-icon-muted"
            />
            <Text className="text-sm text-foreground">{gt("Visible limits")}</Text>
          </Pressable>
        </View>
      ) : null}
      {grants.length > 0 && !codexHidden ? <UsageApiGrants grants={grants} now={now} /> : null}
      {swapEnvironments.length > 0 ? (
        <View className="flex-row flex-wrap gap-2">
          {swapEnvironments.map((environment) => (
            <Pressable
              key={environment.environmentId}
              accessibilityRole="button"
              onPress={() =>
                setSwapEnvironment({
                  environmentId: environment.environmentId,
                  from: environment.from,
                })
              }
              className="min-h-9 flex-row items-center gap-1.5 rounded-lg border border-border px-3 active:opacity-70"
            >
              <SymbolView
                name="arrow.left.arrow.right"
                size={14}
                tintColorClassName="accent-icon-muted"
              />
              <Text className="text-sm text-foreground">
                {swapEnvironments.length > 1
                  ? gt("Swap thread accounts · {environment}", {
                      environment: environment.label,
                    })
                  : gt("Swap thread accounts")}
              </Text>
            </Pressable>
          ))}
        </View>
      ) : null}
      {defaultConfig ? (
        <NewThreadDefault
          config={defaultConfig}
          environmentLabel={
            presentations.size > 1 ? defaultEnvironment?.entry.target.label : undefined
          }
          now={now}
          disabled={!canWriteDefault}
          onChange={saveDefault}
        />
      ) : null}
      {swapEnvironment ? (
        <ThreadAccountSwapSheet
          key={swapEnvironment.environmentId}
          environmentId={swapEnvironment.environmentId}
          initialFrom={swapEnvironment.from}
          onClose={() => setSwapEnvironment(null)}
        />
      ) : null}
      {customizeOpen ? (
        <VisibleLimitsSheet
          options={[...options.values()]}
          hidden={hidden}
          onChange={setHidden}
          onClose={onCloseCustomize}
        />
      ) : null}
    </View>
  );
}

export type { ServerProviderUsageWindow };
