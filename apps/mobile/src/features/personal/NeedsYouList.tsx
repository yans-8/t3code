import { useNavigation } from "@react-navigation/native";
import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { resolveNeedsYouReason } from "@t3tools/client-runtime/personal/needs-you";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { canSnooze } from "@t3tools/client-runtime/state/thread-settled";
import * as Haptics from "expo-haptics";
import { useGT, useMessages } from "gt-react-native";
import { Fragment, useRef, useState } from "react";
import { ActionSheetIOS, Platform, Pressable, View, useWindowDimensions } from "react-native";
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable";

import { RelativeTime } from "../../components/RelativeTime";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { useNowAfter, useNowMinuteMs } from "../../lib/clock";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import { threadCanArchive } from "../home/threadArchive";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { useThreadListActions } from "../home/useThreadListActions";
import { CustomSnoozeSheet } from "../threads/CustomSnoozeSheet";
import {
  resolveThreadListV2SnoozeGateExpiryMs,
  resolveThreadListV2SnoozeMenuSelection,
  resolveThreadListV2SnoozePresets,
} from "../threads/threadListV2";
import { dismissStuckThread, type NeedsYouEntry, useStuckThread } from "./needs-you-state";
import { useRestartStuckThread } from "./useRestartStuckThread";

/** Finger-sized, like every control on the phone layout. */
const TOUCH_TARGET = 44;

export function partitionNeedsYouQueue(queue: ReadonlyArray<NeedsYouEntry>): {
  readonly blocking: ReadonlyArray<NeedsYouEntry>;
  readonly completions: ReadonlyArray<NeedsYouEntry>;
} {
  const blocking: NeedsYouEntry[] = [];
  const completions: NeedsYouEntry[] = [];
  for (const entry of queue) {
    if (entry.reviewCompletion) completions.push(entry);
    else blocking.push(entry);
  }
  return { blocking, completions };
}

/**
 * Threads waiting on the user, oldest first, each with its one-line reason. Blocking items
 * sit above finished runs when both exist. Swiping right archives; swiping left snoozes.
 */
export function NeedsYouList(props: {
  readonly queue: ReadonlyArray<NeedsYouEntry>;
  readonly onOpen: (entry: NeedsYouEntry) => void;
  readonly selectedKey?: string | null;
  readonly compact?: boolean;
  readonly surface?: "screen" | "drawer";
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const [listed, setListed] = useState(() => props.queue.map((entry) => entry.key));
  const visible = listed.flatMap((key) => props.queue.find((entry) => entry.key === key) ?? []);
  const hasList = visible.length > 0;
  const fresh = hasList ? props.queue.length - visible.length : 0;
  if (!hasList && props.queue.length > 0) setListed(props.queue.map((entry) => entry.key));
  const reveal =
    fresh > 0 ? (
      <Pressable
        accessibilityRole="button"
        className="min-h-11 justify-center px-5"
        onPress={() => setListed(props.queue.map((entry) => entry.key))}
      >
        <Text textRole="footnote">{gt("Show new items ({count})", { count: fresh })}</Text>
      </Pressable>
    ) : null;
  const openSwipeable = useRef<SwipeableMethods | null>(null);
  const actions = useThreadListActions();
  const visitThread = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  const { restart, restartingKeys } = useRestartStuckThread();
  const surface = props.surface ?? "screen";
  const { blocking, completions } = partitionNeedsYouQueue(hasList ? visible : props.queue);
  const showSections = blocking.length > 0 && completions.length > 0;

  const markRead = (thread: EnvironmentThreadShell, sinceMs: number) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    const visitedMs = Math.max(new Date().getTime(), sinceMs);
    void visitThread({
      environmentId: thread.environmentId,
      input: {
        threadId: thread.id,
        visitedAt: new Date(visitedMs).toISOString(),
      },
    });
  };

  const renderGroup = (entries: ReadonlyArray<NeedsYouEntry>) =>
    entries.map((entry, index) => (
      <Fragment key={entry.key}>
        <NeedsYouRow
          entry={entry}
          compact={props.compact === true}
          surface={surface}
          selected={props.selectedKey === entry.key}
          restarting={restartingKeys.has(entry.key)}
          onPeek={() =>
            navigation.navigate("ThreadInspectorFullscreen", {
              environmentId: entry.ref.environmentId,
              threadId: entry.ref.threadId,
            })
          }
          onOpen={() => {
            openSwipeable.current?.close();
            props.onOpen(entry);
          }}
          onArchive={(thread) => void actions.archiveThread(thread)}
          onSnooze={(thread, until) => void actions.snoozeThread(thread, until)}
          onMarkRead={(thread) => markRead(thread, entry.sinceMs)}
          onRestart={restart}
          onSwipeableWillOpen={(methods) => {
            if (openSwipeable.current !== methods) openSwipeable.current?.close();
            openSwipeable.current = methods;
          }}
          onSwipeableClose={(methods) => {
            if (openSwipeable.current === methods) openSwipeable.current = null;
          }}
        />
        {index < entries.length - 1 ? (
          <View className="ml-5 border-b border-border-subtle" />
        ) : null}
      </Fragment>
    ));

  if (!showSections) {
    return (
      <View>
        {renderGroup(blocking.length > 0 ? blocking : completions)}
        {reveal}
      </View>
    );
  }

  return (
    <View>
      <View className="flex-row items-baseline gap-2 px-5 pb-1 pt-2">
        <Text className="font-t3-semibold text-xs uppercase tracking-wide text-foreground-muted">
          {gt("Waiting on you")}
        </Text>
        <Text className="text-xs text-foreground-muted">{String(blocking.length)}</Text>
      </View>
      {renderGroup(blocking)}
      <View className="mt-3 flex-row items-baseline gap-2 px-5 pb-1 pt-2">
        <Text className="font-t3-semibold text-xs uppercase tracking-wide text-foreground-muted">
          {gt("Finished runs")}
        </Text>
        <Text className="text-xs text-foreground-muted">{String(completions.length)}</Text>
      </View>
      {renderGroup(completions)}
      {reveal}
    </View>
  );
}

