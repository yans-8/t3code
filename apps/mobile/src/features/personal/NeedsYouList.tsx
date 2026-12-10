import { useNavigation } from "@react-navigation/native";
import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { resolveNeedsYouReason } from "@t3tools/client-runtime/personal/needs-you";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { canSnooze } from "@t3tools/client-runtime/state/thread-settled";
import { resolveThreadTitlePresentation } from "@t3tools/shared/threadTitleIcon";
import * as Haptics from "../../lib/appHaptics";
import { useGT, useMessages } from "gt-react-native";
import { Fragment, memo, use, useRef, useState } from "react";
import { SidebarDensityContext } from "../layout/duo-sidebar-width";
import {
  ActionSheetIOS,
  type AccessibilityActionEvent,
  Platform,
  Pressable,
  View,
  useWindowDimensions,
} from "react-native";
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable";

import { RelativeTime } from "../../components/RelativeTime";
import { ThreadTitleMark } from "../../components/ThreadTitleMark";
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
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { FocusedApprovalSheet } from "./FocusedApprovalEntry";
import { AnswerButtonRow } from "./AnswerButtonRow";
import { NeedsYouCard } from "./NeedsYouCard";
import { useQueueMailApprovals, type FocusedApprovalTarget } from "./focused-approval-target";
import { useRestartStuckThread } from "./useRestartStuckThread";
import { PERSONAL_SHELL } from "./personal-shell";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";

/** Finger-sized, like every control on the phone layout. */
const TOUCH_TARGET = 44;

