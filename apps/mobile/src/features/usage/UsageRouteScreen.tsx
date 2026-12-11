import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { ChatGptUsageSummary } from "./ChatGptUsageSummary";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { EnvironmentId, USAGE_CONTRACT_VERSION, type UsageProviderKind } from "@t3tools/contracts";
import { type RouteProp, useIsFocused, useRoute } from "@react-navigation/native";
import {
  updatingProvidersLabel,
  usageEnvironmentProgress,
  usageProgress,
} from "@t3tools/client-runtime/state/usage-progress";
import {
  isCompatibleUsageContractVersion,
  isModelCostUnknown,
  type DailyTotals,
  type HourlyTotals,
  type MergedUsage,
} from "@t3tools/shared/usageMerge";
import {
  enumerateDays,
  enumerateHourStarts,
  formatCount,
  formatDayShort,
  formatHourShort,
  formatPercent,
  formatTokens,
  formatUsd,
  makeWindow,
} from "@t3tools/shared/usageFormat";
import { formatUsageContractMismatch, usageSourceMessages } from "@t3tools/shared/usageFormatCopy";
import { msg, T, useGT, useMessages, Var, plural, part, type Msg } from "gt-react-native";
import { use, useRef, useState, type ReactNode } from "react";
import { View } from "react-native";
import { RefreshControl } from "../../components/ui/RefreshControl";
import Animated, { FadeIn, ReduceMotion } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { useReduceMotionEnabled } from "../../lib/appState";
import { AppText as Text } from "../../components/ui/AppText";
import { ListRowLayout } from "../../components/ui/ListRowLayout";
import { RowPressable } from "../../components/ui/RowPressable";
import { SymbolView } from "../../components/ui/AppSymbol";
import { useWorkspaceSettledContentWidth } from "../layout/workspace-content-width";
import { cn } from "../../lib/cn";
import { useFormattingLocale } from "../../i18n/formattingLocale";
import type { MessageResolver } from "../../i18n/messages";
import { PERSONAL_SHELL } from "../personal/personal-shell";
import { mobilePreferencesAtom } from "../../state/preferences";
import { SettingsScreen } from "../settings/components/SettingsScreen";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { useUsage, type EnvironmentUsageStatus } from "../../state/usage";
import { SettingsSection } from "../settings/components/SettingsSection";
import { usageAxisDayLabel, usageAxisHourLabel } from "./usageAxisLabels";
import { UsageAccessCard, type UsageAccessPrompt } from "./UsageAccessCard";
import { UsageDailyChart } from "./UsageDailyChart";
import { toggleUsageEnvironment } from "./usageEnvironmentSelection";
import { useRefreshLimits } from "./UsageLimitsSection";
import { UsageLimitsSection } from "./UsageLimitsView";
import type { UsageChartMetric } from "./usageChartData";
import {
  PROVIDER_LABEL,
  usageProviderDriver,
  useProviderColors,
  useUsageMixColors,
} from "./usageProviders";
import { ProviderIcon } from "../../components/ProviderIcon";

type UsageView = UsageChartMetric | "limits";
const VIEW_OPTIONS = [
  { value: "cost", label: msg({ context: "usage view tab" })`Cost` },
  { value: "tokens", label: msg({ context: "usage view tab" })`Tokens` },
  { value: "limits", label: msg({ context: "usage view tab, subscription limits" })`Limits` },
] as const satisfies readonly { value: UsageView; label: string | Msg }[];

const WINDOW_OPTIONS = [
  {
    value: 1,
    label: msg({ context: "short label for the past 24 hours" })`24h`,
    accessibilityLabel: msg("Past 24 hours"),
  },
  {
    value: 7,
    label: msg({ context: "short label for the past 7 days" })`7d`,
    accessibilityLabel: msg("Past 7 days"),
  },
  {
    value: 30,
    label: msg({ context: "short label for the past 30 days" })`30d`,
    accessibilityLabel: msg("Past 30 days"),
  },
  {
    value: 90,
    label: msg({ context: "short label for the past 90 days" })`90d`,
    accessibilityLabel: msg("Past 90 days"),
  },
] as const;

const CHART_HEIGHT = 180;
const WIDE_CHART_HEIGHT = 260;
// Below this the page keeps the phone's single column.
const WIDE_WIDTH = 600;
const MAX_CONTENT_WIDTH = 1080;
const providerLabel = (provider: UsageProviderKind) => PROVIDER_LABEL[provider];

export function UsageRouteScreen(props: {
  readonly workspace?: boolean;
  readonly headerTrailing?: ReactNode;
}) {
  const route = useRoute<RouteProp<{ Usage: { tab?: string } | undefined }, "Usage">>();
  return (
    <UsageScreen
      workspace={props.workspace}
      headerTrailing={props.headerTrailing}
      tabParam={route.params?.tab}
    />
  );
}

