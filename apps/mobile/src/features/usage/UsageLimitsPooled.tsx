import { useAtomValue } from "@effect/atom-react";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { EnvironmentId, type ServerProviderUsageWindow } from "@t3tools/contracts";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { normalizeProviderAccentColor } from "@t3tools/client-runtime/state/provider-instance-display";
import {
  collectHttpQuotaSources,
  collectLimitAccounts,
  collectLimitPools,
  displayLimitWindows,
  paceRemainingPercent,
  usagePaceWindow as providerPaceWindow,
  remainingPercent,
  geminiWeeklyCapacity,
  weeklyPlanCapacity,
  usageTrackWidth,
  type LimitAccount,
  type LimitPoolMember,
  type LimitPoolWindow,
} from "@t3tools/shared/usageLimits";
import {
  collectExternalUsageLinks,
  collectLimitNotices,
  cursorUsageWindowDetails,
} from "@t3tools/shared/usageLimitsCopy";
import { AsyncResult } from "effect/reactivity";
import * as Haptics from "../../lib/appHaptics";
import { msg, T, useGT, useMessages, Var } from "gt-react-native";
import { Fragment, type ReactNode, useId, useState } from "react";
import { Pressable, View } from "react-native";
import { useNowMinuteMs } from "../../lib/clock";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { Defs, Path, Pattern, Rect, Svg } from "react-native-svg";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RelativeTime } from "../../components/RelativeTime";
import { Button } from "../../components/ui/Button";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { Sheet } from "../../components/ui/Sheet";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { ProviderIcon } from "../../components/ProviderIcon";
import type { MessageResolver } from "../../i18n/messages";
import { PERSONAL_SHELL } from "../personal/personal-shell";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { environmentPresentations } from "../../state/presentation";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { refillLabel, ResetCredits, resetLabels } from "./UsageLimitsSection";
import {
  buildCapacityVerdict,
  codexAccountInitials,
  isShortRollingWindow,
  toggleHiddenLimitKey,
  windowPaceDelta,
  windowPacePercent,
  windowResetMillis,
  type CockpitVerdictItem,
} from "./usageLimitsCockpit";
import { usageProviderKind, useProviderColors } from "./usageProviders";

const PACE_LABEL = {
  ahead: msg("Ahead of pace"),
  on: msg("On pace"),
  under: msg("Under pace"),
} as const;

function accountName(account: LimitAccount, resolve: MessageResolver) {
  if (account.displayName) return account.displayName;
  if (!account.email) return providerClients.get(account.driver)?.label ?? account.driver;
  return (
    emailInitials(account.email) || resolve(msg("Account", { $context: "fallback account name" }))
  );
}

function emailInitials(email: string) {
  const [local = "", domain = ""] = email.split("@");
  return `${local[0] ?? ""}${domain[0] ?? ""}`.toUpperCase();
}

function accountHue(email: string) {
  let hash = 0;
  for (let index = 0; index < email.length; index += 1) {
    hash = (hash * 31 + email.charCodeAt(index)) | 0;
  }
  return Math.abs(hash) % 360;
}

// Same hashed hue as the web account chip, so an account keeps its color across clients.
function AccountChip({ email, initials }: { readonly email: string; readonly initials: string }) {
  const hue = accountHue(email);
  return (
    <View
      className="size-5 items-center justify-center rounded-full"
      style={{ backgroundColor: `hsl(${hue}, 45%, 82%)` }}
    >
      <Text className="text-[9px] font-t3-bold" style={{ color: `hsl(${hue}, 45%, 28%)` }}>
        {initials}
      </Text>
    </View>
  );
}

// Same gap-and-tick as the Limits rows: two clipped copies of the segment leave a see-through gap.
function PaceGap({
  timeLeft,
  children,
}: {
  readonly timeLeft: number | null;
  readonly children: ReactNode;
}) {
  const [width, setWidth] = useState(0);
  const tickX =
    timeLeft === null || width < 6
      ? null
      : Math.min(Math.max((width * timeLeft) / 100, 3), width - 3);
  return (
    <View
      pointerEvents="none"
      className="absolute inset-0"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      {tickX === null
        ? children
        : (
            [
              [0, tickX - 3],
              [tickX + 3, width],
            ] as const
          ).map(([start, end]) => (
            <View
              key={start}
              className="absolute top-0 bottom-0 overflow-hidden"
              style={{ left: start, width: end - start }}
            >
              <View className="absolute top-0 bottom-0" style={{ left: -start, width }}>
                {children}
              </View>
            </View>
          ))}
      {tickX !== null ? (
        <View
          className="absolute top-0.5 bottom-0.5 w-0.5 rounded-full bg-foreground"
          style={{ left: tickX - 1 }}
        />
      ) : null}
    </View>
  );
}

function AccountSegment({
  remaining,
  color,
  refillPercent,
}: {
  readonly remaining: number;
  readonly color: string;
  readonly refillPercent: number;
}) {
  const patternId = useId().replace(/:/g, "");
  const [size, setSize] = useState({ width: 0, height: 0 });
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
        // Numeric canvas dimensions clear Android SVG geometry cached before a segment resized.
        <Svg width={size.width} height={size.height} accessible={false}>
          <Defs>
            <Pattern id={patternId} width={6} height={6} patternUnits="userSpaceOnUse">
              <Path d="M-1 1L1 -1M0 6L6 0M5 7L7 5" stroke={color} strokeWidth={1} opacity={0.22} />
            </Pattern>
          </Defs>
          {refillPercent > 0 ? (
            <Rect
              x={`${100 - Math.min(100 - remaining, refillPercent)}%`}
              width={`${Math.min(100 - remaining, refillPercent)}%`}
              height="100%"
              fill={`url(#${patternId})`}
            />
          ) : null}
          <Rect width={`${remaining}%`} height="100%" fill={color} opacity={0.35} />
        </Svg>
      ) : null}
    </View>
  );
}