function NeedsYouRow(props: {
  readonly entry: NeedsYouEntry;
  readonly compact: boolean;
  readonly surface: "screen" | "drawer";
  readonly selected: boolean;
  readonly restarting: boolean;
  readonly onOpen: () => void;
  readonly onPeek: () => void;
  readonly onArchive: (thread: EnvironmentThreadShell) => void;
  readonly onSnooze: (thread: EnvironmentThreadShell, snoozedUntil: string) => void;
  readonly onMarkRead: (thread: EnvironmentThreadShell) => void;
  readonly onRestart: (
    thread: EnvironmentThreadShell,
    runId: NonNullable<ReturnType<typeof useStuckThread>>["runId"],
  ) => Promise<void>;
  readonly onSwipeableWillOpen: (methods: SwipeableMethods) => void;
  readonly onSwipeableClose: (methods: SwipeableMethods) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { width } = useWindowDimensions();
  const { colors } = useControlTheme();
  const thread = useQuietThreadShell(props.entry.ref);
  const project = useProject(
    thread ? scopeProjectRef(thread.environmentId, thread.projectId) : null,
  );
  const canOperateThread = useEnvironmentScope(
    props.entry.ref.environmentId,
    AuthOrchestrationOperateScope,
  );
  const stuck = useStuckThread(props.entry.key);
  const minuteNowMs = useNowMinuteMs();
  const listEnvironments = useAtomValue(threadListEnvironmentsAtom);
  const [customSnoozeOpen, setCustomSnoozeOpen] = useState(false);
  const rightOnlySwipeRef = useRef<SwipeableMethods | null>(null);
  const snoozeSupported =
    thread !== null && listEnvironments.snoozeEnvironmentIds.has(thread.environmentId);
  // As on the thread list: the snooze gate only opens when a queued turn's grace window ends.
  const snoozeGateExpiryMs =
    thread !== null && snoozeSupported
      ? resolveThreadListV2SnoozeGateExpiryMs(thread, { now: thread.latestUserMessageAt ?? "" })
      : null;
  const nowMs = useNowAfter(snoozeGateExpiryMs === null ? null : snoozeGateExpiryMs + 1);
  if (thread === null) return null;

  const isStuck = stuck !== null;
  const isCompletion = props.entry.reviewCompletion === true && !isStuck;
  const stuckMinutes = isStuck
    ? Math.max(1, Math.floor((minuteNowMs - stuck.lastEventAt) / 60_000))
    : 0;
  const reason = resolveNeedsYouReason(thread);
  const reasonText =
    props.entry.heldReason ??
    (isStuck
      ? gt("Stuck · {minutes}m", { minutes: stuckMinutes })
      : reason !== null
        ? m(reason)
        : isCompletion
          ? gt("Review the result")
          : gt("No progress", {
              $context: "a running thread that has sent nothing new for a while",
            }));
  const projectName =
    project === null ? null : project.isScratch ? gt("No project") : project.title;
  const sinceIso = new Date(props.entry.sinceMs).toISOString();

  const snoozePresetSettings = listEnvironments.snoozePresetsByEnvironmentId.get(
    thread.environmentId,
  );
  const now = new Date(nowMs).toISOString();
  const snoozable = snoozeSupported && canSnooze(thread, { now });
  const snoozePresets = resolveThreadListV2SnoozePresets(
    { secondary: snoozable ? "snooze" : null, now, presets: snoozePresetSettings },
    m,
  );

  const onSnoozeEvent = (event: string) => {
    if (event === "snooze:custom") {
      setCustomSnoozeOpen(true);
      return;
    }
    const selection = resolveThreadListV2SnoozeMenuSelection({
      event,
      displayedPresets: snoozePresets,
      now: new Date(),
      presets: snoozePresetSettings,
    });
    if (selection._tag === "selected") props.onSnooze(thread, selection.preset.snoozedUntil);
    else if (selection._tag === "expired")
      Dialog.alert(
        gt("Could not snooze thread"),
        gt("That snooze time has passed. Choose another time."),
      );
  };

  const openSnoozeSheet = () => {
    if (Platform.OS !== "ios" || snoozePresets.length === 0) {
      setCustomSnoozeOpen(true);
      return;
    }
    const options = [
      ...snoozePresets.map((preset) =>
        preset.whenLabel ? `${preset.label} (${preset.whenLabel})` : preset.label,
      ),
      gt("Custom…", { $context: "custom snooze time" }),
      gt("Cancel"),
    ];
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: gt("Snooze until"),
        options,
        cancelButtonIndex: options.length - 1,
      },
      (buttonIndex) => {
        if (buttonIndex === options.length - 1) return;
        if (buttonIndex === snoozePresets.length) {
          setCustomSnoozeOpen(true);
          return;
        }
        const preset = snoozePresets[buttonIndex];
        if (!preset) return;
        onSnoozeEvent(`snooze:${preset.id}`);
      },
    );
  };

  const archiveAction = {
    accessibilityLabel: gt("Archive {title}", { title: thread.title }),
    icon: "archivebox" as const,
    label: gt("Archive", { $context: "verb, thread action" }),
    onPress: () => props.onArchive(thread),
  };
  const snoozeAction = {
    accessibilityLabel: gt("Choose when to snooze {title}", { title: thread.title }),
    icon: "clock" as const,
    label: gt("Snooze", { $context: "verb, thread action" }),
    onPress: openSnoozeSheet,
  };
  const dismissStuckAction =
    stuck !== null
      ? {
          accessibilityLabel: gt("Dismiss stuck warning for {title}", { title: thread.title }),
          icon: "xmark" as const,
          label: gt("Dismiss"),
          onPress: () => {
            void Haptics.selectionAsync();
            dismissStuckThread(props.entry.key, stuck.runId);
          },
        }
      : null;

  const canSwipeRightToArchive = canOperateThread && threadCanArchive(thread.runtime);
  const surfaceColor =
    props.surface === "drawer" ? colors["--color-drawer"] : colors["--color-screen"];

  const leadingIndicator = isStuck ? (
    <SymbolView
      name="exclamationmark.circle"
      size={16}
      tintColorClassName="accent-danger-foreground"
    />
  ) : isCompletion ? (
    <SymbolView name="checkmark.circle" size={16} tintColorClassName="accent-primary" />
  ) : (
    <View className="size-2.5 shrink-0 rounded-full bg-warning-foreground" />
  );

  const row = (
    <View
      className={
        props.selected
          ? "flex-row items-center gap-3 bg-subtle px-5 py-2"
          : "flex-row items-center gap-3 px-5 py-2"
      }
      style={{ minHeight: props.compact ? 56 : 68 }}
    >
      <View className="w-4 shrink-0 items-center justify-center">{leadingIndicator}</View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${thread.title}, ${reasonText}`}
        accessibilityHint={
          canSwipeRightToArchive
            ? snoozable
              ? gt("Opens the thread. Swipe right to archive, left to snooze.")
              : gt("Opens the thread. Swipe right to archive.")
            : snoozable
              ? gt("Opens the thread. Swipe left to snooze.")
              : gt("Opens the thread.")
        }
        className="min-w-0 flex-1 gap-0.5 py-1 active:opacity-70"
        style={{ minHeight: TOUCH_TARGET, justifyContent: "center" }}
        onLongPress={props.onPeek}
        accessibilityActions={[{ name: "longpress", label: gt("Preview thread") }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "longpress") props.onPeek();
        }}
        onPress={props.onOpen}
      >
        <Text className="font-t3-medium text-base text-foreground" numberOfLines={1}>
          {thread.title}
        </Text>
        <Text className="text-sm text-foreground-muted" numberOfLines={1}>
          <Text
            className={
              isStuck
                ? "font-t3-medium text-sm text-danger-foreground"
                : isCompletion
                  ? "text-sm text-foreground-muted"
                  : "font-t3-medium text-sm text-warning-foreground"
            }
          >
            {reasonText}
          </Text>
          {projectName ? ` · ${projectName}` : ""}
          {" · "}
          <RelativeTime timestamp={sinceIso} />
        </Text>
      </Pressable>
      {stuck !== null ? (
        <View className="flex-row items-center gap-1.5">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Restart stuck thread")}
            accessibilityState={{ busy: props.restarting, disabled: props.restarting }}
            disabled={props.restarting}
            hitSlop={4}
            className="items-center justify-center rounded-full border border-danger-border bg-danger px-3.5 active:opacity-60"
            style={{ minHeight: 36, minWidth: TOUCH_TARGET }}
            onPress={() => void props.onRestart(thread, stuck.runId)}
          >
            <Text className="font-t3-medium text-sm text-danger-foreground">
              {props.restarting
                ? gt("Restarting", { $context: "stuck thread restart in progress" })
                : gt("Restart", { $context: "interrupt a stuck run and send continue" })}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Dismiss stuck warning")}
            hitSlop={6}
            className="size-9 items-center justify-center rounded-full bg-subtle active:opacity-60"
            onPress={() => {
              void Haptics.selectionAsync();
              dismissStuckThread(props.entry.key, stuck.runId);
            }}
          >
            <SymbolView name="xmark" size={13} tintColorClassName="accent-foreground-muted" />
          </Pressable>
        </View>
      ) : isCompletion ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Mark {title} as read", { title: thread.title })}
          hitSlop={4}
          className="items-center justify-center rounded-full border border-border px-3 active:opacity-60"
          style={{ minHeight: 34 }}
          onPress={() => props.onMarkRead(thread)}
        >
          <Text className="font-t3-medium text-xs text-foreground-muted">{gt("Mark read")}</Text>
        </Pressable>
      ) : null}
    </View>
  );

  const markReadSwipeAction = isCompletion
    ? {
        accessibilityLabel: gt("Mark {title} as read", { title: thread.title }),
        icon: "checkmark.circle" as const,
        label: gt("Read", { $context: "verb, mark thread read" }),
        onPress: () => props.onMarkRead(thread),
      }
    : undefined;
  const leftActions = [
    canSwipeRightToArchive ? archiveAction : null,
    snoozable ? snoozeAction : null,
    dismissStuckAction,
  ].filter((action): action is NonNullable<typeof action> => action !== null);
  const leftSwipePrimary = leftActions[0] ?? null;
  const leftSwipeSecondary = leftActions[1] ?? null;

  return (
    <>
      {customSnoozeOpen ? (
        <CustomSnoozeSheet
          onClose={() => setCustomSnoozeOpen(false)}
          onSnooze={(until) => {
            setCustomSnoozeOpen(false);
            props.onSnooze(thread, until);
          }}
        />
      ) : null}
      {leftSwipePrimary !== null ? (
        <ThreadSwipeable
          threadKey={props.entry.key}
          resetKey={props.entry.key}
          backgroundColor={surfaceColor}
          fullSwipeAction={leftSwipePrimary === archiveAction ? "primary" : "delete"}
          fullSwipeWidth={leftSwipePrimary === archiveAction ? width - 32 : width * 10}
          onDelete={() => undefined}
          onSwipeableWillOpen={props.onSwipeableWillOpen}
          onSwipeableClose={props.onSwipeableClose}
          leadingAction={markReadSwipeAction}
          primaryAction={leftSwipePrimary}
          secondaryAction={leftSwipeSecondary}
          threadTitle={thread.title}
        >
          {() => row}
        </ThreadSwipeable>
      ) : markReadSwipeAction !== undefined ? (
        <ReanimatedSwipeable
          ref={rightOnlySwipeRef}
          containerStyle={{ backgroundColor: surfaceColor }}
          childrenContainerStyle={{ backgroundColor: surfaceColor }}
          dragOffsetFromLeft={8}
          overshootLeft
          overshootRight={false}
          onSwipeableWillOpen={() => {
            if (rightOnlySwipeRef.current) props.onSwipeableWillOpen(rightOnlySwipeRef.current);
          }}
          onSwipeableClose={() => {
            if (rightOnlySwipeRef.current) props.onSwipeableClose(rightOnlySwipeRef.current);
          }}
          renderLeftActions={() => (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={markReadSwipeAction.accessibilityLabel}
              onPress={() => {
                rightOnlySwipeRef.current?.close();
                markReadSwipeAction.onPress();
              }}
              className="w-20 items-center justify-center bg-primary active:opacity-80"
            >
              <SymbolView
                name="checkmark.circle"
                size={16}
                tintColorClassName="accent-primary-foreground"
              />
              <Text className="mt-1 text-3xs font-t3-medium text-primary-foreground">
                {markReadSwipeAction.label}
              </Text>
            </Pressable>
          )}
        >
          {row}
        </ReanimatedSwipeable>
      ) : (
        <View style={{ backgroundColor: surfaceColor }}>{row}</View>
      )}
    </>
  );
}