function UsageScreen(props: {
  readonly workspace?: boolean;
  readonly headerTrailing?: ReactNode;
  readonly tabParam: string | undefined;
}) {
  const gt = useGT();
  const m = useMessages();
  const viewOptions = VIEW_OPTIONS.map((option) => ({ ...option, label: m(option.label) }));
  const windowOptions = WINDOW_OPTIONS.map((option) => ({
    ...option,
    label: m(option.label),
    accessibilityLabel: m(option.accessibilityLabel),
  }));
  const insets = useSafeAreaInsets();
  const tabActivity = use(NativeWorkspaceTabActivityContext);
  const headerOnly = tabActivity?.headerOnly === true;
  const tabActive = tabActivity?.active ?? true;
  const [selection, setSelection] = useState(() => ({
    params: props.tabParam,
    view: (props.tabParam === "usage" ? "cost" : "limits") as UsageView,
  }));
  if (selection.params !== props.tabParam) {
    setSelection({
      params: props.tabParam,
      view: props.tabParam === "usage" ? "cost" : "limits",
    });
  }
  const { view } = selection;
  const setView = (view: UsageView) => setSelection({ params: props.tabParam, view });
  const [measuredWidth, setWidth] = useState(0);
  // A workspace pane knows its width in the render that resizes it; measuring lags a frame.
  const width = useWorkspaceSettledContentWidth() ?? measuredWidth;
  const wide = width >= WIDE_WIDTH;
  const [windowSelection, setWindowSelection] = useState(() => ({
    days: 30,
    window: makeWindow(30),
  }));
  const { days: windowDays, window } = windowSelection;
  const isPast24Hours = windowDays === 1;
  const [selectedEnvironmentIds, setSelectedEnvironmentIds] =
    useState<ReadonlySet<EnvironmentId> | null>(null);
  const isFocused = useIsFocused();
  const visible = isFocused && tabActive && !headerOnly;
  const { merged, environments, selectedEnvironments, isPending, refresh } = useUsage(
    window,
    selectedEnvironmentIds,
    visible && view !== "limits",
  );
  const limits = useRefreshLimits(selectedEnvironmentIds, visible && view === "limits");
  const sourceMessages = usageSourceMessages(
    selectedEnvironments.flatMap((environment) => environment.summary?.sources ?? []),
    m,
  );
  const canReadDiagnostics = selectedEnvironments.some(
    (environment) => environment.canReadDiagnostics,
  );
  const accessPrompts: UsageAccessPrompt[] = selectedEnvironments.flatMap((environment) =>
    environment.accessRequests.map((request) => ({
      ...request,
      environmentId: environment.environmentId,
      environmentLabel: environment.label,
    })),
  );

  const days = enumerateDays(window.sinceDay, window.untilDay);
  const chartDays =
    isPast24Hours && window.sinceTime !== undefined && window.untilTime !== undefined
      ? enumerateHourStarts(window.sinceTime, window.untilTime)
      : days;
  const chartTotals: readonly DailyTotals[] = isPast24Hours
    ? merged.hourly.map((hour) => ({
        day: hour.hourStart,
        costUsd: hour.costUsd,
        totalTokens: hour.totalTokens,
        byProvider: hour.byProvider,
      }))
    : merged.daily;

  const [refreshingUsage, setRefreshingUsage] = useState(false);
  const refreshingRef = useRef(false);
  const showingLimits = view === "limits";
  const metric: UsageChartMetric = view === "tokens" ? "tokens" : "cost";
  const progress = usageProgress(
    selectedEnvironments,
    {
      refreshing: refreshingUsage,
      providerLabel,
    },
    m,
  );
  const selectWindow = (days: number) => {
    setWindowSelection({
      days,
      window: makeWindow(days, undefined, days === 1 ? "hour" : "day"),
    });
  };
  const refreshWindow = () => {
    if (refreshingRef.current) return;
    const nextWindow = makeWindow(windowDays, undefined, isPast24Hours ? "hour" : "day");
    if (
      nextWindow.sinceDay !== window.sinceDay ||
      nextWindow.untilDay !== window.untilDay ||
      nextWindow.sinceTime !== window.sinceTime ||
      nextWindow.untilTime !== window.untilTime
    ) {
      setWindowSelection({ days: windowDays, window: nextWindow });
    }
    refreshingRef.current = true;
    setRefreshingUsage(true);
    void refresh(nextWindow).finally(() => {
      refreshingRef.current = false;
      setRefreshingUsage(false);
    });
  };

  const chart = {
    merged,
    days: chartDays,
    daily: chartTotals,
    metric,
    sinceDay: window.sinceDay,
    untilDay: window.untilDay,
    isPast24Hours,
    timeZone: window.timeZone,
  };
  const providers = <ProviderSection merged={merged} metric={metric} />;
  const chartTitle = isPast24Hours
    ? metric === "cost"
      ? gt`Hourly cost`
      : gt`Hourly processed tokens`
    : metric === "cost"
      ? gt`Daily cost`
      : gt`Daily processed tokens`;
  const summary = (
    <View className="gap-5">
      <UsageSummary merged={merged} metric={metric} />
      <ChatGptUsageSummary selectedEnvironmentIds={selectedEnvironmentIds} />
      {providers}
    </View>
  );

  const [customizeLimitsOpen, setCustomizeLimitsOpen] = useState(false);
  const preferencesResult = useAtomValue(mobilePreferencesAtom);
  const hiddenLimitsCount = AsyncResult.isSuccess(preferencesResult)
    ? (preferencesResult.value.hiddenUsageLimitKeys?.length ?? 0)
    : 0;

  const showEnvironmentFilter = PERSONAL_SHELL
    ? environments.length > 1 || selectedEnvironmentIds !== null
    : environments.length > 0 || selectedEnvironmentIds !== null;
  const showCustomizeLimits = PERSONAL_SHELL && showingLimits;
  const environmentMenu = {
    title: gt`Filter usage environments`,
    icon:
      selectedEnvironmentIds === null
        ? ("line.3.horizontal.decrease" as const)
        : ("line.3.horizontal.decrease.circle.fill" as const),
    items: [
      {
        id: "all",
        title: gt`All environments`,
        selected: selectedEnvironmentIds === null,
        onPress: () => setSelectedEnvironmentIds(null),
      },
      ...environments.map((environment) => ({
        id: `environment:${environment.environmentId}`,
        title: environment.label,
        subtitle: usageEnvironmentStatus(environment, refreshingUsage, m),
        selected:
          selectedEnvironmentIds === null || selectedEnvironmentIds.has(environment.environmentId),
        onPress: () =>
          setSelectedEnvironmentIds((selected) =>
            toggleUsageEnvironment(selected, environments, environment.environmentId),
          ),
      })),
    ],
  };

  return (
    <SettingsScreen
      title={gt({ context: "screen title" })`Usage`}
      actions={
        showCustomizeLimits
          ? [
              {
                accessibilityLabel: gt`Customize visible limits`,
                icon: "slider.horizontal.3",
                selected: hiddenLimitsCount > 0,
                onPress: () => setCustomizeLimitsOpen(true),
              },
            ]
          : undefined
      }
      menus={showEnvironmentFilter ? [environmentMenu] : []}
      trailing={props.headerTrailing}
      workspaceRoot={props.workspace}
    >
      {headerOnly ? null : (
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerClassName="px-5 pt-4"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
          onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
          refreshControl={
            showingLimits || canReadDiagnostics ? (
              <RefreshControl
                refreshing={showingLimits ? limits.refreshing : refreshingUsage}
                onRefresh={showingLimits ? () => void limits.refresh() : refreshWindow}
              />
            ) : undefined
          }
        >
          <View className="w-full gap-6 self-center" style={{ maxWidth: MAX_CONTENT_WIDTH }}>
            {wide && !showingLimits ? (
              <View className="flex-row items-center gap-3">
                <SegmentedControl
                  options={windowOptions}
                  selected={windowDays}
                  onSelect={selectWindow}
                  size="compact"
                  className="flex-1"
                />
                <SegmentedControl
                  options={viewOptions}
                  selected={view}
                  onSelect={setView}
                  size="compact"
                  role="tab"
                  className="flex-1"
                />
              </View>
            ) : (
              <SegmentedControl
                options={viewOptions}
                selected={view}
                onSelect={setView}
                size={wide ? "compact" : undefined}
                role="tab"
              />
            )}
            <Animated.View
              key={showingLimits ? "limits" : "usage"}
              entering={FadeIn.duration(160).reduceMotion(ReduceMotion.System)}
              className="gap-6"
            >
              {accessPrompts.length > 0 ? (
                <UsageAccessCard prompts={accessPrompts} />
              ) : showingLimits ? (
                <UsageLimitsSection
                  now={limits.now}
                  failedLabels={limits.failedLabels}
                  selectedEnvironmentIds={selectedEnvironmentIds}
                  customizeOpen={customizeLimitsOpen}
                  showCustomizeInline={!showCustomizeLimits}
                  onOpenCustomize={() => setCustomizeLimitsOpen(true)}
                  onCloseCustomize={() => setCustomizeLimitsOpen(false)}
                />
              ) : (
                <>
                  {wide ? null : (
                    <SegmentedControl
                      options={windowOptions}
                      selected={windowDays}
                      onSelect={selectWindow}
                      size="compact"
                    />
                  )}
                  {merged.duplicateSources.length > 0 ? (
                    <Text className="text-sm text-foreground-muted">
                      <T>
                        Counted once across environments sharing a transcript directory:{" "}
                        <Var>{merged.duplicateSources.join(", ")}</Var>
                      </T>
                    </Text>
                  ) : null}
                  {isPending ? (
                    <Text className="py-16 text-center text-base text-foreground-muted">
                      <T>Scanning provider transcripts…</T>
                    </Text>
                  ) : selectedEnvironments.length === 0 ? (
                    <Text className="py-16 text-center text-base text-foreground-muted">
                      {environments.length === 0
                        ? gt`Connect an environment to see usage.`
                        : gt`Select an environment to see usage.`}
                    </Text>
                  ) : !canReadDiagnostics ? (
                    <View className="gap-2 py-16">
                      {selectedEnvironments.map((environment) => (
                        <Text
                          key={environment.environmentId}
                          className="text-center text-base text-foreground-muted"
                        >
                          {selectedEnvironments.length > 1 ? `${environment.label}: ` : null}
                          {environment.error}
                        </Text>
                      ))}
                    </View>
                  ) : (
                    <>
                      {sourceMessages.map((message) => (
                        <Text key={message} className="text-sm text-foreground-muted">
                          {message}
                        </Text>
                      ))}
                      <UsageUpdating dimmed={progress.dimmed} label={progress.label}>
                        {wide ? (
                          <View className="flex-row gap-6">
                            <View className="w-72">{summary}</View>
                            <View className="min-w-0 flex-1">
                              <ChartCard
                                {...chart}
                                height={WIDE_CHART_HEIGHT}
                                fill
                                title={chartTitle}
                              />
                            </View>
                          </View>
                        ) : (
                          <>
                            {summary}
                            <ChartCard {...chart} height={CHART_HEIGHT} title={chartTitle} />
                          </>
                        )}
                        <DetailedUsageSection>
                          <TotalsSection
                            merged={merged}
                            columns={width >= 900 ? 5 : wide ? 3 : 2}
                          />
                          <CostSection merged={merged} metric={metric} wide={wide} />
                          <BreakdownSection
                            merged={merged}
                            metric={metric}
                            hourly={isPast24Hours}
                            timeZone={window.timeZone}
                          />
                        </DetailedUsageSection>
                      </UsageUpdating>
                    </>
                  )}
                </>
              )}
            </Animated.View>
          </View>
        </ScrollView>
      )}
    </SettingsScreen>
  );
}