function partitionNeedsYouQueue(queue: ReadonlyArray<NeedsYouEntry>): {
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
 * sit above finished runs when both exist.
 */
export function NeedsYouList(props: {
  readonly queue: ReadonlyArray<NeedsYouEntry>;
  readonly onOpen: (entry: NeedsYouEntry) => void;
  readonly selectedKey?: string | null;
  readonly compact?: boolean;
  readonly surface?: "screen" | "drawer";
  readonly visible?: boolean;
}) {
  const gt = useGT();
  const largeTitleRole = useScaledTextRole("display");
  const cardTitleRole = useScaledTextRole("body");
  const bodyRole = useScaledTextRole("footnote");
  const navigation = useNavigation();
  const { width: windowWidth } = useWindowDimensions();
  const listVisible = props.visible ?? true;
  const [listed, setListed] = useState(() => props.queue.map((entry) => entry.key));
  const queueByKey = new Map(props.queue.map((entry) => [entry.key, entry]));
  const visible = listed.flatMap((key) => {
    const entry = queueByKey.get(key);
    return entry ? [entry] : [];
  });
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
        <Text textRole="footnote">{gt`Show new items (${{ count: fresh }})`}</Text>
      </Pressable>
    ) : null;
  const openSwipeable = useRef<SwipeableMethods | null>(null);
  const actions = useThreadListActions();
  const visitThread = useAtomCommand(threadEnvironment.visit, { reportFailure: false });
  const { restart, restartingKeys } = useRestartStuckThread();
  const surface = props.surface ?? "screen";
  // The phone's Needs you screen shows cards; the drawer and the Duo's sidebar keep rows.
  const listDensity = use(SidebarDensityContext);
  const cardLayout =
    PERSONAL_SHELL && surface === "screen" && props.compact !== true && listDensity !== "narrow";
  const approvals = useQueueMailApprovals();
  const [target, setTarget] = useState<FocusedApprovalTarget | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [reviewedMail, setReviewedMail] = useState<ReadonlySet<string>>(new Set());
  const entries = hasList ? visible : props.queue;
  const keys = new Set(entries.map((entry) => entry.key));
  const mail = approvals.filter((approval) => keys.has(scopedThreadKey(approval.ref)));
  const mailKeys = new Set(mail.map((approval) => scopedThreadKey(approval.ref)));
  const { blocking, completions } = partitionNeedsYouQueue(
    entries.filter(
      (entry) => (!entry.reviewCompletion && !entry.heldReason) || !mailKeys.has(entry.key),
    ),
  );
  const approvalKey = (approval: FocusedApprovalTarget) =>
    JSON.stringify([scopedThreadKey(approval.ref), approval.draft.taskId]);
  const review = (approval: FocusedApprovalTarget) => {
    openSwipeable.current?.close();
    setReviewedMail((previous) => new Set([...previous, approvalKey(approval)]));
    setTarget(approval);
    setSheetOpen(true);
  };
  const renderMail = (approval: FocusedApprovalTarget) => (
    <Pressable
      key={approvalKey(approval)}
      accessibilityRole="button"
      className="min-h-[44px] justify-center gap-0.5 px-5 py-2 active:opacity-70"
      onPress={() => review(approval)}
    >
      <Text className="font-t3-semibold text-base text-foreground">
        {approval.reviewState === "pending"
          ? gt`Awaiting send confirmation`
          : approval.reviewState === "check"
            ? gt`Review send status`
            : gt`Approve email to ${{ recipient: approval.draft.to.join(", ") }}`}
      </Text>
      <Text className="text-sm text-foreground-muted">
        {approval.threadTitle} · {approval.draft.subject}
      </Text>
    </Pressable>
  );
  const renderMailCard = (approval: FocusedApprovalTarget) => {
    const entry = entries.find((item) => item.key === scopedThreadKey(approval.ref));
    return (
      <View
        key={approvalKey(approval)}
        className="mx-4 my-1.5 bg-card"
        style={{
          borderRadius: 18,
          paddingHorizontal: 14,
          paddingTop: 14,
          paddingBottom: 12,
          shadowColor: "#14171B",
          shadowOpacity: 0.06,
          shadowRadius: 6,
          shadowOffset: { width: 0, height: 1 },
          elevation: 1,
        }}
      >
        <Pressable
          accessibilityRole="button"
          className="active:opacity-70"
          onPress={() => review(approval)}
        >
          <Text className="font-t3-bold text-foreground" style={cardTitleRole} numberOfLines={1}>
            {approval.threadTitle}
          </Text>
          <Text
            className="text-foreground"
            style={[bodyRole, { marginTop: 8, marginBottom: 10 }]}
            numberOfLines={3}
          >
            {approval.reviewState === "check"
              ? gt`Review send status · ${{ subject: approval.draft.subject }}`
              : gt`Email to ${{ recipient: approval.draft.to.join(", ") }} is ready: ${{ subject: approval.draft.subject }}`}
          </Text>
        </Pressable>
        <AnswerButtonRow
          size="card"
          buttons={[
            {
              key: "review",
              label: approval.reviewState === "check" ? gt`Review` : gt`Review and approve`,
              onPress: () => {
                void Haptics.selectionAsync();
                review(approval);
              },
            },
            ...(entry
              ? [
                  {
                    key: "open",
                    label: gt({ context: "verb, open a thread" })`Open`,
                    onPress: () => {
                      void Haptics.selectionAsync();
                      props.onOpen(entry);
                    },
                  },
                ]
              : []),
          ]}
        />
      </View>
    );
  };
  const pending = mail.filter((approval) => approval.reviewState === "pending");
  const decisions = mail.filter((approval) => approval.reviewState !== "pending");
  const oldest =
    entries.find(
      (entry) =>
        blocking.includes(entry) ||
        decisions.some((item) => scopedThreadKey(item.ref) === entry.key),
    ) ?? completions[0];
  const openOldest = () => {
    if (!oldest) return;
    void Haptics.selectionAsync();
    const first = decisions.find((item) => scopedThreadKey(item.ref) === oldest.key);
    if (first) review(first);
    else props.onOpen(oldest);
  };
  const next = decisions.find((approval) => !reviewedMail.has(approvalKey(approval)));
  const sheet = target ? (
    <FocusedApprovalSheet
      target={target}
      originTitle={gt`Needs you`}
      open={sheetOpen}
      onClose={() => setSheetOpen(false)}
      onReviewNext={next ? () => review(next) : undefined}
      onFinished={() => {
        setSheetOpen(false);
        setTarget(null);
        setReviewedMail(new Set());
      }}
    />
  ) : null;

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

  // Row handlers take the entry, so the compiler keeps them stable and memoized rows skip parent renders.
  const peekEntry = (entry: NeedsYouEntry) =>
    navigation.navigate("ThreadInspectorFullscreen", {
      environmentId: entry.ref.environmentId,
      threadId: entry.ref.threadId,
    });
  const openEntry = (entry: NeedsYouEntry) => {
    openSwipeable.current?.close();
    props.onOpen(entry);
  };
  const archiveThread = (thread: EnvironmentThreadShell) => void actions.archiveThread(thread);
  const snoozeThread = (thread: EnvironmentThreadShell, until: string) =>
    void actions.snoozeThread(thread, until);
  const handleSwipeableWillOpen = (methods: SwipeableMethods) => {
    if (openSwipeable.current !== methods) openSwipeable.current?.close();
    openSwipeable.current = methods;
  };
  const handleSwipeableClose = (methods: SwipeableMethods) => {
    if (openSwipeable.current === methods) openSwipeable.current = null;
  };

  const renderGroup = (entries: ReadonlyArray<NeedsYouEntry>) =>
    entries.map((entry, index) => (
      <Fragment key={entry.key}>
        <NeedsYouRow
          entry={entry}
          card={cardLayout}
          compact={props.compact === true}
          surface={surface}
          selected={props.selectedKey === entry.key}
          restarting={restartingKeys.has(entry.key)}
          windowWidth={windowWidth}
          visible={listVisible}
          onPeek={peekEntry}
          onOpen={openEntry}
          onArchive={archiveThread}
          onSnooze={snoozeThread}
          onMarkRead={markRead}
          onRestart={restart}
          onSwipeableWillOpen={handleSwipeableWillOpen}
          onSwipeableClose={handleSwipeableClose}
        />
        {!cardLayout && index < entries.length - 1 ? (
          <View className="ml-5 border-b border-border-subtle" />
        ) : null}
      </Fragment>
    ));

  const heading = (title: string, count: number) => (
    <View className="flex-row items-baseline gap-2 px-5 pb-1 pt-2">
      <Text
        accessibilityRole="header"
        className="font-t3-semibold text-xs uppercase tracking-wide text-foreground-muted"
      >
        {title}
      </Text>
      <Text className="text-xs text-foreground-muted">{String(count)}</Text>
    </View>
  );
  const waitingCount = decisions.length + blocking.length + completions.length;
  const oldestWaitMs = entries.reduce(
    (min, entry) => Math.min(min, entry.sinceMs),
    Number.POSITIVE_INFINITY,
  );
  const largeTitle = (
    <View className="px-5 pb-2 pt-1">
      <Text
        accessibilityRole="header"
        className="font-t3-bold text-foreground"
        style={[largeTitleRole, { letterSpacing: -0.6 }]}
      >
        {gt`Needs you`}
      </Text>
      <Text className="text-foreground-muted" style={bodyRole}>
        {gt`${{ count: waitingCount }} waiting`}
        {Number.isFinite(oldestWaitMs) ? (
          <>
            {" · "}
            {gt({ context: "followed by how long the oldest item has waited" })`oldest`}{" "}
            <RelativeTime timestamp={new Date(oldestWaitMs).toISOString()} />
          </>
        ) : null}
      </Text>
    </View>
  );
  return (
    <View>
      {/* The iPad and Duo sidebar draws its own heading above this list. */}
      {waitingCount > 0 && props.surface !== "drawer"
        ? cardLayout
          ? largeTitle
          : heading(gt`Needs you`, waitingCount)
        : null}
      {decisions.map(cardLayout ? renderMailCard : renderMail)}
      {renderGroup(blocking)}
      {!cardLayout && blocking.length > 0 && completions.length > 0 ? (
        <View className="ml-5 border-b border-border-subtle" />
      ) : null}
      {renderGroup(completions)}
      {oldest && !props.compact ? (
        <Pressable
          accessibilityRole="button"
          className="min-h-[44px] items-center justify-center px-5"
          onPress={openOldest}
        >
          <Text textRole="footnote">{gt`Open oldest`}</Text>
        </Pressable>
      ) : null}
      {pending.length > 0 ? heading(gt`Awaiting confirmation`, pending.length) : null}
      {pending.map(renderMail)}
      {reveal}
      {sheet}
    </View>
  );
}

