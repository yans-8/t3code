import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { SheetHeader } from "../../components/ui/SheetHeader";
import { appAtomRegistry } from "../../state/atom-registry";
import { threadFolderIdOf } from "@t3tools/client-runtime/state/thread-folders";
import { AuthOrchestrationOperateScope, type ThreadFolder } from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import {
  sortInboxThreadsByReturn,
  sortWorkingThreadsBySend,
} from "@t3tools/client-runtime/state/thread-inbox";
import * as Haptics from "../../lib/appHaptics";
import { msg, T, useGT, useMessages, plural, part } from "gt-react-native";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Animated, Modal, Pressable, useWindowDimensions, View } from "react-native";
import { Gesture, GestureDetector, GestureHandlerRootView } from "react-native-gesture-handler";
import Reanimated, { ReduceMotion, useAnimatedStyle, withTiming } from "react-native-reanimated";
import { threadDragGapOffset } from "./threadDragGap";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { deriveThreadArrangementSizing } from "../../lib/layout";
import { environmentServerConfigsAtom } from "../../state/server";
import { threadListEnvironmentsAtom } from "../../state/presentation";
import {
  steadyNavigationThreadShellsAtom,
  steadyShellsHoldingAtom,
  useLiveThreadRows,
} from "../../state/threads";
import { sortSettledThreads } from "@t3tools/client-runtime/state/thread-sort";
import {
  showMoreOlderSettled,
  useOlderSettledShelf,
  useOlderSettledShelfGrowth,
} from "../../state/olderSettledShelf";
import {
  pendingThreadOrderAtom,
  threadDropBusyAtom,
  threadArrangementOpenAtom,
} from "../../state/thread-order";
import { queuedThreadKeysAtom } from "../../state/use-thread-outbox";
import { readEnvironmentScope } from "../../state/session";
import { moveThreadsToFolder } from "../personal/folders/threadFolderActions";
import { useThreadRowFolders } from "../personal/folders/threadRowMenu";
import { threadListFolderKey } from "../personal/folders/threadListFolders";
import { PERSONAL_SHELL } from "../personal/personal-shell";
import { useThreadListActions } from "../home/useThreadListActions";
import {
  createThreadMovePlanner,
  threadDragAction,
  type ThreadMoveDestination,
} from "./threadOrder";
import {
  getThreadListV2OrderedSection,
  THREAD_LIST_V2_SETTLED_INITIAL_COUNT,
  THREAD_LIST_V2_SETTLED_PAGE_COUNT,
  threadListInboxReturns,
} from "./threadListV2";
import { useThreadListNow } from "./use-thread-list-now";
import { useThreadListV2ShelfPreferences } from "./use-thread-list-v2-shelf-preferences";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";

const keyOf = (thread: EnvironmentThreadShell) => scopedThreadKey(thread.environmentId, thread.id);
type Section = "pinned" | "active" | "snoozed" | "settled";
type SectionDestination = Exclude<ThreadMoveDestination, string> & {
  readonly section: "active" | "pinned" | "settled";
};
type Destination =
  | { readonly type: "section"; readonly move: SectionDestination }
  | { readonly type: "folder"; readonly folder: ThreadFolder | null };
type Row = {
  key: string;
  section: Section;
  thread?: EnvironmentThreadShell;
  folder?: ThreadFolder;
  /** The Settled section's "Show more" row. */
  more?: true;
  count?: number;
  offset: number;
  height: number;
};
type Drag = {
  orderVersion: string;
  sourceSection: Section;
  sourceFolder: ThreadFolder | null;
  thread: EnvironmentThreadShell;
  startY: number;
  translation: number;
  destination: Destination | null;
  destinationKey: string | null;
};

const SECTION_LABELS = {
  pinned: msg({ context: "thread list section" })`Pinned`,
  active: msg({ context: "thread list section" })`Active`,
  snoozed: msg({ context: "thread list section" })`Snoozed`,
  settled: msg({ context: "thread list section" })`Settled`,
} as const;