function DetailedUsageSection({ children }: { readonly children: ReactNode }) {
  const gt = useGT();
  const [expanded, setExpanded] = useState(false);
  if (!PERSONAL_SHELL) return <>{children}</>;
  return (
    <View className="gap-4">
      <SettingsSection>
        <RowPressable
          accessibilityRole="button"
          accessibilityLabel={gt`Detailed statistics`}
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((current) => !current)}
          className="bg-grouped-card"
        >
          <ListRowLayout
            label={gt`Detailed statistics`}
            accessory={
              <SymbolView
                name={expanded ? "chevron.up" : "chevron.down"}
                size={16}
                tintColorClassName="accent-chevron"
                type="monochrome"
                weight="semibold"
              />
            }
          />
        </RowPressable>
      </SettingsSection>
      {expanded ? <View className="gap-6">{children}</View> : null}
    </View>
  );
}

function UsageUpdating({
  dimmed,
  label,
  children,
}: {
  readonly dimmed: boolean;
  readonly label: string | null;
  readonly children: ReactNode;
}) {
  const reduceMotion = useReduceMotionEnabled();
  // The delay keeps a quick refresh from flashing the content.
  const dimStyle = {
    opacity: dimmed ? 0.5 : 1,
    transitionProperty: "opacity",
    transitionDuration: reduceMotion ? 0 : 150,
    transitionDelay: dimmed ? 150 : 0,
  } as const;

  return (
    <View>
      <Animated.View style={dimStyle} className="gap-6" accessibilityState={{ busy: dimmed }}>
        {children}
      </Animated.View>
      {label !== null ? (
        <Animated.View
          entering={FadeIn.delay(150).duration(150).reduceMotion(ReduceMotion.System)}
          accessibilityLiveRegion="polite"
          pointerEvents="none"
          className="absolute right-4 top-4 h-5 max-w-[55%] flex-row items-center gap-1.5"
        >
          <AppActivityIndicator size="small" colorClassName="accent-adaptive-sky-600-400" />
          <Text className="shrink text-sm text-adaptive-sky-600-400" numberOfLines={1}>
            {label}
          </Text>
        </Animated.View>
      ) : null}
    </View>
  );
}