const NeedsYouRow = memo(function NeedsYouRow(props: {
  readonly entry: NeedsYouEntry;
  readonly card: boolean;
  readonly compact: boolean;
  readonly surface: "screen" | "drawer";
  readonly selected: boolean;
  readonly restarting: boolean;
  readonly windowWidth: number;
  readonly visible: boolean;
  readonly onOpen: (entry: NeedsYouEntry) => void;
  readonly onPeek: (entry: NeedsYouEntry) => void;
  readonly onArchive: (thread: EnvironmentThreadShell) => void;
  readonly onSnooze: (thread: EnvironmentThreadShell, snoozedUntil: string) => void;
  readonly onMarkRead: (thread: EnvironmentThreadShell, sinceMs: number) => void;
  readonly onRestart: (
    thread: EnvironmentThreadShell,
    runId: NonNullable<ReturnType<typeof useStuckThread>>["runId"],
  ) => Promise<void>;
  readonly onSwipeableWillOpen: (methods: SwipeableMethods) => void;
  readonly onSwipeableClose: (methods: SwipeableMethods) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  // The unfolded Duo's narrow sidebar keeps one-line titles; Mark read stays on the swipe.
  const narrow = use(SidebarDensityContext) === "narrow";
  const width = props.windowWidth;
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
  const minuteNowMs = useNowMinuteMs(props.visible && stuck !== null);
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
  // A finished run with nothing else to say is just unread: a red dot, no words.
  const unreadOnly = isCompletion && reason === null && props.entry.heldReason === undefined;
  const reasonText =
    props.entry.heldReason ??
    (isStuck
      ? gt`Stuck · ${{ minutes: stuckMinutes }}m`
      : reason !== null
        ? m(reason)
        : isCompletion
          ? gt`Review the result`
          : gt({ context: "a running thread that has sent nothing new for a while" })`No progress`);
  const projectName = project === null ? null : project.isScratch ? gt`No project` : project.title;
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
        gt`Could not snooze thread`,
        gt`That snooze time has passed. Choose another time.`,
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
      gt({ context: "custom snooze time" })`Custom…`,
      gt`Cancel`,
    ];
    ActionSheetIOS.showActionSheetWithOptions(
      {
        title: gt`Snooze until`,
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
    accessibilityLabel: gt`Archive ${{ title: thread.title }}`,
    icon: "archivebox" as const,
    label: gt({ context: "verb, thread action" })`Archive`,
    onPress: () => props.onArchive(thread),
  };
  const snoozeAction = {
    accessibilityLabel: gt`Choose when to snooze ${{ title: thread.title }}`,
    icon: "clock" as const,
    label: gt({ context: "verb, thread action" })`Snooze`,
    onPress: openSnoozeSheet,
  };
  const dismissStuckAction =
    stuck !== null
      ? {
          accessibilityLabel: gt`Dismiss stuck warning for ${{ title: thread.title }}`,
          icon: "xmark" as const,
          label: gt`Dismiss`,
          onPress: () => {
            void Haptics.selectionAsync();
            dismissStuckThread(props.entry.key, stuck.runId);
          },
        }
      : null;

  const canArchive = canOperateThread && threadCanArchive(thread.runtime);
  const surfaceColor =
    props.surface === "drawer" ? colors["--color-drawer"] : colors["--color-screen"];

  const { displayTitle, mark } = resolveThreadTitlePresentation(thread.title);
  const statusIndicator = isStuck ? (
    <SymbolView
      name="exclamationmark.circle"
      size={12}
      tintColorClassName="accent-danger-foreground"
    />
  ) : unreadOnly ? (
    <View className="size-2.5 shrink-0 rounded-full bg-danger-foreground" />
  ) : isCompletion ? (
    <SymbolView name="checkmark.circle" size={12} tintColorClassName="accent-primary" />
  ) : (
    <View className="size-2 shrink-0 rounded-full bg-warning-foreground" />
  );

  const accessibilityHint =
    PERSONAL_SHELL && isCompletion
      ? gt`Opens the thread. Swipe right to mark read.`
      : canArchive
        ? snoozable
          ? gt`Opens the thread. Swipe left to archive or snooze.`
          : gt`Opens the thread. Swipe left to archive.`
        : snoozable
          ? gt`Opens the thread. Swipe left to snooze.`
          : gt`Opens the thread.`;
  const accessibilityActions = [
    { name: "longpress", label: gt`Preview thread` },
    ...(canArchive ? [{ name: "archive", label: archiveAction.label }] : []),
    ...(PERSONAL_SHELL && isCompletion ? [{ name: "markRead", label: gt`Mark read` }] : []),
    ...(snoozable ? [{ name: "snooze", label: snoozeAction.label }] : []),
  ];
  const onAccessibilityAction = (event: AccessibilityActionEvent) => {
    const action = event.nativeEvent.actionName;
    if (action === "longpress") props.onPeek(props.entry);
    if (action === "archive" && canArchive) archiveAction.onPress();
    if (action === "snooze" && snoozable) snoozeAction.onPress();
    if (action === "markRead" && PERSONAL_SHELL && isCompletion)
      props.onMarkRead(thread, props.entry.sinceMs);
  };

  const row = props.card ? (
    <NeedsYouCard
      entry={props.entry}
      thread={thread}
      reasonText={reasonText}
      visible={props.visible}
      selected={props.selected}
      stuck={
        stuck === null
          ? null
          : {
              restarting: props.restarting,
              onRestart: () => void props.onRestart(thread, stuck.runId),
              onDismiss: () => dismissStuckThread(props.entry.key, stuck.runId),
            }
      }
      accessibilityHint={accessibilityHint}
      accessibilityActions={accessibilityActions}
      onAccessibilityAction={onAccessibilityAction}
      onOpen={() => props.onOpen(props.entry)}
      onPeek={() => props.onPeek(props.entry)}
    />
  ) : (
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
        accessibilityHint={accessibilityHint}
        className="min-w-0 flex-1 flex-row items-center gap-3 py-1 active:opacity-70"
        style={{ minHeight: TOUCH_TARGET }}
        onLongPress={() => props.onPeek(props.entry)}
        accessibilityActions={accessibilityActions}
        onAccessibilityAction={onAccessibilityAction}
        onPress={() => props.onOpen(props.entry)}
      >
        {!PERSONAL_SHELL ? <ThreadTitleMark mark={mark} /> : null}
        {narrow && !PERSONAL_SHELL ? (
          <View className="w-3 shrink-0 items-center">{statusIndicator}</View>
        ) : null}
        <View className="min-w-0 flex-1 gap-0.5">
          <Text
            className="font-t3-medium text-base text-foreground"
            numberOfLines={PERSONAL_SHELL ? 2 : narrow ? 1 : 2}
          >
            {PERSONAL_SHELL ? (
              <>
                <ThreadTitleMark mark={mark} />{" "}
              </>
            ) : null}
            {displayTitle}
          </Text>
          {narrow ? (
            PERSONAL_SHELL ? (
              <View className="items-start">{statusIndicator}</View>
            ) : null
          ) : (
            <View className="flex-row items-center gap-1.5">
              <View className="w-3 shrink-0 items-center justify-center">{statusIndicator}</View>
              <Text className="flex-1 text-sm text-foreground-muted" numberOfLines={1}>
                {unreadOnly ? null : (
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
                )}
                {projectName ? `${unreadOnly ? "" : " · "}${projectName}` : ""}
                {unreadOnly && !projectName ? "" : " · "}
                <RelativeTime timestamp={sinceIso} />
              </Text>
            </View>
          )}
        </View>
      </Pressable>
      {stuck !== null ? (
        <View className="flex-row items-center gap-1.5">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Restart stuck thread`}
            accessibilityState={{ busy: props.restarting, disabled: props.restarting }}
            disabled={props.restarting}
            hitSlop={4}
            className="items-center justify-center rounded-full border border-danger-border bg-danger px-3.5 active:opacity-60"
            style={{ minHeight: 36, minWidth: TOUCH_TARGET }}
            onPress={() => void props.onRestart(thread, stuck.runId)}
          >
            <Text className="font-t3-medium text-sm text-danger-foreground">
              {props.restarting
                ? gt({ context: "stuck thread restart in progress" })`Restarting`
                : gt({ context: "interrupt a stuck run and send continue" })`Restart`}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Dismiss stuck warning`}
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
      ) : isCompletion && !narrow && !PERSONAL_SHELL ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Mark ${{ title: thread.title }} as read`}
          hitSlop={4}
          className="items-center justify-center rounded-full border border-border px-3 active:opacity-60"
          style={{ minHeight: 34 }}
          onPress={() => props.onMarkRead(thread, props.entry.sinceMs)}
        >
          <Text className="font-t3-medium text-xs text-foreground-muted">{gt`Mark read`}</Text>
        </Pressable>
      ) : null}
    </View>
  );

  const markReadSwipeAction = isCompletion
    ? {
        accessibilityLabel: gt`Mark ${{ title: thread.title }} as read`,
        icon: "checkmark.circle" as const,
        label: gt({ context: "verb, mark thread read" })`Read`,
        onPress: () => props.onMarkRead(thread, props.entry.sinceMs),
      }
    : undefined;
  const leftActions = [
    canArchive ? archiveAction : null,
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
});