function PoolWindowCard({
  pool,
  color,
  now,
  environmentIds,
  label,
  description,
  wide,
  accountInitials,
}: {
  readonly pool: LimitPoolWindow;
  readonly accountInitials: ReadonlyMap<string, string> | undefined;
  readonly color: string;
  readonly now: number;
  readonly environmentIds: readonly string[] | null;
  readonly label?: string | null;
  readonly description?: string;
  readonly wide: boolean;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const [barWidth, setBarWidth] = useState(0);
  // Each segment needs room for its account, percent and reset to label itself.
  const segmentWidth = barWidth / Math.max(pool.columns.length, 1);
  const inlineLabels = wide && segmentWidth >= 96;
  const inlineReset = wide && segmentWidth >= 150;
  const inlineName = wide && segmentWidth >= 220;
  const nextRefill = pool.resets.find((reset) => reset.at > now && reset.restoresPercent > 0);
  const openAccount = (account: LimitAccount) =>
    navigation.navigate("SettingsUsageAccount", {
      accountKey: account.key,
      windowId: pool.id,
      windowKind: pool.kind,
      environmentIds,
    });
  const compact = PERSONAL_SHELL && !wide;
  const compactMeta = [
    nextRefill ? refillLabel(nextRefill.member.window, now, nextRefill.restoresPercent, m) : null,
    pool.pace ? m(PACE_LABEL[pool.pace]) : null,
  ]
    .filter((part): part is string => part !== null)
    .join(" · ");
  const summary = compact ? (
    <View className="flex-row items-baseline justify-between gap-2">
      <View className="shrink-0 flex-row items-baseline gap-1.5">
        <Text className="text-lg font-t3-bold tabular-nums text-foreground">
          {pool.remainingPercent}%
        </Text>
        {label !== null ? (
          <Text className="text-xs text-foreground-muted">{label ?? pool.label}</Text>
        ) : null}
      </View>
      {compactMeta.length > 0 ? (
        <Text
          numberOfLines={1}
          className="min-w-0 shrink text-xs tabular-nums text-foreground-muted"
        >
          {compactMeta}
        </Text>
      ) : null}
    </View>
  ) : (
    <>
      <View className={wide ? "gap-1" : "flex-row items-start justify-between gap-3"}>
        <View className="gap-1">
          {label !== null ? (
            <Text className="text-sm font-t3-medium text-foreground">{label ?? pool.label}</Text>
          ) : null}
          <View className="flex-row items-baseline gap-1.5">
            <Text className="text-sm leading-(--text-3xl--line-height) text-foreground-muted">
              <T>
                <Text className="text-3xl font-t3-bold tabular-nums text-foreground">
                  <Var>{pool.remainingPercent}</Var>%
                </Text>{" "}
                left
              </T>
            </Text>
          </View>
        </View>
        {pool.pace ? (
          <Text className="text-xs text-foreground-tertiary">{m(PACE_LABEL[pool.pace])}</Text>
        ) : null}
      </View>
      {description ? <Text className="text-xs text-foreground-muted">{description}</Text> : null}
      {nextRefill ? (
        <Text className="text-xs tabular-nums text-foreground-muted">
          {refillLabel(nextRefill.member.window, now, nextRefill.restoresPercent, m)}
        </Text>
      ) : null}
    </>
  );
  const bar = (
    <View
      className="flex-row gap-1"
      onLayout={(event) => setBarWidth(event.nativeEvent.layout.width)}
    >
      {pool.columns.map((member, index) => {
        if (!member.window)
          return (
            <View
              key={member.account.key}
              className={wide ? "h-9 min-w-0 flex-1" : "h-7 min-w-0 flex-1"}
            />
          );
        const { account, window } = member;
        const timeLeft = paceRemainingPercent(
          usagePaceWindow(account.driver, account.limits, window, now),
          now,
        );
        const credits = account.limits.resetCredits?.availableCount ?? 0;
        const resetsIn = resetLabels(window, now, m)?.compact;
        return (
          <Pressable
            key={account.key}
            accessibilityRole="button"
            accessibilityLabel={
              timeLeft === null
                ? gt("Segment {index}, {account}, {remaining}% left", {
                    index: index + 1,
                    account: accountName(account, m),
                    remaining: remainingPercent(window),
                  })
                : gt(
                    "Segment {index}, {account}, {remaining}% left, {timeLeft}% of the window left",
                    {
                      index: index + 1,
                      account: accountName(account, m),
                      remaining: remainingPercent(window),
                      timeLeft,
                    },
                  )
            }
            accessibilityHint={gt("Show account details")}
            onPress={() => openAccount(account)}
            className={
              wide
                ? "h-9 min-w-0 flex-1 rounded-md"
                : compact
                  ? "h-6 min-w-0 flex-1 rounded-md"
                  : "h-7 min-w-0 flex-1 rounded-md"
            }
          >
            <PaceGap timeLeft={timeLeft}>
              <View className="absolute inset-0 rounded-md bg-subtle" />
              <View className="absolute inset-0 overflow-hidden rounded-md">
                <AccountSegment
                  remaining={remainingPercent(window)}
                  color={normalizeProviderAccentColor(account.accentColor) ?? color}
                  refillPercent={window.resetsAt ? member.refillPercent : 0}
                />
              </View>
            </PaceGap>
            {inlineLabels ? (
              <View
                pointerEvents="none"
                className="absolute inset-0 flex-row items-center justify-between gap-2 overflow-hidden rounded-md px-2"
              >
                <View className="min-w-0 shrink flex-row items-center gap-1.5">
                  {account.email ? (
                    <AccountChip
                      email={account.email}
                      initials={accountInitials?.get(account.key) ?? emailInitials(account.email)}
                    />
                  ) : null}
                  {account.email && !(account.displayName && inlineName) ? null : (
                    <Text
                      numberOfLines={1}
                      className="min-w-0 shrink text-xs font-t3-medium text-foreground"
                    >
                      {accountName(account, m)}
                    </Text>
                  )}
                  <Text className="text-sm font-t3-bold tabular-nums text-foreground">
                    {remainingPercent(window)}%
                  </Text>
                </View>
                {inlineReset && (resetsIn || credits) ? (
                  <View className="shrink-0 flex-row items-center gap-1 rounded bg-grouped-card/85 px-1.5 py-0.5">
                    {resetsIn ? (
                      <>
                        <SymbolView
                          name="arrow.clockwise"
                          size={11}
                          tintColorClassName="accent-foreground-muted"
                        />
                        <Text className="text-xs tabular-nums text-foreground-muted">
                          {resetsIn}
                        </Text>
                      </>
                    ) : null}
                    {credits ? (
                      <>
                        <SymbolView name="ticket" size={12} tintColorClassName="accent-icon" />
                        <Text className="text-xs font-t3-medium tabular-nums text-foreground">
                          {credits}
                        </Text>
                      </>
                    ) : null}
                  </View>
                ) : null}
              </View>
            ) : (
              <View
                pointerEvents="none"
                className="absolute inset-0 items-center justify-center overflow-hidden rounded-md"
              >
                <Text
                  numberOfLines={1}
                  className="max-w-full shrink text-xs font-t3-medium tabular-nums text-foreground"
                >
                  {index + 1}
                </Text>
              </View>
            )}
          </Pressable>
        );
      })}
    </View>
  );
  const legend = (
    <View>
      {pool.columns.map(({ account, window }, index) => {
        if (!window) return null;
        const segmentColor = normalizeProviderAccentColor(account.accentColor) ?? color;
        const credits = account.limits.resetCredits?.availableCount ?? 0;
        const reset = resetLabels(window, now, m);
        const resetsIn = reset?.full;
        return (
          <Pressable
            key={account.key}
            accessibilityRole="button"
            accessibilityLabel={
              resetsIn && credits
                ? gt(
                    "Segment {index}, {account}, {remaining}% left, {resetsIn}, {credits, plural, one {{credits} reset credit banked} other {{credits} reset credits banked}}",
                    {
                      index: index + 1,
                      account: accountName(account, m),
                      remaining: remainingPercent(window),
                      resetsIn,
                      credits,
                    },
                  )
                : resetsIn
                  ? gt("Segment {index}, {account}, {remaining}% left, {resetsIn}", {
                      index: index + 1,
                      account: accountName(account, m),
                      remaining: remainingPercent(window),
                      resetsIn,
                    })
                  : credits
                    ? gt(
                        "Segment {index}, {account}, {remaining}% left, {credits, plural, one {{credits} reset credit banked} other {{credits} reset credits banked}}",
                        {
                          index: index + 1,
                          account: accountName(account, m),
                          remaining: remainingPercent(window),
                          credits,
                        },
                      )
                    : gt("Segment {index}, {account}, {remaining}% left", {
                        index: index + 1,
                        account: accountName(account, m),
                        remaining: remainingPercent(window),
                      })
            }
            accessibilityHint={gt("Show account details")}
            onPress={() => openAccount(account)}
            className={
              compact
                ? "min-h-[28px] flex-row items-center gap-2 active:opacity-60"
                : "min-h-[44px] flex-row items-center gap-2 active:opacity-60"
            }
          >
            <View className="relative size-5 items-center justify-center overflow-hidden rounded-md bg-subtle-strong">
              <View
                pointerEvents="none"
                className="absolute inset-0"
                style={{ backgroundColor: segmentColor, opacity: 0.35 }}
              />
              <Text className="text-xs font-t3-medium tabular-nums text-foreground">
                {index + 1}
              </Text>
            </View>
            <Text
              numberOfLines={1}
              className="min-w-0 flex-1 text-sm font-t3-medium text-foreground"
            >
              {accountName(account, m)}
            </Text>
            <Text className="text-sm font-t3-medium tabular-nums text-foreground">
              {remainingPercent(window)}%
            </Text>
            <View className="flex-row items-center gap-1">
              {resetsIn ? (
                <>
                  <SymbolView
                    name="arrow.clockwise"
                    size={12}
                    tintColorClassName="accent-foreground-muted"
                  />
                  <Text className="text-xs tabular-nums text-foreground-muted">
                    {reset?.compact}
                  </Text>
                </>
              ) : null}
              {credits ? (
                <>
                  {resetsIn ? <Text className="text-xs text-foreground-tertiary">·</Text> : null}
                  <SymbolView name="ticket" size={13} tintColorClassName="accent-icon" />
                  <Text className="text-xs font-t3-medium tabular-nums text-foreground">
                    {credits}
                  </Text>
                </>
              ) : null}
            </View>
          </Pressable>
        );
      })}
    </View>
  );
  if (wide) {
    return (
      <View className="flex-row items-center gap-6 rounded-[24px] border-continuous bg-grouped-card p-4">
        <View className="w-44 gap-1">{summary}</View>
        <View className="min-w-0 flex-1 gap-1">
          {bar}
          {inlineLabels ? null : legend}
        </View>
      </View>
    );
  }
  return (
    <View
      className={
        compact
          ? "gap-2 rounded-[18px] border-continuous bg-grouped-card px-3.5 py-2.5"
          : "gap-3 rounded-[24px] border-continuous bg-grouped-card p-4"
      }
    >
      {summary}
      {bar}
      {legend}
    </View>
  );
}

interface CustomizeLimitItem {
  readonly key: string;
  readonly label: string;
  readonly detail: string;
}

interface CustomizeLimitGroup {
  readonly id: string;
  readonly title: string;
  readonly items: ReadonlyArray<CustomizeLimitItem>;
}

function shortPillLabel(raw: string): string {
  return raw
    .replace(/\s+models$/i, "")
    .replace(/\s+and\s+/i, " & ")
    .trim();
}

function CockpitPaceBar(props: {
  readonly remaining: number;
  readonly pacePercent: number | null;
  readonly color: string;
  readonly slim?: boolean;
  readonly trackWidth?: `${number}%` | undefined;
}) {
  const remaining = Math.max(0, Math.min(100, props.remaining));
  const pace =
    props.pacePercent === null ? null : Math.max(2, Math.min(98, Math.round(props.pacePercent)));
  const surplusWidth = pace !== null && remaining > pace + 10 ? remaining - pace : 0;

  return (
    <View
      style={{ width: props.trackWidth }}
      className={
        props.slim
          ? "relative h-1.5 overflow-hidden rounded-full bg-subtle"
          : "relative h-2.5 overflow-hidden rounded-full bg-subtle"
      }
    >
      <View
        className="h-full rounded-full"
        style={{ width: `${remaining}%`, backgroundColor: props.color }}
      />
      {surplusWidth > 0 && pace !== null ? (
        <View
          pointerEvents="none"
          className="absolute top-0 bottom-0 rounded-r-full"
          style={{
            left: `${pace}%`,
            width: `${surplusWidth}%`,
            backgroundColor: "rgba(52, 211, 153, 0.52)",
          }}
        />
      ) : null}
      {pace !== null ? (
        <View
          pointerEvents="none"
          className="absolute top-0 bottom-0 w-[4px] items-center bg-grouped-card"
          style={{ left: `${pace}%`, marginLeft: -2 }}
        >
          <View className="h-full w-[2px] bg-foreground" />
        </View>
      ) : null}
    </View>
  );
}

function CockpitQuotaRow(props: {
  readonly title: string;
  readonly accessibilityTitle?: string;
  readonly remaining: number;
  readonly pacePercent: number | null;
  readonly paceDelta: number | null;
  readonly resetCompact: string | null;
  readonly trackWidth?: `${number}%` | undefined;
  readonly inlineSubNote?: string | null;
  readonly subWindow?: {
    readonly label: string;
    readonly remaining: number;
    readonly pacePercent: number | null;
    readonly resetCompact: string | null;
  } | null;
  readonly color: string;
  readonly onPress?: () => void;
}) {
  const gt = useGT();
  const isEmpty = props.remaining <= 0;
  const isLow = props.remaining > 0 && props.remaining <= 15;
  const isSurplus = !isEmpty && !isLow && props.paceDelta !== null && props.paceDelta >= 15;
  const isFast = !isEmpty && !isLow && props.paceDelta !== null && props.paceDelta <= -15;
  const isUntouched =
    !isEmpty &&
    !isLow &&
    !isSurplus &&
    !isFast &&
    props.remaining >= 99 &&
    props.pacePercent === null;

  const badge = isEmpty
    ? { label: gt("Empty"), className: "text-danger-foreground" }
    : isLow
      ? { label: gt("Low"), className: "text-danger-foreground" }
      : isSurplus && props.paceDelta !== null
        ? {
            label: gt("{percent}% spare", { percent: props.paceDelta }),
            className: "text-adaptive-emerald-700-300",
          }
        : isFast && props.paceDelta !== null
          ? {
              label: gt("{percent}% below pace", { percent: -props.paceDelta }),
              className: "text-warning-foreground",
            }
          : isUntouched
            ? { label: gt("Untouched"), className: "text-adaptive-emerald-700-300" }
            : null;

  const remainingLabel = gt("{percent}% remaining", { percent: props.remaining });
  const shortRemaining = props.subWindow
    ? gt("{percent}% remaining", { percent: props.subWindow.remaining })
    : null;
  const accessibilitySummary = [
    props.accessibilityTitle ?? props.title,
    remainingLabel,
    badge?.label ?? null,
    props.resetCompact,
    props.inlineSubNote ?? null,
    props.subWindow?.label ?? null,
    shortRemaining,
    props.subWindow?.resetCompact ?? null,
  ]
    .filter((part): part is string => part !== null)
    .join(", ");

  const content = (
    <View className="gap-1.5">
      <View className="flex-row flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
        <Text className="shrink text-sm font-t3-medium text-foreground">{props.title}</Text>
        <View className="shrink flex-row flex-wrap items-baseline gap-x-1.5 gap-y-1">
          <Text className="shrink text-sm font-t3-semibold tabular-nums text-foreground">
            {remainingLabel}
          </Text>
          {badge ? (
            <Text className={`shrink text-xs font-t3-semibold tabular-nums ${badge.className}`}>
              {badge.label}
            </Text>
          ) : null}
          {props.resetCompact ? (
            <Text className="text-xs tabular-nums text-foreground-tertiary">
              {`· ${props.resetCompact}`}
            </Text>
          ) : props.inlineSubNote ? (
            <Text className="text-xs tabular-nums text-foreground-tertiary">
              {`· ${props.inlineSubNote}`}
            </Text>
          ) : null}
        </View>
      </View>
      <CockpitPaceBar
        remaining={props.remaining}
        pacePercent={props.pacePercent}
        color={props.color}
        trackWidth={props.trackWidth}
      />
      {props.subWindow ? (
        <View className="gap-1 pt-0.5">
          <View className="flex-row flex-wrap items-baseline justify-between gap-x-2 gap-y-1">
            <Text className="shrink text-xs text-foreground-muted">{props.subWindow.label}</Text>
            <Text className="shrink text-xs tabular-nums text-foreground-tertiary">
              <Text className="font-t3-medium text-foreground-muted">{shortRemaining}</Text>
              {props.subWindow.resetCompact ? ` · ${props.subWindow.resetCompact}` : ""}
            </Text>
          </View>
          <CockpitPaceBar
            remaining={props.subWindow.remaining}
            pacePercent={props.subWindow.pacePercent}
            color={props.color}
            slim
          />
        </View>
      ) : null}
    </View>
  );

  if (!props.onPress) {
    return (
      <View accessible accessibilityLabel={accessibilitySummary}>
        {content}
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilitySummary}
      onPress={props.onPress}
      className="min-h-11 justify-center active:opacity-70"
    >
      {content}
    </Pressable>
  );
}

function CapacityVerdictBanner(props: { readonly items: ReadonlyArray<CockpitVerdictItem> }) {
  const gt = useGT();
  if (props.items.length === 0) return null;
  const verdict = buildCapacityVerdict(props.items);
  const [lead, ...otherSpare] = verdict.sparePools;

  const detailOf = (item: CockpitVerdictItem) => {
    const remaining = gt("{percent}% remaining", { percent: item.remaining });
    const pace =
      item.paceDelta !== null && item.paceDelta >= 15
        ? gt("{percent}% spare", { percent: item.paceDelta })
        : item.paceDelta !== null && item.paceDelta <= -15 && item.remaining > 15
          ? gt("{percent}% below pace", { percent: -item.paceDelta })
          : null;
    return [pace, remaining, item.resetCompact].filter(Boolean).join(" · ");
  };

  return (
    <View className="gap-2.5 rounded-[18px] border-continuous bg-grouped-card px-4 py-3">
      {lead ? (
        <View className="gap-1">
          <Text textRole="footnote" className="text-foreground-muted" accessibilityRole="header">
            {gt("Spare to use")}
          </Text>
          <Text className="text-sm tabular-nums text-foreground">
            <Text className="font-t3-semibold">{lead.label}</Text>
            {" · "}
            {detailOf(lead)}
          </Text>
          {otherSpare.map((item) => (
            <Text key={item.key} className="text-sm tabular-nums text-foreground-muted">
              {item.label} · {detailOf(item)}
            </Text>
          ))}
        </View>
      ) : null}
      {verdict.watch.length > 0 ? (
        <View className="gap-1">
          <Text textRole="footnote" className="text-foreground-muted" accessibilityRole="header">
            {gt("Watch")}
          </Text>
          {verdict.watch.map((item) => (
            <Text key={item.key} className="text-sm tabular-nums text-foreground-muted">
              {item.label} · {detailOf(item)}
            </Text>
          ))}
        </View>
      ) : null}
      {!lead && verdict.watch.length === 0 ? (
        <Text className="text-sm text-foreground-muted">
          {gt("All visible pools are on pace.")}
        </Text>
      ) : null}
    </View>
  );
}

function CustomizeLimitsSheet(props: {
  readonly groups: ReadonlyArray<CustomizeLimitGroup>;
  readonly hiddenKeys: ReadonlySet<string>;
  readonly onToggle: (key: string) => void;
  readonly onShowAll: () => void;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  return (
    <Sheet title={gt("Visible limits")} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-4 px-5 pt-3"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 24 }}
      >
        <Text className="text-sm text-foreground-muted">
          {gt("Hide models or accounts you do not use. Hidden limits stay out of the summary bar.")}
        </Text>
        {props.groups.map((group) => (
          <View key={group.id} className="gap-1.5">
            <Text className="px-1 text-xs font-t3-semibold uppercase tracking-wide text-foreground-tertiary">
              {group.title}
            </Text>
            <View className="overflow-hidden rounded-[18px] border-continuous bg-grouped-card">
              {group.items.map((item, index) => (
                <View
                  key={item.key}
                  className={index > 0 ? "border-t border-border-subtle px-3.5" : "px-3.5"}
                >
                  <ListToggleRow
                    label={item.label}
                    description={item.detail}
                    value={!props.hiddenKeys.has(item.key)}
                    onValueChange={() => props.onToggle(item.key)}
                  />
                </View>
              ))}
            </View>
          </View>
        ))}
        {props.hiddenKeys.size > 0 ? (
          <Button label={gt("Show all limits")} tone="secondary" onPress={props.onShowAll} />
        ) : null}
      </ScrollView>
    </Sheet>
  );
}

function quotaSourceDriver(label: string): "antigravity" | "codex" | "claudeAgent" | null {
  const lower = label.toLowerCase();
  if (lower.includes("antigravity") || lower.includes("agy")) return "antigravity";
  if (lower.includes("codex") || lower.includes("openai")) return "codex";
  if (lower.includes("claude")) return "claudeAgent";
  return null;
}

function quotaSourceTitle(label: string, driver: "antigravity" | "codex" | "claudeAgent" | null) {
  if (driver === "antigravity") return "Antigravity";
  if (driver === "codex") return "Codex";
  if (driver === "claudeAgent") return "Claude";
  return label;
}

function usagePaceWindow(
  driver: Parameters<typeof providerPaceWindow>[0],
  limits: Parameters<typeof providerPaceWindow>[1],
  window: ServerProviderUsageWindow,
  now: number,
) {
  return providerPaceWindow(driver, limits, window, now, true);
}

function verdictResetLabel(
  reset: ReturnType<typeof resetLabels>,
  window: ServerProviderUsageWindow,
  pacingWindow: ServerProviderUsageWindow,
  account: LimitAccount,
  resolve: MessageResolver,
  format: "full" | "compact" = "full",
) {
  if (!reset) return null;
  if (window === pacingWindow) return reset[format];
  const isAnnouncedReset =
    Date.parse(pacingWindow.resetsAt ?? "") ===
    Date.parse(account.limits.announcedWeeklyResetAt ?? "");
  return isAnnouncedReset
    ? resolve(msg("Resets {time}", { time: reset.compact }))
    : resolve(msg("Credit expires {time}", { time: reset.compact }));
}

function splitAccountWindows(windows: ReadonlyArray<ServerProviderUsageWindow>): {
  readonly primary: ServerProviderUsageWindow | null;
  readonly short: ServerProviderUsageWindow | null;
} {
  if (windows.length === 0) return { primary: null, short: null };
  const longWindows = windows.filter((window) => !isShortRollingWindow(window));
  const shortWindows = windows.filter((window) => isShortRollingWindow(window));
  return {
    primary: longWindows[0] ?? windows[0] ?? null,
    short: longWindows.length > 0 ? (shortWindows[0] ?? null) : null,
  };
}

export function UsageLimitsSection({
  now,
  failedLabels,
  selectedEnvironmentIds,
  wide = false,
  customizeOpen = false,
  onCloseCustomize,
}: {
  readonly now: number;
  readonly failedLabels: readonly string[];
  readonly selectedEnvironmentIds: ReadonlySet<EnvironmentId> | null;
  readonly wide?: boolean;
  readonly customizeOpen?: boolean;
  readonly onCloseCustomize?: () => void;
}) {
  const navigation = useNavigation();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const hiddenLimitList = AsyncResult.isSuccess(preferencesResult)
    ? preferencesResult.value.hiddenUsageLimitKeys
    : undefined;
  const hiddenKeys = new Set(hiddenLimitList ?? []);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const toggleLimitVisibility = (key: string) => {
    void Haptics.selectionAsync();
    const next = toggleHiddenLimitKey(hiddenLimitList, key);
    void savePreferences({ hiddenUsageLimitKeys: next });
  };
  const showAllLimits = () => {
    void Haptics.selectionAsync();
    void savePreferences({ hiddenUsageLimitKeys: [] });
  };

  const selected =
    selectedEnvironmentIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedEnvironmentIds.has(id)));
  const accounts = collectLimitAccounts(selected);
  const codexInitials = codexAccountInitials(
    accounts.filter((account) => account.driver === "codex"),
  );
  const pools = collectLimitPools(accounts, now);
  const maxWeeklyCapacity = Math.max(
    0,
    ...pools.flatMap((pool) =>
      displayLimitWindows(pool).flatMap((window) =>
        window.members
          .filter(({ account }) => !hiddenKeys.has(`account:${account.driver}:${account.key}`))
          .filter(() => !hiddenKeys.has(`window:${pool.driver}:${window.kind}:${window.id}`))
          .map((member) => weeklyPlanCapacity(member.account, member.window)),
      ),
    ),
  );
  const quotaSources = collectHttpQuotaSources(selected);
  const m = useMessages();
  const notices = collectLimitNotices(selected, m);
  const externalLinks = collectExternalUsageLinks(selected, m);
  const colors = useProviderColors();
  const gt = useGT();
  const compact = PERSONAL_SHELL && !wide;

  const envIds = selectedEnvironmentIds === null ? null : [...selectedEnvironmentIds];
  const customizeGroups: CustomizeLimitGroup[] = [];
  const verdictItems: CockpitVerdictItem[] = [];
  let latestQuotaCheckedAt: number | null = null;

  if (compact) {
    for (const source of quotaSources) {
      const checkedAtMs = Date.parse(source.checkedAt);
      if (Number.isFinite(checkedAtMs)) {
        latestQuotaCheckedAt =
          latestQuotaCheckedAt === null ? checkedAtMs : Math.max(latestQuotaCheckedAt, checkedAtMs);
      }
      const driver = quotaSourceDriver(source.label);
      const title = quotaSourceTitle(source.label, driver);
      const items: CustomizeLimitItem[] = [];
      for (const account of source.quotaAccounts ?? []) {
        const key = `quota:${driver ?? source.id}:${account.id}`;
        const { primary } = splitAccountWindows(account.windows);
        if (!primary) continue;
        const remaining = remainingPercent(primary);
        const pacePercent = windowPacePercent(primary, now);
        const paceDelta = windowPaceDelta(remaining, pacePercent);
        const reset = resetLabels(primary, now, m);
        items.push({
          key,
          label: account.label,
          detail: `${remaining}%${reset ? ` · ${reset.compact}` : ""}`,
        });
        if (!hiddenKeys.has(key)) {
          verdictItems.push({
            key,
            label: account.label,
            remaining,
            pacePercent,
            paceDelta,
            resetCompact: reset?.full ?? null,
            resetsAtMs: windowResetMillis(primary),
          });
        }
      }
      if (items.length > 0) {
        customizeGroups.push({ id: `source:${source.key}`, title, items });
      }
    }

    for (const pool of pools) {
      const providerLabel = providerClients.get(pool.driver)?.label ?? pool.driver;
      const windows = displayLimitWindows(pool);
      const isMultiAccount = pool.accounts.length > 1;
      const items: CustomizeLimitItem[] = [];

      if (isMultiAccount) {
        const primaryPoolWindow =
          windows.find((window) => !isShortRollingWindow(window)) ?? windows[0];
        if (primaryPoolWindow) {
          for (const column of primaryPoolWindow.columns) {
            if (!column.window) continue;
            const key = `account:${pool.driver}:${column.account.key}`;
            const label = accountName(column.account, m);
            const remaining = remainingPercent(column.window);
            const pacingWindow = usagePaceWindow(
              column.account.driver,
              column.account.limits,
              column.window,
              now,
            );
            const pacePercent = windowPacePercent(pacingWindow, now);
            const paceDelta = windowPaceDelta(remaining, pacePercent);
            const reset = resetLabels(pacingWindow, now, m);
            const resetCompact = verdictResetLabel(
              reset,
              column.window,
              pacingWindow,
              column.account,
              m,
            );
            items.push({
              key,
              label,
              detail: `${remaining}%${reset ? ` · ${reset.compact}` : ""}`,
            });
            if (!hiddenKeys.has(key)) {
              verdictItems.push({
                key,
                label: `${providerLabel} ${pool.driver === "codex" ? (codexInitials.get(column.account.key) ?? label) : label}`,
                remaining,
                pacePercent,
                paceDelta,
                resetCompact,
                resetsAtMs: windowResetMillis(column.window),
              });
            }
          }
        }
      } else {
        for (const windowPool of windows) {
          const member = windowPool.columns[0];
          const window = member?.window;
          if (!member || !window) continue;
          const key = `window:${pool.driver}:${windowPool.kind}:${windowPool.id}`;
          const details =
            pool.driver === "cursor" ? cursorUsageWindowDetails(windowPool.id, pool, m) : undefined;
          const title = details?.label ?? windowPool.label;
          const remaining = remainingPercent(window);
          const pacingWindow = usagePaceWindow(
            member.account.driver,
            member.account.limits,
            window,
            now,
          );
          const pacePercent = windowPacePercent(pacingWindow, now);
          const paceDelta = windowPaceDelta(remaining, pacePercent);
          const reset = resetLabels(pacingWindow, now, m);
          const resetCompact = verdictResetLabel(reset, window, pacingWindow, member.account, m);
          items.push({
            key,
            label: title,
            detail: `${remaining}%${reset ? ` · ${reset.compact}` : ""}`,
          });
          if (!hiddenKeys.has(key) && !isShortRollingWindow(window)) {
            const pillName =
              title.toLowerCase() === "weekly" ? providerLabel : `${providerLabel} · ${title}`;
            verdictItems.push({
              key,
              label: pillName,
              remaining,
              pacePercent,
              paceDelta,
              resetCompact,
              resetsAtMs: windowResetMillis(window),
            });
          }
        }
      }

      if (items.length > 0) {
        customizeGroups.push({ id: `pool:${pool.driver}`, title: providerLabel, items });
      }
    }
  }

  const totalCompactItems = customizeGroups.reduce((sum, group) => sum + group.items.length, 0);
  const allCompactHidden =
    compact &&
    totalCompactItems > 0 &&
    customizeGroups.every((g) => g.items.every((i) => hiddenKeys.has(i.key)));

  return (
    <View className={compact ? "gap-3" : "gap-6"}>
      {pools.length === 0 &&
      notices.length === 0 &&
      failedLabels.length === 0 &&
      externalLinks.length === 0 &&
      quotaSources.length === 0 ? (
        <Text className="py-12 text-center text-base text-foreground-muted">
          {selected.size === 0
            ? gt("Select an environment to see limits.")
            : gt("No provider on the selected environments reports subscription limits.")}
        </Text>
      ) : null}
      {compact && !allCompactHidden && verdictItems.length > 0 ? (
        <CapacityVerdictBanner items={verdictItems} />
      ) : null}
      {allCompactHidden ? (
        <View className="items-center gap-3 rounded-[18px] border-continuous bg-grouped-card px-4 py-6">
          <Text className="text-center text-sm text-foreground-muted">
            {gt("All limits are hidden.")}
          </Text>
          <Button label={gt("Show all limits")} tone="secondary" onPress={showAllLimits} />
        </View>
      ) : null}
      {quotaSources.map((source) => {
        const driver = quotaSourceDriver(source.label);
        const title = quotaSourceTitle(source.label, driver);
        const barColor =
          colors[driver ? (usageProviderKind(driver) ?? "antigravity") : "antigravity"];
        if (compact || (PERSONAL_SHELL && source.kind === "agy" && maxWeeklyCapacity > 0)) {
          const visibleAccounts = (source.quotaAccounts ?? []).filter(
            (account) => !hiddenKeys.has(`quota:${driver ?? source.id}:${account.id}`),
          );
          if (visibleAccounts.length === 0) return null;
          return (
            <View key={source.key} className="gap-1.5">
              <View className="flex-row items-center gap-2 px-1">
                {driver ? <ProviderIcon provider={driver} size={16} /> : null}
                <Text className="text-sm font-t3-semibold text-foreground">{title}</Text>
              </View>
              <View className="gap-3 rounded-[18px] border-continuous bg-grouped-card px-3.5 py-3">
                {visibleAccounts.map((account) => {
                  const { primary, short } = splitAccountWindows(account.windows);
                  if (!primary) return null;
                  const remaining = remainingPercent(primary);
                  const pacePercent = windowPacePercent(primary, now);
                  const paceDelta = windowPaceDelta(remaining, pacePercent);
                  const reset = resetLabels(primary, now, m);
                  const shortRemaining = short ? remainingPercent(short) : null;
                  const shortReset = short ? resetLabels(short, now, m) : null;
                  const showShortBar =
                    short !== null && shortRemaining !== null && shortRemaining < 100;
                  const inlineShortNote =
                    short !== null && shortRemaining === 100 ? gt("5h 100%") : null;
                  return (
                    <CockpitQuotaRow
                      key={account.id}
                      title={shortPillLabel(account.label)}
                      remaining={remaining}
                      pacePercent={pacePercent}
                      trackWidth={usageTrackWidth(
                        geminiWeeklyCapacity(source.kind, account.id, primary.kind),
                        maxWeeklyCapacity,
                      )}
                      paceDelta={paceDelta}
                      resetCompact={reset?.compact ?? null}
                      inlineSubNote={inlineShortNote}
                      subWindow={
                        showShortBar && short && shortRemaining !== null
                          ? {
                              label: short.label,
                              remaining: shortRemaining,
                              pacePercent: windowPacePercent(short, now),
                              resetCompact: shortReset?.compact ?? null,
                            }
                          : null
                      }
                      color={barColor}
                    />
                  );
                })}
              </View>
            </View>
          );
        }
        return (
          <View key={source.key} className="gap-3">
            <View className="flex-row items-center justify-between gap-2 px-1">
              <View className="flex-row items-center gap-2">
                {driver ? <ProviderIcon provider={driver} size={18} /> : null}
                <Text className="text-base font-t3-medium text-foreground">{title}</Text>
              </View>
              <Text className="text-xs text-foreground-tertiary">
                <RelativeTime timestamp={new Date(source.checkedAt).toISOString()} />
              </Text>
            </View>
            <View className="gap-3 rounded-[24px] border-continuous bg-grouped-card p-4">
              {source.quotaAccounts?.map((account) => (
                <View key={account.id} className="gap-1.5">
                  <Text className="text-xs font-t3-semibold text-foreground">{account.label}</Text>
                  <View className="flex-row gap-2">
                    {account.windows.map((window) => {
                      const remaining = remainingPercent(window);
                      const reset = resetLabels(window, now, m);
                      return (
                        <View key={window.id} className="min-w-0 flex-1 gap-1">
                          <View className="flex-row items-baseline justify-between gap-1">
                            <Text numberOfLines={1} className="text-xs text-foreground-muted">
                              {window.label}
                            </Text>
                            <Text
                              numberOfLines={1}
                              className="text-xs font-t3-semibold tabular-nums text-foreground"
                            >
                              {remaining}%
                              {reset ? (
                                <Text className="font-sans text-xs text-foreground-tertiary">
                                  {` · ${reset.compact}`}
                                </Text>
                              ) : null}
                            </Text>
                          </View>
                          <View className="h-2 overflow-hidden rounded-full bg-subtle">
                            <View
                              className="h-full rounded-full"
                              style={{ width: `${remaining}%`, backgroundColor: barColor }}
                            />
                          </View>
                        </View>
                      );
                    })}
                  </View>
                </View>
              ))}
            </View>
          </View>
        );
      })}
      {pools.map((pool) => {
        const windows = displayLimitWindows(pool);
        const poolColor = colors[usageProviderKind(pool.driver) ?? "codex"];
        const providerTitle = providerClients.get(pool.driver)?.label ?? pool.driver;

        const primaryPoolWindow =
          windows.find((window) => !isShortRollingWindow(window)) ?? windows[0];
        const visibleMembers =
          primaryPoolWindow?.columns.filter(
            (column): column is LimitPoolMember =>
              column.window !== null &&
              !hiddenKeys.has(`account:${pool.driver}:${column.account.key}`),
          ) ?? [];
        const comparePlans = windows.some((window) =>
          window.members.some((member) => weeklyPlanCapacity(member.account, member.window) > 0),
        );
        if (compact || (PERSONAL_SHELL && comparePlans)) {
          if (pool.accounts.length > 1) {
            if (!primaryPoolWindow) return null;
            if (visibleMembers.length === 0) return null;
            return (
              <View key={pool.driver} className="gap-1.5">
                <View className="flex-row items-baseline justify-between gap-2 px-1">
                  <View className="flex-row items-center gap-2">
                    <ProviderIcon provider={pool.driver} size={16} />
                    <Text className="text-sm font-t3-semibold text-foreground">
                      {providerTitle}
                    </Text>
                  </View>
                  {visibleMembers.length > 1 && pool.driver !== "codex" ? (
                    <Text className="text-xs tabular-nums text-foreground-tertiary">
                      {gt("{percent}% pool", { percent: primaryPoolWindow.remainingPercent })}
                    </Text>
                  ) : null}
                </View>
                <View className="gap-3 rounded-[18px] border-continuous bg-grouped-card px-3.5 py-3">
                  {visibleMembers.map((member) => {
                    const remaining = remainingPercent(member.window);
                    const pacingWindow = usagePaceWindow(
                      member.account.driver,
                      member.account.limits,
                      member.window,
                      now,
                    );
                    const pacePercent = windowPacePercent(pacingWindow, now);
                    const paceDelta = windowPaceDelta(remaining, pacePercent);
                    const reset = resetLabels(pacingWindow, now, m);
                    const resetCompact = verdictResetLabel(
                      reset,
                      member.window,
                      pacingWindow,
                      member.account,
                      m,
                      "compact",
                    );
                    const shortWindow = member.account.limits.windows.find(
                      (candidate) =>
                        candidate.id !== member.window.id &&
                        isShortRollingWindow(candidate) &&
                        remainingPercent(candidate) < 100,
                    );
                    const shortReset = shortWindow ? resetLabels(shortWindow, now, m) : null;
                    const segmentColor =
                      normalizeProviderAccentColor(member.account.accentColor) ?? poolColor;
                    const name = accountName(member.account, m);
                    const initials =
                      pool.driver === "codex" ? codexInitials.get(member.account.key) : undefined;
                    return (
                      <CockpitQuotaRow
                        key={member.account.key}
                        title={initials ?? name}
                        accessibilityTitle={name}
                        remaining={remaining}
                        pacePercent={pacePercent}
                        trackWidth={usageTrackWidth(
                          weeklyPlanCapacity(member.account, member.window),
                          maxWeeklyCapacity,
                        )}
                        paceDelta={paceDelta}
                        resetCompact={resetCompact}
                        subWindow={
                          shortWindow
                            ? {
                                label: shortWindow.label,
                                remaining: remainingPercent(shortWindow),
                                pacePercent: windowPacePercent(shortWindow, now),
                                resetCompact: shortReset?.compact ?? null,
                              }
                            : null
                        }
                        color={segmentColor}
                        onPress={() =>
                          navigation.navigate("SettingsUsageAccount", {
                            accountKey: member.account.key,
                            windowId: primaryPoolWindow.id,
                            windowKind: primaryPoolWindow.kind,
                            environmentIds: envIds,
                          })
                        }
                      />
                    );
                  })}
                </View>
              </View>
            );
          }

          const visibleWindows = windows.filter((windowPool) => {
            const member = windowPool.columns[0];
            return (
              member?.window !== null &&
              member?.window !== undefined &&
              !hiddenKeys.has(`window:${pool.driver}:${windowPool.kind}:${windowPool.id}`)
            );
          });
          if (visibleWindows.length === 0) return null;

          const collapsedShortHeaders: string[] = [];
          const expandedRows: Array<{
            readonly windowPool: LimitPoolWindow;
            readonly account: LimitAccount;
            readonly window: ServerProviderUsageWindow;
            readonly title: string;
          }> = [];

          for (const windowPool of visibleWindows) {
            const member = windowPool.columns[0];
            const window = member?.window;
            if (!member || !window) continue;
            const details =
              pool.driver === "cursor"
                ? cursorUsageWindowDetails(windowPool.id, pool, m)
                : undefined;
            const title = details?.label ?? windowPool.label;
            if (
              isShortRollingWindow(window) &&
              remainingPercent(window) === 100 &&
              visibleWindows.length > 1
            ) {
              collapsedShortHeaders.push(`${title} 100%`);
              continue;
            }
            expandedRows.push({ windowPool, account: member.account, window, title });
          }

          return (
            <View key={pool.driver} className="gap-1.5">
              <View className="flex-row items-baseline justify-between gap-2 px-1">
                <View className="flex-row items-center gap-2">
                  <ProviderIcon provider={pool.driver} size={16} />
                  <Text className="text-sm font-t3-semibold text-foreground">{providerTitle}</Text>
                </View>
                {collapsedShortHeaders.length > 0 ? (
                  <Text className="text-xs tabular-nums text-foreground-tertiary">
                    {collapsedShortHeaders.join(" · ")}
                  </Text>
                ) : null}
              </View>
              {expandedRows.length > 0 ? (
                <View className="gap-3 rounded-[18px] border-continuous bg-grouped-card px-3.5 py-3">
                  {expandedRows.map(({ windowPool, account, window, title }) => {
                    const remaining = remainingPercent(window);
                    const pacingWindow = usagePaceWindow(
                      account.driver,
                      account.limits,
                      window,
                      now,
                    );
                    const pacePercent = windowPacePercent(pacingWindow, now);
                    const paceDelta = windowPaceDelta(remaining, pacePercent);
                    const reset = resetLabels(pacingWindow, now, m);
                    const resetCompact = verdictResetLabel(
                      reset,
                      window,
                      pacingWindow,
                      account,
                      m,
                      "compact",
                    );
                    const segmentColor =
                      normalizeProviderAccentColor(account.accentColor) ?? poolColor;
                    return (
                      <CockpitQuotaRow
                        key={`${windowPool.kind}:${windowPool.id}`}
                        title={title}
                        remaining={remaining}
                        pacePercent={pacePercent}
                        trackWidth={usageTrackWidth(
                          weeklyPlanCapacity(account, window),
                          maxWeeklyCapacity,
                        )}
                        paceDelta={paceDelta}
                        resetCompact={resetCompact}
                        color={segmentColor}
                        onPress={() =>
                          navigation.navigate("SettingsUsageAccount", {
                            accountKey: account.key,
                            windowId: windowPool.id,
                            windowKind: windowPool.kind,
                            environmentIds: envIds,
                          })
                        }
                      />
                    );
                  })}
                </View>
              ) : null}
            </View>
          );
        }

        return (
          <Fragment key={pool.driver}>
            <View className="gap-3">
              <View className="flex-row items-center gap-2 px-1">
                <ProviderIcon provider={pool.driver} size={18} />
                <Text className="text-base font-t3-medium text-foreground">{providerTitle}</Text>
              </View>
              {windows.map((window) => {
                const details =
                  pool.driver === "cursor"
                    ? cursorUsageWindowDetails(window.id, pool, m)
                    : undefined;
                return (
                  <PoolWindowCard
                    key={`${window.kind}:${window.id}`}
                    pool={window}
                    color={poolColor}
                    now={now}
                    environmentIds={envIds}
                    label={details?.label}
                    description={details?.description}
                    wide={wide}
                    accountInitials={pool.driver === "codex" ? codexInitials : undefined}
                  />
                );
              })}
            </View>
          </Fragment>
        );
      })}
      {compact && latestQuotaCheckedAt !== null && now - latestQuotaCheckedAt > 5 * 60_000 ? (
        <Text className="pt-0.5 text-center text-xs text-foreground-tertiary">
          <T>
            Updated <RelativeTime timestamp={new Date(latestQuotaCheckedAt).toISOString()} />
          </T>
        </Text>
      ) : null}
      {customizeOpen && onCloseCustomize ? (
        <CustomizeLimitsSheet
          groups={customizeGroups}
          hiddenKeys={hiddenKeys}
          onToggle={toggleLimitVisibility}
          onShowAll={showAllLimits}
          onClose={onCloseCustomize}
        />
      ) : null}
      {externalLinks.map((link) => (
        <View key={link.url} className="gap-3 rounded-xl border border-border-subtle p-4">
          <Text className="text-base font-t3-medium text-foreground">{link.label}</Text>
          <Text className="text-xs text-foreground-muted">{link.accounts.join(", ")}</Text>
          {link.message ? (
            <Text className="text-sm text-foreground-muted">{link.message}</Text>
          ) : null}
          <Pressable
            accessibilityRole="link"
            className="min-h-11 justify-center"
            onPress={() => void tryOpenExternalUrl(link.url)}
          >
            <Text className="text-sm font-t3-medium text-primary">
              <T>Manage usage</T>
            </Text>
          </Pressable>
        </View>
      ))}
      {notices.length > 0 || failedLabels.length > 0 ? (
        <View
          accessible
          accessibilityRole="alert"
          accessibilityLiveRegion="polite"
          className="flex-row items-start gap-2 rounded-xl border border-warning-border bg-warning px-3.5 py-3"
        >
          <SymbolView
            name="exclamationmark.triangle"
            size={16}
            tintColorClassName="accent-warning-foreground"
          />
          <View className="min-w-0 flex-1 gap-0.5">
            {notices.map((notice) => (
              <Text key={notice} className="text-sm font-t3-medium text-warning-foreground">
                {notice}
              </Text>
            ))}
            {failedLabels.length > 0 ? (
              <Text className="text-sm font-t3-medium text-warning-foreground">
                <T>
                  <Var>{failedLabels.join(", ")}</Var> could not refresh limits. Showing the last
                  known values.
                </T>
              </Text>
            ) : null}
          </View>
        </View>
      ) : null}
    </View>
  );
}