function ChartCard(props: {
  readonly merged: MergedUsage;
  readonly days: readonly string[];
  readonly daily: readonly DailyTotals[];
  readonly metric: UsageChartMetric;
  readonly sinceDay: string;
  readonly untilDay: string;
  readonly isPast24Hours: boolean;
  readonly timeZone: string;
  readonly height: number;
  readonly title: string;
  /** Grows the chart past `height` to match a taller neighbouring column. */
  readonly fill?: boolean;
}) {
  const { merged, metric } = props;
  const colors = useProviderColors();
  const locale = useFormattingLocale();
  const hasActivity = props.daily.some((period) => period.totalTokens > 0);
  const [fillHeight, setFillHeight] = useState(0);
  const height = props.fill ? Math.max(fillHeight, props.height) : props.height;
  const chart = hasActivity ? (
    <UsageDailyChart days={props.days} daily={props.daily} metric={metric} height={height} />
  ) : (
    <View style={{ height }} className="items-center justify-center">
      <Text className="text-base text-foreground-muted">
        <T>No activity in this window.</T>
      </Text>
    </View>
  );

  return (
    <View
      className={`gap-4 rounded-[24px] border-continuous bg-grouped-card p-4${props.fill ? " flex-1" : ""}`}
    >
      <Text className="text-sm font-t3-medium text-foreground">{props.title}</Text>

      {props.fill ? (
        // Absolute so the measured slot can shrink again when the neighbour gets shorter.
        <View
          className="flex-1"
          style={{ minHeight: props.height }}
          onLayout={(event) => setFillHeight(event.nativeEvent.layout.height)}
        >
          <View className="absolute inset-0">{chart}</View>
        </View>
      ) : (
        chart
      )}

      <View className="gap-2">
        <View className="flex-row items-center justify-between">
          <Text className="text-xs text-foreground-tertiary">
            {props.isPast24Hours
              ? usageAxisHourLabel(props.days[0] ?? "", locale, props.timeZone)
              : usageAxisDayLabel(props.sinceDay, locale)}
          </Text>
          <Text className="text-xs text-foreground-tertiary">
            {props.isPast24Hours
              ? usageAxisHourLabel(props.days[props.days.length - 1] ?? "", locale, props.timeZone)
              : usageAxisDayLabel(props.untilDay, locale)}
          </Text>
        </View>
        <View className="flex-row flex-wrap items-center gap-x-4 gap-y-1">
          {merged.providers.map((provider) => (
            <View key={provider.provider} className="flex-row items-center gap-1.5">
              <View
                className="size-2 rounded-full"
                style={{ backgroundColor: colors[provider.provider] }}
              />
              <Text className="text-xs text-foreground-muted">
                {PROVIDER_LABEL[provider.provider]}
              </Text>
            </View>
          ))}
        </View>
      </View>
    </View>
  );
}

