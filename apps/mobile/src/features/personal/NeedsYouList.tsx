import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { resolveNeedsYouReason } from "@t3tools/client-runtime/personal/needs-you";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { canSnooze } from "@t3tools/client-runtime/state/thread-settled";
import type { MenuAction } from "@react-native-menu/menu";
import { useGT, useMessages } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View, useWindowDimensions } from "react-native";
import type { SwipeableMethods } from "react-native-gesture-handler/ReanimatedSwipeable";

import { RelativeTime } from "../../components/RelativeTime";
import { AppText as Text } from "../../components/ui/AppText";
import * as Dialog from "../../components/ui/Dialog";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import { threadCanArchive } from "../home/threadArchive";
import { ThreadSwipeable } from "../home/thread-swipe-actions";
import { useThreadListActions } from "../home/useThreadListActions";
import { CustomSnoozeSheet } from "../threads/CustomSnoozeSheet";
import {
  resolveThreadListV2SnoozeGateExpiryMs,
  resolveThreadListV2SnoozeMenuSelection,
  resolveThreadListV2SnoozePresets,
} from "../threads/threadListV2";
import { useNowAfter } from "../../lib/clock";
import { type NeedsYouEntry, useStuckThread } from "./needs-you-state";
import { useRestartStuckThread } from "./useRestartStuckThread";

/** Finger-sized, like every control on the phone layout. */
const TOUCH_TARGET = 44;

/**
 * Threads waiting on the user, oldest first, each with its one-line reason. Tapping opens the
 * thread; swiping right archives and swiping left also offers Snooze.
 */
export function NeedsYouList(props: {
  readonly queue: ReadonlyArray<NeedsYouEntry>;
  readonly onOpen: (entry: NeedsYouEntry) => void;
  readonly selectedKey?: string | null;
  readonly compact?: boolean;
}) {
  const openSwipeable = useRef<SwipeableMethods | null>(null);
  const actions = useThreadListActions();
  const { restart, restartingKey } = useRestartStuckThread();
  return (
    <View>
      {props.queue.map((entry) => (
        <NeedsYouRow
          key={entry.key}
          entry={entry}
          compact={props.compact === true}
          selected={props.selectedKey === entry.key}
          restarting={restartingKey === entry.key}
          onOpen={() => {
            openSwipeable.current?.close();
            props.onOpen(entry);
          }}
          onArchive={(thread) => void actions.archiveThread(thread)}
          onSnooze={(thread, until) => void actions.snoozeThread(thread, until)}
          onRestart={restart}
          onSwipeableWillOpen={(methods) => {
            if (openSwipeable.current !== methods) openSwipeable.current?.close();
            openSwipeable.current = methods;
          }}
          onSwipeableClose={(methods) => {
            if (openSwipeable.current === methods) openSwipeable.current = null;
          }}
        />
      ))}
    </View>
  );
}