type AccountScreenProps = StaticScreenProps<{
  accountKey: string;
  windowId: string;
  windowKind: LimitPoolWindow["kind"];
  environmentIds: readonly string[] | null;
}>;

export function UsageLimitAccountScreen({ route }: AccountScreenProps) {
  const insets = useSafeAreaInsets();
  const presentations = useAtomValue(environmentPresentations.presentationsWithProvidersAtom);
  const { accountKey, windowId, windowKind, environmentIds } = route.params;
  const now = useNowMinuteMs();
  const selectedIds =
    environmentIds === null ? null : new Set(environmentIds.map((id) => EnvironmentId.make(id)));
  const selected =
    selectedIds === null
      ? presentations
      : new Map([...presentations].filter(([id]) => selectedIds.has(id)));
  const accounts = collectLimitAccounts(selected);
  const account = accounts.find((candidate) => candidate.key === accountKey);
  const pool = collectLimitPools(accounts, now)
    .find((candidate) => candidate.driver === account?.driver)
    ?.windows.find((candidate) => candidate.id === windowId && candidate.kind === windowKind);
  const window = pool?.members.find((member) => member.account.key === accountKey)?.window;
  const pacingWindow =
    account && window ? usagePaceWindow(account.driver, account.limits, window, now) : window;
  const evenPace = pacingWindow ? paceRemainingPercent(pacingWindow, now) : null;
  const announcedAt = account?.limits.announcedWeeklyResetAt;
  const pacedToAnnouncement =
    pacingWindow !== undefined &&
    announcedAt !== undefined &&
    Date.parse(pacingWindow.resetsAt ?? "") === Date.parse(announcedAt);
  const staleAfterAnnouncement =
    window?.kind === "weekly" &&
    announcedAt !== undefined &&
    Date.parse(announcedAt) <= now &&
    !(Date.parse(account?.limits.checkedAt ?? "") >= Date.parse(announcedAt));
  const reset = pool?.resets.find((candidate) => candidate.member.account.key === accountKey);
  const [revealed, setRevealed] = useState(false);
  const gt = useGT();
  return (
    <SettingsScreen title={gt("Account", { $context: "screen title" })}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerClassName="gap-5 p-5"
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
      >
        {!account || !window ? (
          <Text className="text-base text-foreground-muted">
            <T>This account is no longer reporting limits on the selected environments.</T>
          </Text>
        ) : (
          <>
            <View className="gap-2">
              <View className="flex-row items-center gap-2">
                <ProviderIcon provider={account.driver} size={24} />
                <Text className="flex-1 text-xl font-t3-bold text-foreground">
                  {account.displayName ??
                    providerClients.get(account.driver)?.label ??
                    account.driver}
                </Text>
              </View>
              {account.email ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={
                    revealed ? gt("Hide account email") : gt("Reveal account email")
                  }
                  onPress={() => setRevealed((value) => !value)}
                  className="min-h-[44px] justify-center"
                >
                  <Text className="text-sm text-foreground-muted">
                    {revealed ? account.email : "••••••@••••••"}
                  </Text>
                </Pressable>
              ) : null}
              {account.plan ? (
                <Text selectable className="text-sm text-foreground-muted">
                  {account.plan}
                </Text>
              ) : null}
            </View>
            <View className="gap-3 rounded-[24px] border-continuous bg-grouped-card p-4">
              <Text className="text-sm font-t3-medium text-foreground">{window.label}</Text>
              <Text className="text-3xl font-t3-bold tabular-nums text-foreground">
                <T>
                  <Var>{remainingPercent(window)}</Var>% left
                </T>
              </Text>
              {window.resetsAt ? (
                <Text selectable className="text-sm text-foreground-muted">
                  <T>
                    Resets{" "}
                    <Var>
                      {new Date(window.resetsAt).toLocaleString(undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </Var>
                  </T>
                </Text>
              ) : null}
              {staleAfterAnnouncement ? (
                <Text className="text-sm text-foreground-muted">
                  <T>Refresh usage to check the announced refill.</T>
                </Text>
              ) : evenPace !== null ? (
                <Text className="text-sm text-foreground-muted">
                  {pacedToAnnouncement ? (
                    <T>
                      Announced refill pace: <Var>{evenPace}</Var>% left by now
                    </T>
                  ) : pacingWindow === window ? (
                    <T>
                      Even pace: <Var>{evenPace}</Var>% left by now
                    </T>
                  ) : (
                    <T>
                      Banked reset expiry pace: <Var>{evenPace}</Var>% left by now
                    </T>
                  )}
                </Text>
              ) : null}
              {reset && reset.restoresPercent > 0 ? (
                <Text className="text-sm text-foreground-muted">
                  <T>
                    Restores <Var>{reset.restoresPercent}</Var>% of the pool
                  </T>
                </Text>
              ) : null}
            </View>
            <View className="gap-2 rounded-[24px] border-continuous bg-grouped-card p-4">
              <Text className="text-sm font-t3-medium text-foreground">
                {account.environments.length
                  ? gt("Signed in", {
                      $context: "heading for environments signed in to the account",
                    })
                  : gt("Source", { $context: "heading for where account limits come from" })}
              </Text>
              {account.environments.length ? (
                account.environments.map((environment) => (
                  <Text key={environment.environmentId} className="text-sm text-foreground-muted">
                    {environment.label}
                  </Text>
                ))
              ) : (
                <Text className="text-sm text-foreground-muted">{account.sourceLabel}</Text>
              )}
            </View>
            {account.redeem && account.limits.resetCredits ? (
              <View className="gap-3 rounded-[24px] border-continuous bg-grouped-card p-4">
                <Text className="text-sm font-t3-medium text-foreground">
                  <T>Reset credits</T>
                </Text>
                <ResetCredits
                  key={account.key}
                  environmentId={account.redeem.environmentId}
                  input={account.redeem.input}
                  credits={account.limits.resetCredits}
                  now={now}
                />
              </View>
            ) : null}
          </>
        )}
      </ScrollView>
    </SettingsScreen>
  );
}