function UsageSummary(props: { readonly merged: MergedUsage; readonly metric: UsageChartMetric }) {
  const { merged, metric } = props;
  const gt = useGT();
  const locale = useFormattingLocale();
  return (
    <View className="gap-1">
      <Text className="text-4xl font-t3-semibold tabular-nums text-foreground">
        {metric === "cost"
          ? formatUsd(merged.costUsd, locale)
          : formatTokens(merged.totalTokens, locale)}
      </Text>
      <Text className="text-xs text-foreground-muted">
        {gt`${plural(
          { count: merged.sessions },
          {
            one: part`${{ formatted: formatCount(merged.sessions, locale) }} session`,
            other: part`${{ formatted: formatCount(merged.sessions, locale) }} sessions`,
          },
        )}`}
        {metric === "cost" ? ` · ${gt`API estimate`}` : null}
      </Text>
      {metric === "cost" && merged.costQuality.unpricedShare > 0 ? (
        <Text className="text-xs text-foreground-muted">
          <T>
            API estimate excludes{" "}
            <Var>{formatPercent(merged.costQuality.unpricedShare, undefined, locale)}</Var> unpriced
            records.
          </T>
        </Text>
      ) : null}
    </View>
  );
}

function ProviderSection(props: {
  readonly merged: MergedUsage;
  readonly metric: UsageChartMetric;
}) {
  const { merged, metric } = props;
  const colors = useProviderColors();
  const gt = useGT();
  const locale = useFormattingLocale();
  if (merged.providers.length === 0) return null;

  // Hermes lacks toSorted.
  const ordered = [...merged.providers].sort((a, b) =>
    metric === "cost" ? b.costUsd - a.costUsd : b.totalTokens - a.totalTokens,
  );

  return (
    <View className="gap-4">
      {ordered.map((provider) => {
        const share = metric === "cost" ? provider.costShare : provider.tokenShare;
        return (
          <View key={provider.provider} className="gap-1">
            <View className="flex-row items-baseline justify-between gap-4">
              <View className="min-w-0 flex-1 flex-row items-center gap-2">
                <View
                  className="size-2 rounded-full"
                  style={{ backgroundColor: colors[provider.provider] }}
                />
                <ProviderIcon provider={usageProviderDriver(provider.provider)} size={16} />
                <Text numberOfLines={1} className="shrink text-sm text-foreground">
                  {PROVIDER_LABEL[provider.provider]}
                </Text>
                <Text className="text-[11px] tabular-nums text-foreground-muted">
                  {gt`${plural(
                    { count: provider.sessions },
                    {
                      one: part`${{ formatted: formatCount(provider.sessions, locale) }} session`,
                      other: part`${{ formatted: formatCount(provider.sessions, locale) }} sessions`,
                    },
                  )}`}
                </Text>
              </View>
              <Text className="text-sm font-t3-medium tabular-nums text-foreground">
                {metric === "cost"
                  ? formatUsd(provider.costUsd, locale)
                  : formatTokens(provider.totalTokens, locale)}
              </Text>
            </View>
            <Text className="text-xs text-foreground-muted">
              {metric === "cost"
                ? gt`${{ share: formatPercent(share, undefined, locale) }} of cost · ${{ tokens: formatTokens(provider.totalTokens, locale) }} ${plural(
                    { n: Math.round(provider.totalTokens) },
                    {
                      one: "token",
                      other: "tokens",
                    },
                  )}`
                : gt`${{ share: formatPercent(share, undefined, locale) }} of tokens · ${{ cost: formatUsd(provider.costUsd, locale) }}`}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

function TotalsSection(props: { readonly merged: MergedUsage; readonly columns: number }) {
  const { merged } = props;
  const gt = useGT();
  const locale = useFormattingLocale();
  return (
    <SettingsSection title={gt`Totals`}>
      <View className="flex-row flex-wrap">
        <MetricCell
          columns={props.columns}
          label={gt`Processed tokens`}
          value={formatTokens(merged.totalTokens, locale)}
        />
        <MetricCell
          columns={props.columns}
          label={gt`Cached input`}
          value={formatTokens(merged.cachedInputTokens, locale)}
        />
        <MetricCell
          columns={props.columns}
          label={gt`Uncached input`}
          value={formatTokens(merged.uncachedInputTokens, locale)}
        />
        <MetricCell
          columns={props.columns}
          label={gt({ context: "output tokens" })`Output`}
          value={formatTokens(merged.outputTokens, locale)}
        />
        <MetricCell
          columns={props.columns}
          label={gt`Cache savings`}
          value={formatUsd(merged.costQuality.cacheSavingsUsd, locale)}
        />
      </View>
    </SettingsSection>
  );
}

function CostSection(props: {
  readonly merged: MergedUsage;
  readonly metric: UsageChartMetric;
  readonly wide: boolean;
}) {
  const { categoryCost, speedCost } = props.merged;
  const colors = useUsageMixColors();
  const gt = useGT();
  const locale = useFormattingLocale();
  if (props.merged.totalTokens <= 0) return null;
  const dollars = (value: number) => formatUsd(value, locale);
  if (props.metric === "tokens") {
    const { merged } = props;
    return (
      <View className="overflow-hidden rounded-[24px] border-continuous bg-grouped-card">
        <ShareBar
          label={gt`Tokens by type`}
          format={formatTokens}
          segments={[
            {
              label: gt({ context: "input tokens" })`Input`,
              value: merged.uncachedInputTokens,
              color: colors.input,
            },
            { label: gt`Cache read`, value: merged.cachedInputTokens, color: colors.cacheRead },
            {
              label: gt`Cache write`,
              value: merged.cacheCreationTokens,
              color: colors.cacheWrite,
            },
            {
              label: gt({ context: "output tokens" })`Output`,
              value: merged.outputTokens,
              color: colors.output,
            },
          ]}
        />
      </View>
    );
  }
  const byType = [
    {
      label: gt({ context: "input tokens" })`Input`,
      value: categoryCost.input,
      color: colors.input,
    },
    { label: gt`Cache read`, value: categoryCost.cacheRead, color: colors.cacheRead },
    { label: gt`Cache write`, value: categoryCost.cacheWrite, color: colors.cacheWrite },
    {
      label: gt({ context: "output tokens" })`Output`,
      value: categoryCost.output,
      color: colors.output,
    },
    // Reported cost with no rates to split it, or from older servers. Below a
    // cent it is rounding, not usage.
    {
      label: gt({ context: "cost category" })`Other`,
      value: categoryCost.unsplit >= 0.005 ? categoryCost.unsplit : 0,
      color: colors.other,
    },
  ];
  const bySpeed = [
    {
      label: gt({ context: "model speed tier" })`Standard`,
      value: speedCost.standard,
      color: colors.standard,
    },
    {
      label: gt({ context: "model speed tier" })`Fast`,
      value: speedCost.fast,
      color: colors.fast,
    },
    {
      label: gt({ context: "model speed tier" })`Ultrafast`,
      value: speedCost.ultrafast,
      color: colors.ultrafast,
    },
  ];

  return (
    <View
      className={cn(
        "overflow-hidden rounded-[24px] border-continuous bg-grouped-card",
        props.wide && "flex-row",
      )}
    >
      <View className={props.wide ? "min-w-0 flex-1" : undefined}>
        <ShareBar label={gt`Cost by type`} segments={byType} format={dollars} />
      </View>
      {speedCost.fast + speedCost.ultrafast > 0 ? (
        <View
          className={
            props.wide
              ? "min-w-0 flex-1 border-l border-border-subtle"
              : "border-t border-border-subtle"
          }
        >
          <ShareBar
            label={gt`Cost by speed`}
            segments={bySpeed}
            format={dollars}
            aside={gt`Premium ${{ cost: dollars(speedCost.premium) }}`}
          />
        </View>
      ) : null}
    </View>
  );
}

function ShareBar(props: {
  readonly label: string;
  readonly segments: readonly { label: string; value: number; color: string }[];
  readonly format: (value: number) => string;
  readonly aside?: string;
}) {
  const visible = props.segments.filter((segment) => segment.value > 0);
  const total = visible.reduce((sum, segment) => sum + segment.value, 0);
  if (total <= 0) return null;

  return (
    <View className="gap-3 p-4">
      <View className="flex-row items-baseline justify-between gap-3">
        <Text className="text-sm font-t3-medium text-foreground">{props.label}</Text>
        {props.aside ? (
          <Text className="text-xs tabular-nums text-foreground-muted">{props.aside}</Text>
        ) : null}
      </View>
      <View className="h-2 flex-row gap-0.5">
        {visible.map((segment) => (
          <View
            key={segment.label}
            className="h-full rounded-sm"
            // Grow by percent share: flex-grow values summing under 1 leave part of the track empty.
            style={{ flex: (segment.value / total) * 100, backgroundColor: segment.color }}
          />
        ))}
      </View>
      <View className="flex-row flex-wrap gap-x-4 gap-y-1.5">
        {visible.map((segment) => (
          <View key={segment.label} className="flex-row items-center gap-1.5">
            <View className="size-2 rounded-sm" style={{ backgroundColor: segment.color }} />
            <Text className="text-sm text-foreground-muted">{segment.label}</Text>
            <Text className="text-sm tabular-nums text-foreground">
              {props.format(segment.value)}
            </Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function MetricCell(props: {
  readonly label: string;
  readonly value: string;
  readonly columns: number;
}) {
  return (
    <View className="gap-0.5 p-4" style={{ width: `${100 / props.columns}%` }}>
      <Text className="text-xs text-foreground-muted">{props.label}</Text>
      <Text className="text-base font-t3-medium tabular-nums text-foreground">{props.value}</Text>
    </View>
  );
}

/** The Mac's Breakdown: models ranked, or one row per day or hour. */
function BreakdownSection(props: {
  readonly merged: MergedUsage;
  readonly metric: UsageChartMetric;
  readonly hourly: boolean;
  readonly timeZone: string;
}) {
  const { merged, metric } = props;
  const colors = useProviderColors();
  const gt = useGT();
  const locale = useFormattingLocale();
  const [breakdown, setBreakdown] = useState<"model" | "time">("model");
  // Hermes lacks toSorted.
  const models =
    metric === "tokens"
      ? [...merged.models].sort((a, b) => b.totalTokens - a.totalTokens || b.costUsd - a.costUsd)
      : merged.models;
  const peak = models.reduce(
    (most, model) => Math.max(most, metric === "tokens" ? model.totalTokens : model.costUsd),
    0,
  );
  const periods: readonly (DailyTotals | HourlyTotals)[] = [
    ...(props.hourly ? merged.hourly : merged.daily),
  ].reverse();
  const header = (cells: readonly string[]) => (
    <View className="flex-row items-center gap-3 border-b border-border-subtle px-4 py-2">
      {cells.map((cell, index) => (
        <Text
          key={cell}
          className={cn(
            "text-xs text-foreground-muted",
            index === 1 ? "min-w-0 flex-1" : index === 0 ? "w-5" : "w-20 text-right",
          )}
        >
          {cell}
        </Text>
      ))}
    </View>
  );
  const empty = (
    <Text className="py-6 text-center text-sm text-foreground-muted">
      <T>No activity in this window.</T>
    </Text>
  );
  return (
    <View className="gap-3">
      <View className="flex-row items-center justify-between gap-3">
        <Text className="text-sm font-t3-medium text-foreground">
          <T>Breakdown</T>
        </Text>
        <SegmentedControl
          options={[
            { value: "model" as const, label: gt`Model` },
            { value: "time" as const, label: props.hourly ? gt`Hour` : gt`Day` },
          ]}
          selected={breakdown}
          onSelect={setBreakdown}
          size="compact"
          className="w-40"
        />
      </View>
      <View className="overflow-hidden rounded-[24px] border-continuous bg-grouped-card">
        {breakdown === "model" ? (
          <>
            {header(["#", gt`Model`, gt`Cost`, gt`Tokens`])}
            {models.length === 0
              ? empty
              : models.map((model, index) => {
                  const value = metric === "tokens" ? model.totalTokens : model.costUsd;
                  return (
                    <View
                      key={`${model.provider}:${model.model}`}
                      className={cn(
                        "flex-row items-center gap-3 px-4 py-2.5",
                        index > 0 && "border-t border-border-subtle",
                      )}
                    >
                      <Text className="w-5 text-xs tabular-nums text-foreground-muted">
                        {index + 1}
                      </Text>
                      <View className="min-w-0 flex-1 gap-1.5">
                        <View className="flex-row items-center gap-2">
                          <ProviderIcon provider={usageProviderDriver(model.provider)} size={14} />
                          <Text numberOfLines={1} className="shrink text-sm text-foreground">
                            {model.model}
                          </Text>
                        </View>
                        {value > 0 && peak > 0 ? (
                          <View className="h-0.5 max-w-48">
                            <View
                              className="h-full rounded-full"
                              style={{
                                width: `${Math.max(4, (value / peak) * 100)}%`,
                                backgroundColor: colors[model.provider],
                              }}
                            />
                          </View>
                        ) : null}
                      </View>
                      <Text
                        numberOfLines={1}
                        className="w-20 text-right text-sm tabular-nums text-foreground"
                      >
                        {isModelCostUnknown(model)
                          ? gt({ context: "model with no known price" })`Unpriced`
                          : formatUsd(model.costUsd, locale)}
                      </Text>
                      <Text
                        numberOfLines={1}
                        className="w-20 text-right text-sm tabular-nums text-foreground-muted"
                      >
                        {formatTokens(model.totalTokens, locale)}
                      </Text>
                    </View>
                  );
                })}
          </>
        ) : (
          <>
            {header(["", props.hourly ? gt`Hour` : gt`Day`, gt`Total`, gt`Tokens`])}
            {periods.length === 0
              ? empty
              : periods.map((period, index) => (
                  <View
                    key={"hourStart" in period ? period.hourStart : period.day}
                    className={cn(
                      "flex-row items-center gap-3 px-4 py-2",
                      index > 0 && "border-t border-border-subtle",
                    )}
                  >
                    <View className="w-5" />
                    <View className="min-w-0 flex-1 gap-0.5">
                      <Text className="text-sm text-foreground">
                        {"hourStart" in period
                          ? formatHourShort(period.hourStart, props.timeZone, undefined, locale)
                          : formatDayShort(period.day, locale)}
                      </Text>
                      {merged.providers.length > 1 ? (
                        <Text className="text-[11px] tabular-nums text-foreground-muted">
                          {merged.providers
                            .map(
                              ({ provider }) =>
                                `${PROVIDER_LABEL[provider]} ${formatUsd(
                                  period.byProvider.get(provider)?.costUsd ?? 0,
                                  locale,
                                )}`,
                            )
                            .join(" · ")}
                        </Text>
                      ) : null}
                    </View>
                    <Text
                      numberOfLines={1}
                      className="w-20 text-right text-sm tabular-nums text-foreground"
                    >
                      {formatUsd(period.costUsd, locale)}
                    </Text>
                    <Text
                      numberOfLines={1}
                      className="w-20 text-right text-sm tabular-nums text-foreground-muted"
                    >
                      {formatTokens(period.totalTokens, locale)}
                    </Text>
                  </View>
                ))}
          </>
        )}
      </View>
    </View>
  );
}

function usageEnvironmentStatus(
  environment: EnvironmentUsageStatus,
  refreshing: boolean,
  resolve: MessageResolver,
): string {
  if (
    environment.summary &&
    !isCompatibleUsageContractVersion(environment.summary.contractVersion, USAGE_CONTRACT_VERSION)
  ) {
    return formatUsageContractMismatch(
      environment.label,
      {
        direction:
          environment.summary.contractVersion < USAGE_CONTRACT_VERSION
            ? "serverBehind"
            : "clientBehind",
      },
      resolve,
    );
  }
  if (environment.error)
    return environment.summary
      ? resolve(msg`${{ error: environment.error }} Showing saved totals.`)
      : environment.error;
  if (!environment.isConnected)
    return environment.summary
      ? resolve(msg("Disconnected · showing saved usage"))
      : resolve(msg("Waiting for connection…"));
  const progress = usageEnvironmentProgress(environment, refreshing);
  if (progress.phase === "loading") return resolve(msg("Loading usage…"));
  if (progress.phase === "stale") return resolve(msg("Updating usage…"));
  if (progress.phase === "partway")
    return updatingProvidersLabel(progress.providers, providerLabel, resolve);
  return resolve(msg("Usage up to date"));
}