function NeedsYouRow(props: {
  readonly entry: NeedsYouEntry;
  readonly compact: boolean;
  readonly selected: boolean;
  readonly restarting: boolean;
  readonly onOpen: () => void;
  readonly onArchive: (thread: EnvironmentThreadShell) => void;
  readonly onSnooze: (thread: EnvironmentThreadShell, snoozedUntil: string) => void;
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
  const listEnvironments = useAtomValue(threadListEnvironmentsAtom);
  const [customSnoozeOpen, setCustomSnoozeOpen] = useState(false);
  const snoozeSupported =
    thread !== null && listEnvironments.snoozeEnvironmentIds.has(thread.environmentId);
  // As on the thread list: the snooze gate only opens when a queued turn's grace window ends.
  const snoozeGateExpiryMs =
    thread !== null && snoozeSupported
      ? resolveThreadListV2SnoozeGateExpiryMs(thread, { now: thread.latestUserMessageAt ?? "" })
      : null;
  const nowMs = useNowAfter(snoozeGateExpiryMs === null ? null : snoozeGateExpiryMs + 1);
  if (thread === null) return null;

  const reason = resolveNeedsYouReason(thread);
  const reasonText =
    reason !== null
      ? m(reason)
      : props.entry.reviewCompletion
        ? gt("Review the result")
        : gt("No progress", { $context: "a running thread that has sent nothing new for a while" });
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
  const snoozeMenu: MenuAction[] = [
    ...snoozePresets.map((preset) => ({
      id: `snooze:${preset.id}`,
      title: preset.label,
      subtitle: preset.whenLabel,
    })),
    { id: "snooze:custom", title: gt("Custom…", { $context: "custom snooze time" }) },
  ];
  const onSnoozeMenu = ({ nativeEvent }: { readonly nativeEvent: { readonly event: string } }) => {
    if (nativeEvent.event === "snooze:custom") {
      setCustomSnoozeOpen(true);
      return;
    }
    const selection = resolveThreadListV2SnoozeMenuSelection({
      event: nativeEvent.event,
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

  const archiveAction = {
    accessibilityLabel: gt("Archive {title}", { title: thread.title }),
    icon: "archivebox" as const,
    label: gt("Archive", { $context: "verb, thread action" }),
    onPress: () => props.onArchive(thread),
  };
  const canSwipeRightToArchive = canOperateThread && threadCanArchive(thread.runtime);
  const row = (
    <View
      className={
        props.selected
          ? "flex-row items-center gap-3 bg-subtle px-5 py-2"
          : "flex-row items-center gap-3 px-5 py-2"
      }
      style={{ minHeight: props.compact ? 56 : 68 }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${thread.title}, ${reasonText}`}
        accessibilityHint={
          canSwipeRightToArchive
            ? gt("Opens the thread. Swipe right to archive.")
            : gt("Opens the thread. Swipe left to archive or snooze.")
        }
        className="min-w-0 flex-1 gap-1 py-1 active:opacity-70"
        style={{ minHeight: TOUCH_TARGET }}
        onPress={props.onOpen}
      >
        <Text className="font-t3-medium text-base text-foreground" numberOfLines={1}>
          {thread.title}
        </Text>
        <Text className="text-sm text-foreground-muted" numberOfLines={1}>
          <Text className="text-sm text-warning-foreground">{reasonText}</Text>
          {projectName ? ` · ${projectName}` : ""}
          {" · "}
          <RelativeTime timestamp={sinceIso} />
        </Text>
      </Pressable>
      {stuck !== null ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Restart stuck thread")}
          accessibilityState={{ busy: props.restarting, disabled: props.restarting }}
          disabled={props.restarting}
          hitSlop={4}
          className="items-center justify-center rounded-full border border-warning/50 px-4 active:opacity-60"
          style={{ minHeight: TOUCH_TARGET, minWidth: TOUCH_TARGET }}
          onPress={() => void props.onRestart(thread, stuck.runId)}
        >
          <Text className="font-t3-medium text-sm text-warning-foreground">
            {props.restarting
              ? gt("Restarting", { $context: "stuck thread restart in progress" })
              : gt("Restart", { $context: "interrupt a stuck run and send continue" })}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );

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
      <ThreadSwipeable
        threadKey={props.entry.key}
        resetKey={props.entry.key}
        backgroundColor={colors["--color-screen"]}
        fullSwipeAction="primary"
        fullSwipeWidth={width - 32}
        onDelete={() => undefined}
        onSwipeableWillOpen={props.onSwipeableWillOpen}
        onSwipeableClose={props.onSwipeableClose}
        leadingAction={canSwipeRightToArchive ? archiveAction : undefined}
        primaryAction={archiveAction}
        secondaryAction={
          snoozable
            ? {
                accessibilityLabel: gt("Choose when to snooze {title}", { title: thread.title }),
                icon: "clock",
                label: gt("Snooze", { $context: "verb, thread action" }),
                menu: {
                  actions: snoozeMenu,
                  onPressAction: onSnoozeMenu,
                  title: gt("Snooze until"),
                },
                onPress: () => undefined,
              }
            : null
        }
        threadTitle={thread.title}
      >
        {() => row}
      </ThreadSwipeable>
    </>
  );
}