function ArrangementRow(props: {
  height: number;
  offset: number;
  lifted: boolean;
  dragging: boolean;
  children: ReactNode;
}) {
  const { dragging, offset, lifted } = props;
  const style = useAnimatedStyle(() => ({
    transform: [
      {
        translateY: dragging
          ? withTiming(offset, { duration: 160, reduceMotion: ReduceMotion.System })
          : offset,
      },
    ],
    opacity: lifted ? 0 : 1,
  }));
  return (
    <Reanimated.View
      style={[{ height: props.height }, style]}
      className="flex-row items-center border-b border-border-subtle px-5"
    >
      {props.children}
    </Reanimated.View>
  );
}

function DragHandle(props: {
  title: string;
  disabled: boolean;
  onStart: () => void;
  onMove: (translation: number) => void;
  onEnd: (cancelled: boolean) => void;
  onStep: (direction: "up" | "down") => void;
  sectionActions: readonly { name: "pinned" | "active" | "settled"; label: string }[];
  onSectionMove: (section: "pinned" | "active" | "settled") => void;
  canMoveUp: boolean;
  canMoveDown: boolean;
}) {
  const gt = useGT();
  const latest = useRef(props);
  /* oxlint-disable react/refs -- The pan gesture captures its callbacks once per `disabled` change; they read the latest handlers when native gesture events fire. */
  latest.current = props;
  const gesture = useMemo(
    () =>
      // oxlint-disable-next-line react/capitalized-calls -- Gesture.Pan is a gesture factory, not a React component.
      Gesture.Pan()
        .enabled(!props.disabled)
        .minDistance(0)
        .shouldCancelWhenOutside(false)
        .runOnJS(true)
        .onStart(() => latest.current.onStart())
        .onUpdate((event) => latest.current.onMove(event.translationY))
        .onEnd((event) => latest.current.onMove(event.translationY))
        .onFinalize((_, success) => latest.current.onEnd(!success)),
    [props.disabled, latest],
  );
  /* oxlint-enable react/refs */
  return (
    <GestureDetector gesture={gesture}>
      <View
        collapsable={false}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={gt`Reorder ${{ title: props.title }}`}
        accessibilityHint={gt`Move up and Move down reorder within this section. Other actions move between sections.`}
        accessibilityState={{ disabled: props.disabled }}
        accessibilityActions={[
          ...props.sectionActions,
          ...(props.canMoveUp ? [{ name: "decrement", label: gt`Move up` }] : []),
          ...(props.canMoveDown ? [{ name: "increment", label: gt`Move down` }] : []),
        ]}
        onAccessibilityAction={({ nativeEvent }) => {
          if (props.disabled) return;
          const sectionAction = props.sectionActions.find(
            (action) => action.name === nativeEvent.actionName,
          );
          if (sectionAction) props.onSectionMove(sectionAction.name);
          if (nativeEvent.actionName === "decrement" && props.canMoveUp) props.onStep("up");
          if (nativeEvent.actionName === "increment" && props.canMoveDown) props.onStep("down");
        }}
        style={{
          width: 48,
          height: 48,
          alignItems: "center",
          justifyContent: "center",
          opacity: props.disabled ? 0.3 : 1,
        }}
      >
        <SymbolView
          name="line.3.horizontal"
          size={22}
          tintColorClassName="accent-foreground-muted"
        />
      </View>
    </GestureDetector>
  );
}

function ThreadArrangementSheet(props: { onClose: () => void }) {
  const gt = useGT();
  const m = useMessages();
  const { appearance } = useAppearancePreferences();
  const { fontScale } = useWindowDimensions();
  const { rowHeight, headerHeight } = deriveThreadArrangementSizing({
    baseFontSize: appearance.baseFontSize,
    fontScale,
  });
  const threads = useAtomValue(steadyNavigationThreadShellsAtom);
  const configuredFolders = useThreadRowFolders();
  const folders = PERSONAL_SHELL ? configuredFolders : [];
  const configs = useAtomValue(environmentServerConfigsAtom);
  const listEnvironments = useAtomValue(threadListEnvironmentsAtom);
  const queuedThreadKeys = useAtomValue(queuedThreadKeysAtom);
  const pendingOrder = useAtomValue(pendingThreadOrderAtom);
  const dropBusy = useAtomValue(threadDropBusyAtom);
  // Moves plan from the server's rows, so the sheet lists them as they come.
  useLiveThreadRows();
  const holdingRows = useAtomValue(steadyShellsHoldingAtom);
  const { moveThread } = useThreadListActions();
  const { workingShelfEnabled, boringSidebarEnabled } = useThreadListV2ShelfPreferences();
  const now = useThreadListNow(threads);
  const [expanded, setExpanded] = useState({ snoozed: false, settled: false });
  const [settledVisibleCount, setSettledVisibleCount] = useState(
    THREAD_LIST_V2_SETTLED_INITIAL_COUNT,
  );
  // Older settled threads load in pages, as in the thread list.
  const olderSettledShelf = useOlderSettledShelf({
    scopes: [...configs.keys()].map((environmentId) => ({ environmentId, projectIds: null })),
    expanded: expanded.settled,
    visibleCount: settledVisibleCount,
  });
  const sections = useMemo(() => {
    const shared = {
      threads,
      now,
      queuedThreadKeys,
      pendingOrder,
      settlementEnvironmentIds: new Set(configs.keys()),
      snoozeEnvironmentIds: new Set(configs.keys()),
    };
    const pinned = getThreadListV2OrderedSection({ ...shared, section: "pinned" });
    const active = getThreadListV2OrderedSection({ ...shared, section: "active" });
    const visible = new Set([...pinned, ...active].map(keyOf));
    const parked = threads.filter(
      (thread) => thread.archivedAt === null && !visible.has(keyOf(thread)),
    );
    return {
      pinned,
      active: boringSidebarEnabled
        ? sortWorkingThreadsBySend(active)
        : workingShelfEnabled
          ? sortInboxThreadsByReturn(active, threadListInboxReturns.returnedAt, threads)
          : active,
      snoozed: parked.filter((thread) => effectiveSnoozed(thread, { now })),
      settled: sortSettledThreads(parked.filter((thread) => !effectiveSnoozed(thread, { now }))),
    };
  }, [
    threads,
    configs,
    now,
    queuedThreadKeys,
    pendingOrder,
    workingShelfEnabled,
    boringSidebarEnabled,
  ]);
  const listedSettled = sections.settled.filter(olderSettledShelf.isListed);
  useOlderSettledShelfGrowth(olderSettledShelf, listedSettled);
  const visibleSettled = listedSettled.slice(0, settledVisibleCount);
  const settledCount = sections.settled.length + olderSettledShelf.unloadedCount(threads);
  const activeAutoSorted = workingShelfEnabled || boringSidebarEnabled;
  const planners = useMemo(() => {
    const planner = (section: "pinned" | "active") =>
      createThreadMovePlanner({
        ordered: sections[section],
        allThreads: threads,
        section,
        reorderableEnvironmentIds:
          section === "pinned"
            ? listEnvironments.pinReorderEnvironmentIds
            : activeAutoSorted
              ? new Set()
              : listEnvironments.activeReorderEnvironmentIds,
      });
    return { pinned: planner("pinned"), active: planner("active") };
  }, [sections, threads, listEnvironments, activeAutoSorted]);
  const rows = useMemo(() => {
    const result: Row[] = [];
    let offset = 0;
    const append = (
      section: Section,
      threads: ReadonlyArray<EnvironmentThreadShell>,
      folder?: ThreadFolder,
    ) => {
      const folderFields = folder ? { folder } : {};
      result.push({
        key: folder ? threadListFolderKey(folder.id) : section,
        section,
        offset,
        height: headerHeight,
        count:
          section === "settled"
            ? settledCount
            : section === "snoozed"
              ? sections.snoozed.length
              : threads.length,
        ...folderFields,
      });
      offset += headerHeight;
      for (const thread of threads) {
        result.push({
          key: keyOf(thread),
          section,
          thread,
          offset,
          height: rowHeight,
          ...folderFields,
        });
        offset += rowHeight;
      }
    };
    const folderIds = new Set(folders.map((folder) => folder.id));
    const activeGroups = new Map<string | null, EnvironmentThreadShell[]>();
    for (const thread of sections.active) {
      const folderId = threadFolderIdOf(thread.source.tags, folderIds);
      const group = activeGroups.get(folderId);
      if (group) group.push(thread);
      else activeGroups.set(folderId, [thread]);
    }
    append("pinned", sections.pinned);
    for (const folder of folders) append("active", activeGroups.get(folder.id) ?? [], folder);
    append("active", activeGroups.get(null) ?? []);
    if (sections.snoozed.length > 0) append("snoozed", expanded.snoozed ? sections.snoozed : []);
    append("settled", expanded.settled ? visibleSettled : []);
    if (expanded.settled && settledCount > visibleSettled.length) {
      result.push({
        key: "settled-more",
        section: "settled",
        more: true,
        offset,
        height: rowHeight,
      });
    }
    return result;
  }, [sections, expanded, visibleSettled, settledCount, rowHeight, headerHeight, folders]);
  const list = useRef<LegendListRef>(null);
  const geometry = useRef({ height: 0, offset: 0 });
  const drag = useRef<Drag | null>(null);
  const frame = useRef<number | null>(null);
  const [preview, setPreview] = useState<Drag | null>(null);
  const [translateY] = useState(() => new Animated.Value(0));
  const latest = useRef({ rows, planners, configs, moveThread, activeAutoSorted });
  // oxlint-disable-next-line react/refs -- The autoscroll rAF loop started at drag start reads the current rows and planners on every frame.
  latest.current = { rows, planners, configs, moveThread, activeAutoSorted };

  function stop() {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
    drag.current = null;
    setPreview(null);
  }
  const orderVersion = rows
    .map(
      (row) =>
        `${row.key}:${row.height}:${row.folder?.id}:${row.thread?.pinOrderKey}:${row.thread?.activeOrderKey}`,
    )
    .join("|");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the in-progress drag gesture when the thread order changes underneath it
  useEffect(() => {
    // oxlint-disable-next-line react/exhaustive-effect-dependencies, react/set-state-in-effect -- A changed thread order cancels the in-progress drag and clears its preview; stop only touches refs and state setters.
    stop();
  }, [orderVersion]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the pending drag animation frame on unmount
  useEffect(
    () => () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
    },
    [],
  );

  function update(translation: number, isInitial = false) {
    const current = drag.current;
    if (current === null) return;
    current.translation = translation;
    const { height, offset } = geometry.current;
    const y = current.startY + translation;
    translateY.setValue(Math.max(0, Math.min(height - rowHeight, y - rowHeight / 2)));
    const contentY = Math.max(0, y + offset);
    const target =
      latest.current.rows.find((row) => contentY < row.offset + row.height) ??
      latest.current.rows.at(-1);
    let destination: Destination | null = null;
    let destinationKey: string | null = null;
    if (target && y >= 0 && y <= height && target.section !== "snoozed") {
      const folder = target.folder ?? null;
      const filing =
        target.section === "active" &&
        (folder !== null || (current.sourceSection === "active" && current.sourceFolder !== null));
      if (filing) {
        if (
          current.sourceSection === "active" &&
          folder?.id !== current.sourceFolder?.id &&
          readEnvironmentScope(current.thread.environmentId, AuthOrchestrationOperateScope)
        ) {
          destination = { type: "folder", folder };
          destinationKey = folder ? threadListFolderKey(folder.id) : "active";
        }
      } else {
        const section = target.section;
        const move: SectionDestination = {
          section,
          targetId: section !== "settled" && target.thread ? target.key : null,
          placement:
            section === "settled" || !target.thread || contentY < target.offset + target.height / 2
              ? "before"
              : "after",
        };
        const allowed =
          section === "settled"
            ? current.sourceSection !== "settled" && configs.has(current.thread.environmentId)
            : latest.current.planners[section](keyOf(current.thread), move) !== null;
        if (allowed) {
          destination = { type: "section", move };
          destinationKey = move.targetId ?? section;
        }
      }
    }
    const previous = current.destination;
    const samePlacement =
      previous?.type === "section" && destination?.type === "section"
        ? previous.move.placement === destination.move.placement
        : previous?.type === destination?.type;
    if (current.destinationKey !== destinationKey || !samePlacement) {
      current.destination = destination;
      current.destinationKey = destinationKey;
      if (!isInitial) void Haptics.selectionAsync();
      setPreview({ ...current });
    }
  }
  function start(row: Row) {
    if (!row.thread || preview !== null) return;
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    drag.current = {
      orderVersion,
      sourceSection: row.section,
      sourceFolder: row.folder ?? null,
      thread: row.thread,
      startY: row.offset + row.height / 2 - geometry.current.offset,
      translation: 0,
      destination: null,
      destinationKey: null,
    };
    setPreview({ ...drag.current });
    update(0, true);
    // oxlint-disable-next-line react/purity -- runs in an event handler (oxc#27309)
    let last = performance.now();
    const tick = () => {
      const current = drag.current;
      if (!current) return;
      const timestamp = performance.now();
      const dt = Math.min(timestamp - last, 32);
      last = timestamp;
      const bounds = geometry.current;
      const y = current.startY + current.translation;
      const speed =
        y < 48
          ? -Math.min(1, (48 - y) / 48)
          : y > bounds.height - 48
            ? Math.min(1, (y - bounds.height + 48) / 48)
            : 0;
      const tail = latest.current.rows.at(-1);
      const maximum = Math.max(0, (tail ? tail.offset + tail.height : 0) - bounds.height);
      const offset = Math.max(0, Math.min(maximum, bounds.offset + speed * dt * 0.5));
      if (offset !== bounds.offset) {
        bounds.offset = offset;
        list.current?.scrollToOffset({ offset, animated: false });
        update(current.translation);
      }
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }
  const visiblePreview = preview?.orderVersion === orderVersion ? preview : null;
  const sourceRow = visiblePreview
    ? rows.find((row) => row.key === keyOf(visiblePreview.thread))
    : undefined;
  const destination = visiblePreview?.destination;
  const targetRow = visiblePreview?.destinationKey
    ? rows.find((row) => row.key === visiblePreview.destinationKey)
    : undefined;
  const insertionOffset = targetRow
    ? targetRow.offset +
      (!targetRow.thread ||
      (destination?.type === "section" && destination.move.placement === "after")
        ? targetRow.height
        : 0)
    : sourceRow?.offset;
  const dropLabel =
    destination?.type === "folder"
      ? (destination.folder?.name ?? gt`Remove from folder`)
      : destination?.type === "section" && visiblePreview
        ? threadDragAction(visiblePreview.sourceSection, destination.move.section, m)
        : null;
  return (
    <Modal
      visible
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={props.onClose}
    >
      <GestureHandlerRootView style={{ flex: 1 }}>
        {/* A Modal is its own native hierarchy, so measure its own safe area, including side
            insets for the camera, instead of the presenting screen's. */}
        <SafeAreaProvider style={{ flex: 1 }}>
          <View className="flex-1 bg-screen">
            <SafeAreaView style={{ flex: 1 }}>
              <SheetHeader
                presentation="inline"
                title={gt`Arrange threads`}
                onClose={props.onClose}
                accessibilityLabel={gt`Close arrange threads`}
              />
              <Text className="px-5 pb-3 text-sm text-foreground-muted">
                {folders.length > 0 ? (
                  <T>
                    Drag the handles to reorder threads or move them between sections and folders.
                  </T>
                ) : (
                  <T>Drag to reorder, pin, or settle. Changes save when you drop.</T>
                )}
              </Text>
              <View
                onLayout={(event) => {
                  geometry.current.height = event.nativeEvent.layout.height;
                }}
                className="flex-1"
                style={{ overflow: "hidden" }}
              >
                {/* oxlint-disable-next-line t3code/require-registered-list-scroll -- A full-screen Modal with an inline header; there is no navigation header to register with. */}
                <LegendList
                  ref={list}
                  data={rows}
                  keyExtractor={(row) => row.key}
                  extraData={{
                    visiblePreview,
                    insertionOffset,
                    dropBusy,
                    pendingOrder,
                    listEnvironments,
                    planners,
                    configs,
                    activeAutoSorted,
                  }}
                  // Keep the source gesture mounted even when edge scrolling carries it offscreen.
                  alwaysRender={{ keys: sourceRow ? [sourceRow.key] : [] }}
                  recycleItems={false}
                  scrollEnabled={visiblePreview === null}
                  onScroll={(event) => {
                    geometry.current.offset = event.nativeEvent.contentOffset.y;
                  }}
                  scrollEventThrottle={16}
                  getFixedItemSize={(row) => row.height}
                  renderItem={({ item }) => {
                    const thread = item.thread;
                    const planner =
                      item.section === "pinned" || item.section === "active"
                        ? planners[item.section]
                        : null;
                    const configLoaded = thread ? configs.has(thread.environmentId) : false;
                    const canFile =
                      item.section === "active" &&
                      thread !== undefined &&
                      folders.length > 0 &&
                      readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope);
                    const sectionActions = thread
                      ? (["pinned", "active", "settled"] as const).flatMap<{
                          name: "pinned" | "active" | "settled";
                          label: string;
                        }>((section) => {
                          if (section === item.section) return [];
                          const label = threadDragAction(item.section, section, m);
                          if (!label) return [];
                          if (section === "settled" || (section === "active" && activeAutoSorted))
                            return configLoaded ? [{ name: section, label }] : [];
                          if (
                            ((section === "pinned" || thread.pinnedAt != null) && !configLoaded) ||
                            (section === "active" && item.section === "settled" && !configLoaded) ||
                            (section === "active" && item.section === "snoozed" && !configLoaded)
                          )
                            return [];
                          return planners[section](item.key, {
                            section,
                            targetId: null,
                            placement: "before",
                          })
                            ? [{ name: section, label }]
                            : [];
                        })
                      : [];
                    return (
                      <ArrangementRow
                        height={item.height}
                        dragging={visiblePreview !== null}
                        lifted={item.key === sourceRow?.key}
                        offset={
                          sourceRow && insertionOffset !== undefined
                            ? threadDragGapOffset(
                                item.offset,
                                sourceRow.offset,
                                sourceRow.height,
                                insertionOffset,
                              )
                            : 0
                        }
                      >
                        {thread ? (
                          <>
                            <Text numberOfLines={2} className="flex-1 text-base">
                              {thread.title}
                            </Text>
                            <DragHandle
                              title={thread.title}
                              disabled={
                                dropBusy ||
                                pendingOrder !== null ||
                                holdingRows ||
                                (!canFile &&
                                  !listEnvironments.pinReorderEnvironmentIds.has(
                                    thread.environmentId,
                                  ) &&
                                  !listEnvironments.activeReorderEnvironmentIds.has(
                                    thread.environmentId,
                                  ))
                              }
                              sectionActions={sectionActions}
                              onSectionMove={(section) => {
                                void moveThread(
                                  thread,
                                  {
                                    section,
                                    targetId: null,
                                    placement: "before",
                                  },
                                  section === "active" && activeAutoSorted
                                    ? { skipActiveReorder: true }
                                    : undefined,
                                );
                              }}
                              canMoveUp={planner?.(item.key, "up") != null}
                              canMoveDown={planner?.(item.key, "down") != null}
                              onStep={(direction) => {
                                void moveThread(thread, direction);
                              }}
                              onStart={() => start(item)}
                              onMove={update}
                              onEnd={(cancelled) => {
                                const current = drag.current;
                                if (cancelled || !current?.destination) {
                                  stop();
                                  return;
                                }
                                if (frame.current !== null) cancelAnimationFrame(frame.current);
                                frame.current = null;
                                drag.current = null;
                                const destination = current.destination;
                                const move =
                                  destination.type === "folder"
                                    ? moveThreadsToFolder(
                                        [current.thread],
                                        destination.folder?.id ?? null,
                                      )
                                    : moveThread(current.thread, destination.move);
                                void move.finally(stop);
                              }}
                            />
                          </>
                        ) : item.more ? (
                          <Pressable
                            disabled={olderSettledShelf.loading}
                            className="flex-1 justify-center self-stretch"
                            onPress={() =>
                              showMoreOlderSettled(olderSettledShelf, () =>
                                setSettledVisibleCount(
                                  (count) => count + THREAD_LIST_V2_SETTLED_PAGE_COUNT,
                                ),
                              )
                            }
                          >
                            <Text className="text-sm text-foreground-muted">
                              {olderSettledShelf.loading
                                ? gt({ context: "older threads are loading" })`Loading`
                                : olderSettledShelf.failed
                                  ? gt`Could not load older threads. Retry`
                                  : gt`${plural(
                                      { count: settledCount - visibleSettled.length },
                                      {
                                        one: part`Show more (${{ count: settledCount - visibleSettled.length }} settled hidden)`,
                                        other: part`Show more (${{ count: settledCount - visibleSettled.length }} settled hidden)`,
                                      },
                                    )}`}
                            </Text>
                          </Pressable>
                        ) : (
                          <Pressable
                            disabled={item.section === "pinned" || item.section === "active"}
                            className="flex-1 justify-center self-stretch"
                            onPress={() => {
                              const section = item.section;
                              if (section === "snoozed" || section === "settled")
                                setExpanded((value) => ({ ...value, [section]: !value[section] }));
                            }}
                          >
                            <Text className="text-sm font-t3-semibold text-foreground-muted">
                              {gt`${{ section: item.folder?.name ?? m(SECTION_LABELS[item.section]) }} (${{ count: item.count ?? 0 }})`}
                            </Text>
                          </Pressable>
                        )}
                      </ArrangementRow>
                    );
                  }}
                />
                {visiblePreview ? (
                  <Animated.View
                    pointerEvents="none"
                    className="absolute left-5 right-5 justify-center rounded-xl border border-border bg-screen px-4"
                    style={{ top: 0, height: rowHeight, transform: [{ translateY }] }}
                  >
                    <Text numberOfLines={dropLabel ? 1 : 2} className="text-base font-t3-medium">
                      {visiblePreview.thread.title}
                    </Text>
                    {dropLabel ? (
                      <Text numberOfLines={1} className="text-xs text-foreground-muted">
                        {dropLabel}
                      </Text>
                    ) : null}
                  </Animated.View>
                ) : null}
              </View>
            </SafeAreaView>
          </View>
        </SafeAreaProvider>
      </GestureHandlerRootView>
    </Modal>
  );
}

export function ThreadArrangementHost() {
  const open = useAtomValue(threadArrangementOpenAtom);
  return open ? (
    <ThreadArrangementSheet onClose={() => appAtomRegistry.set(threadArrangementOpenAtom, false)} />
  ) : null;
}
