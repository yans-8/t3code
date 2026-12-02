import { createClosedLaneNotices, type ClosedLaneNotice, type LaneUndo } from "./closedLaneNotice";
import { SessionContinuation, SessionActionsMenu } from "./SessionContinuation";
import { ContinuationStatus } from "../../threads/personal/ContinuationStatus";
import { OpenPlateLaneContext } from "./SessionPlateCard";
import { ReadingStopButton } from "../../threads/personal/ReadingStopButton";
import { useStableCallback } from "../../../lib/useStableCallback";
import { lanePosition, saveLanePosition } from "./sessionReadingPosition";
import { useIsFocused } from "@react-navigation/native";
import { useCallback } from "react";
import {
  useHardwareKeyboardCommand,
  type HardwareKeyboardCommand,
} from "../../keyboard/hardwareKeyboardCommands";
import { useAtomValue } from "@effect/atom-react";
import {
  scopeThreadRef,
  scopedProjectKey,
  scopedThreadKey,
} from "@t3tools/client-runtime/environment";
import {
  closedLaneUndo,
  isPageMounted,
  laneSlotCount,
  type LanePagerPosition,
  lanesThatLeft,
  listSessionLaneThreads,
  pageIndexFromScroll,
  pullCommits,
  resolvePagerIndex,
  type SessionLaneSource,
  splitLanes,
} from "@t3tools/client-runtime/personal/session-mode";
import {
  threadRuntimeIsActive,
  type EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/models";
import type { ScopedThreadRef } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import * as Haptics from "../../../lib/appHaptics";
import { useGT } from "gt-react-native";
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Keyboard, Pressable, ScrollView, type ScrollViewInstance, View } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import { KeyboardAvoidingView } from "react-native-keyboard-controller";
import Animated, {
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { Button } from "../../../components/ui/Button";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { IconButton } from "../../../components/ui/IconButton";
import { Sheet } from "../../../components/ui/Sheet";
import { Toast } from "../../../components/ui/Toast";
import { cn } from "../../../lib/cn";
import { MOBILE_MOTION } from "../../../lib/designTokens";
import { NativeScrollViewMarker } from "../../../native/NativeScrollViewMarker";
import { NativeStackScreenOptions } from "../../../native/StackHeader";
import { appAtomRegistry } from "../../../state/atom-registry";
import { useQuietThreadShell } from "../../../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../state/preferences";
import { environmentProjects } from "../../../state/projects";
import { workspaceConnections } from "../../../state/workspace";
import { useEnvironmentShellReadiness } from "../../../state/shell";
import { environmentThreadShells, threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { refreshArchivedThreadsForEnvironment } from "../../archive/useArchivedThreadSnapshots";
import { useAtomValueWhileVisible, useHomeRouteVisible } from "../../home/home-route-visibility";
import { useActiveKeyboardHeight } from "../../keyboard/useActiveKeyboardHeight";
import { useWorkspaceTabs } from "../../layout/workspace/WorkspaceTabsContext";
import { needsYouQueueAtom } from "../needs-you-state";
import { listNeedsYouLaneShells } from "./needsYouLanes";
import { SessionCoordinatorPane, SessionLanePane } from "./SessionPanes";
import { useOpenLaneThread } from "./SessionThreadPane";
import { SessionPlateViewport } from "./SessionPlateViewport";
import { setSessionCoordinator } from "./sessionState";

interface Lane {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  readonly title: string;
  readonly detail: string | null;
  readonly status: "working" | "waiting" | "ready";
}

/** Narrower than this, the lanes page one per screen and the plate comes down as a sheet. */
const SIDE_BY_SIDE_MIN_WIDTH = 640;
/** The plate column beside an iPad's lanes: two 300pt lanes still fit beside it in landscape. */
const PLATE_COLUMN_WIDTH = 340;
const NO_SHORTCUTS = [] as const;
const LANE_SHORTCUTS = ["sessionNextLane", "sessionPreviousLane"] as const;
const CLOSED_NOTICE_MS = 5_000;
const SHEET_SPRING = { damping: 24, stiffness: 260, mass: 0.9, reduceMotion: ReduceMotion.System };
const SHEET_TIMING = { duration: MOBILE_MOTION.enter, reduceMotion: ReduceMotion.System };

function useSessionLanes(
  coordinator: ScopedThreadRef,
  source: SessionLaneSource,
  visible: boolean,
) {
  const gt = useGT();
  const shells = useAtomValueWhileVisible(environmentThreadShells.quietThreadShellsAtom, visible);
  const needsYouQueue = useAtomValueWhileVisible(needsYouQueueAtom, visible);
  const projects = useAtomValueWhileVisible(environmentProjects.projectsAtom, visible);
  const hosts = useAtomValueWhileVisible(workspaceConnections.environmentsAtom, visible);
  const projectTitles = new Map(
    projects.map((project) => [
      scopedProjectKey({ environmentId: project.environmentId, projectId: project.id }),
      project.title,
    ]),
  );
  const hostTitles = new Map(hosts.map((host) => [host.environmentId, host.environmentLabel]));
  const toLanes = (threads: ReadonlyArray<EnvironmentThreadShell>): Lane[] => {
    const labels = threads.map((thread) => ({
      title: thread.title,
      project: projectTitles.get(
        scopedProjectKey({ environmentId: thread.environmentId, projectId: thread.projectId }),
      ),
      host: hostTitles.get(thread.environmentId),
      branch: thread.branch,
    }));
    return threads.map((thread, index) => {
      const ref = scopeThreadRef(thread.environmentId, thread.id);
      const waiting =
        thread.hasPendingApprovals ||
        thread.hasPendingUserInput ||
        thread.hasActionableProposedPlan ||
        (thread.pendingSubagentRequest ?? null) !== null;
      const status = waiting
        ? "waiting"
        : threadRuntimeIsActive(thread.runtime)
          ? "working"
          : "ready";
      const label = labels[index]!;
      const peers = labels.filter((other) => other !== label && other.title === label.title);
      const distinct = (field: "project" | "host" | "branch") =>
        label[field] && peers.every((other) => other[field] !== label[field]) ? label[field] : null;
      const detail =
        peers.length === 0
          ? null
          : (distinct("project") ??
            distinct("host") ??
            distinct("branch") ??
            gt("Lane {number}", { number: index + 1 }));
      return { key: scopedThreadKey(ref), ref, title: thread.title, detail, status };
    });
  };
  const sessionLanes = toLanes(listSessionLaneThreads(shells, coordinator));
  const lanes =
    source === "session"
      ? sessionLanes
      : toLanes(listNeedsYouLaneShells(shells, coordinator, needsYouQueue));
  return { sessionLanes, lanes };
}

/**
 * Session mode: the coordinator's plate and one lane per item it opened. On an iPad the plate
 * is a column beside up to two lanes, the rest waiting as tabs; on a phone the lanes page one
 * per screen and the plate pulls down from the top. Lanes follow thread events, never a timer.
 */
export function SessionModeView(props: { readonly coordinator: ScopedThreadRef }) {
  const { coordinator } = props;
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const workspace = useWorkspaceTabs();
  const visible = useHomeRouteVisible();
  const focused =
    useIsFocused() &&
    visible &&
    (workspace?.isTabActive("session") ?? true) &&
    workspace?.settingsOpen !== true;
  const keyboardHeight = useActiveKeyboardHeight(focused);
  // The keyboard lifts the composers itself; the tab bar's room returns when it hides.
  const bottomInset =
    keyboardHeight > 0 ? 0 : Math.max(insets.bottom, workspace?.bottomClearance ?? 0);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const source: SessionLaneSource = AsyncResult.isSuccess(preferences)
    ? (preferences.value.sessionLaneSource ?? "session")
    : "session";
  const openLaneDetail = useOpenLaneThread();
  const coordinatorShell = useQuietThreadShell(coordinator);
  const readiness = useEnvironmentShellReadiness(coordinator.environmentId);
  const shellsLive = readiness.status === "live";
  const { sessionLanes, lanes } = useSessionLanes(coordinator, source, visible);
  const [width, setWidth] = useState<number | null>(null);
  const sideBySide = width !== null && width >= SIDE_BY_SIDE_MIN_WIDTH;
  const coordinatorKey = scopedThreadKey(coordinator);
  const [positions, setPositions] = useState<Record<SessionLaneSource, LanePagerPosition>>(() => ({
    session: lanePosition(coordinatorKey, "session"),
    "needs-you": lanePosition(coordinatorKey, "needs-you"),
  }));
  const position = positions[source];
  const setPosition = useCallback(
    (next: LanePagerPosition) => {
      saveLanePosition(coordinatorKey, source, next);
      setPositions((current) => ({ ...current, [source]: next }));
    },
    [coordinatorKey, source],
  );
  const cycleLane = useStableCallback((command: HardwareKeyboardCommand) => {
    if (!focused || lanes.length < 2) return false;
    const keys = lanes.map((lane) => lane.key);
    const current = resolvePagerIndex(keys, position);
    const step = command === "sessionPreviousLane" ? -1 : 1;
    const index = (current + step + keys.length) % keys.length;
    Keyboard.dismiss();
    setPosition({ key: keys[index] ?? null, index });
    return true;
  });
  useHardwareKeyboardCommand(
    focused && lanes.length >= 2 ? LANE_SHORTCUTS : NO_SHORTCUTS,
    cycleLane,
  );

  const archive = useAtomCommand(threadEnvironment.archive, { reportFailure: false });
  const unsettle = useAtomCommand(threadEnvironment.unsettle, { reportFailure: false });
  const unarchive = useAtomCommand(threadEnvironment.unarchive, { reportFailure: false });
  const [closingKeys, setClosingKeys] = useState<ReadonlySet<string>>(() => new Set());
  const recentlyAnnouncedRef = useRef<string | null>(null);

  const [notice, setNotice] = useState<ClosedLaneNotice<Lane> | null>(null);
  const [notices] = useState(() => createClosedLaneNotices<Lane>(setNotice));

  const showClosedNotice = (lane: Lane, undo: LaneUndo) => {
    recentlyAnnouncedRef.current = lane.key;
    notices.show(lane, undo);
  };

  const closeLane = async (lane: Lane) => {
    if (closingKeys.has(lane.key)) return;
    setClosingKeys((current) => new Set([...current, lane.key]));
    const result = await archive({
      environmentId: lane.ref.environmentId,
      input: { threadId: lane.ref.threadId },
    });
    setClosingKeys((current) => {
      const next = new Set(current);
      next.delete(lane.key);
      return next;
    });
    if (result._tag === "Failure") {
      Dialog.alert(gt("Could not close the lane"), gt("The thread could not be archived."));
      return;
    }
    refreshArchivedThreadsForEnvironment(lane.ref.environmentId);
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    showClosedNotice(lane, "unarchive");
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the Closed notice offers Undo for five seconds, then goes
  useEffect(() => {
    if (notice?.phase !== "closed") return;
    const timer = setTimeout(() => notices.dismiss(notice), CLOSED_NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice, notices]);

  const reopenLane = async (lane: Lane, undo: NonNullable<LaneUndo>) => {
    const { environmentId, threadId } = lane.ref;
    const result =
      undo === "unsettle"
        ? await unsettle({ environmentId, input: { threadId, reason: "user" } })
        : await unarchive({ environmentId, input: { threadId } });
    if (result._tag === "Failure") return false;
    if (undo === "unarchive") refreshArchivedThreadsForEnvironment(environmentId);
    return true;
  };

  // Also notice lanes closed externally (agent settling itself or coordinator refresh).
  const previousLanes = useRef<ReadonlyArray<Lane> | null>(null);
  const announceLanesThatLeft = useEffectEvent((next: ReadonlyArray<Lane> | null) => {
    const previous = previousLanes.current;
    previousLanes.current = next;
    if (previous === null || next === null) return;
    const left = lanesThatLeft(previous, next).at(-1);
    if (left === undefined) return;
    if (recentlyAnnouncedRef.current === left.key) {
      recentlyAnnouncedRef.current = null;
      return;
    }
    showClosedNotice(
      left,
      closedLaneUndo(appAtomRegistry.get(environmentThreadShells.threadShellAtom(left.ref))),
    );
  });
  const trackedLanes = source === "session" && shellsLive ? sessionLanes : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- notices a lane that left this session, whatever closed it
  useEffect(() => announceLanesThatLeft(trackedLanes), [trackedLanes]);

  const setSource = (next: SessionLaneSource) => {
    if (next !== source) {
      void Haptics.selectionAsync();
      void savePreferences({ sessionLaneSource: next });
    }
  };
  const sourceToggle = <SourceToggle source={source} onSelect={setSource} />;
  const exit = () => setSessionCoordinator(null);
  const emptyLanes = (
    <View className="flex-1 items-center justify-center gap-2 p-8">
      <Text textRole="headline" className="text-center font-t3-bold">
        {source === "session" ? gt("No lanes open") : gt("Nothing needs you")}
      </Text>
      {source === "session" ? (
        <Text textRole="footnote" className="text-center text-foreground-muted">
          {gt('Ask the coordinator to open items, for example "do 3, 5".')}
        </Text>
      ) : null}
    </View>
  );
  const coordinatorPane = (close?: () => void) => (
    <OpenPlateLaneContext
      value={(ref) => {
        const key = scopedThreadKey(ref);
        const index = lanes.findIndex((lane) => lane.key === key);
        if (source === "session" && index >= 0) setPosition({ key, index });
        else openLaneDetail(ref);
        close?.();
      }}
    >
      <SessionCoordinatorPane
        threadRef={coordinator}
        settled={shellsLive}
        compact={!sideBySide}
        compactApproval={keyboardHeight > 0}
        showApprovalEntry={!sideBySide || lanes.length === 0}
      />
    </OpenPlateLaneContext>
  );

  return (
    <KeyboardAvoidingView
      behavior="padding"
      className="flex-1 bg-screen"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      <NativeStackScreenOptions options={{ headerShown: false }} />
      <>
        <View
          className="min-h-0 flex-1"
          style={{ paddingTop: insets.top, paddingBottom: bottomInset }}
        >
          <ReadingStopButton />
          <ContinuationStatus
            environmentId={coordinator.environmentId}
            target={coordinator.threadId}
          />
          {width === null ? null : sideBySide ? (
            <WideSession
              title={coordinatorShell?.title ?? null}
              width={width}
              position={position}
              setPosition={setPosition}
              lanes={lanes}
              closingKeys={closingKeys}
              compactApproval={keyboardHeight > 0}
              sessionMenu={
                coordinatorShell ? (
                  <SessionContinuation
                    key={JSON.stringify([source, position.key])}
                    shell={coordinatorShell}
                  />
                ) : null
              }
              sourceToggle={sourceToggle}
              coordinatorPane={coordinatorPane}
              emptyLanes={emptyLanes}
              onDone={(lane) => void closeLane(lane)}
              onExit={exit}
            />
          ) : (
            <PhoneSession
              key={source}
              width={width}
              position={position}
              setPosition={setPosition}
              source={source}
              lanes={lanes}
              closingKeys={closingKeys}
              compactApproval={keyboardHeight > 0}
              coordinatorShell={coordinatorShell}
              sourceToggle={sourceToggle}
              coordinatorPane={coordinatorPane}
              emptyLanes={emptyLanes}
              onDone={(lane) => void closeLane(lane)}
              onExit={exit}
            />
          )}
        </View>
      </>
      {notice === null ? null : (
        <View
          className="absolute z-[100] left-4 right-4"
          style={{ bottom: bottomInset + 72 }}
          pointerEvents="box-none"
        >
          <Toast
            key={notice.id}
            message={
              notice.phase === "reopening"
                ? gt("Reopening…")
                : notice.phase === "failed"
                  ? gt("Could not reopen {title}", { title: notice.lane.title })
                  : gt("Closed {title}", { title: notice.lane.title })
            }
            busy={notice.phase === "reopening"}
            tone={notice.phase === "failed" ? "danger" : "default"}
            {...(notice.phase === "reopening"
              ? { dismissMode: "button" as const }
              : { dismissMode: "swipe" as const, onDismiss: () => notices.dismiss(notice) })}
            {...(notice.undo !== null && notice.phase !== "reopening"
              ? {
                  action: {
                    label: notice.phase === "failed" ? gt("Try again") : gt("Undo"),
                    onPress: () => void notices.reopen(notice, reopenLane),
                  },
                }
              : {})}
          />
        </View>
      )}
    </KeyboardAvoidingView>
  );
}

function SourceToggle(props: {
  readonly source: SessionLaneSource;
  readonly onSelect: (source: SessionLaneSource) => void;
}) {
  const gt = useGT();
  const options: ReadonlyArray<{ readonly value: SessionLaneSource; readonly label: string }> = [
    { value: "session", label: gt("Session") },
    { value: "needs-you", label: gt("Needs me") },
  ];
  return (
    <View accessibilityRole="tablist" className="flex-row rounded-full bg-secondary p-0.5">
      {options.map((option) => {
        const selected = option.value === props.source;
        return (
          <Pressable
            key={option.value}
            accessibilityRole="tab"
            accessibilityState={{ selected }}
            onPress={() => props.onSelect(option.value)}
            className={cn(
              "min-h-11 items-center justify-center rounded-full px-3.5",
              selected && "bg-card",
            )}
          >
            <Text
              numberOfLines={1}
              textRole="footnote"
              className={selected ? "font-t3-bold text-foreground" : "text-foreground-muted"}
            >
              {option.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

/** iPad and other wide panes: the plate column, lanes side by side, the rest as tabs. */
function WideSession(props: {
  readonly title: string | null;
  readonly width: number;
  readonly position: LanePagerPosition;
  readonly setPosition: (position: LanePagerPosition) => void;
  readonly lanes: ReadonlyArray<Lane>;
  readonly closingKeys: ReadonlySet<string>;
  readonly compactApproval: boolean;
  readonly sourceToggle: ReactNode;
  readonly sessionMenu: ReactNode;
  readonly coordinatorPane: (close?: () => void) => ReactNode;
  readonly emptyLanes: ReactNode;
  readonly onDone: (lane: Lane) => void;
  readonly onExit: () => void;
}) {
  const gt = useGT();
  const [areaWidth, setAreaWidth] = useState<number | null>(null);
  const rail = props.width >= 820;
  const laneIndex = resolvePagerIndex(
    props.lanes.map((lane) => lane.key),
    props.position,
  );
  const activeKey = props.lanes[laneIndex]?.key ?? null;
  const slots = laneSlotCount(props.lanes.length, areaWidth, "tablet");
  const { visible } = splitLanes(props.lanes, slots, activeKey);
  const laneSelector =
    props.lanes.length <= 1 ? null : (
      <ScrollView
        horizontal={!rail}
        accessibilityLabel={gt("Open lanes ({count})", { count: props.lanes.length })}
        className={
          rail ? "w-40 shrink-0 border-e border-border bg-subtle" : "grow-0 border-b border-border"
        }
        contentContainerClassName={rail ? "gap-1 px-2 py-2" : "gap-1 px-2"}
      >
        {props.lanes.map((lane, index) => (
          <LaneChoice
            key={lane.key}
            lane={lane}
            selected={lane.key === activeKey}
            onPress={() => props.setPosition({ key: lane.key, index })}
            className={rail ? undefined : "max-w-48"}
          />
        ))}
      </ScrollView>
    );
  return (
    <>
      <View className="min-h-14 flex-row items-center gap-3 border-b border-border px-4">
        <Text textRole="headline" className="font-t3-bold">
          {gt("Session")}
        </Text>
        {props.title === null ? null : (
          <Text
            numberOfLines={1}
            textRole="footnote"
            className="min-w-0 shrink text-foreground-muted"
          >
            {props.title}
          </Text>
        )}
        <View className="min-w-0 flex-1" />
        {props.sourceToggle}
        {props.sessionMenu}
        <IconButton
          icon="xmark"
          accessibilityLabel={gt("Exit session mode")}
          onPress={props.onExit}
        />
      </View>
      {!rail ? laneSelector : null}
      <View className="min-h-0 flex-1 flex-row">
        {rail ? laneSelector : null}
        <View className="border-e border-border" style={{ width: PLATE_COLUMN_WIDTH }}>
          {props.coordinatorPane()}
        </View>
        <View
          className="min-h-0 min-w-0 flex-1 flex-row"
          onLayout={(event) => setAreaWidth(event.nativeEvent.layout.width)}
        >
          {visible.length === 0
            ? props.emptyLanes
            : visible.map((lane) => (
                <SessionLanePane
                  key={lane.key}
                  threadRef={lane.ref}
                  compact={false}
                  compactApproval={props.compactApproval}
                  showApprovalEntry={lane.key === activeKey}
                  closing={props.closingKeys.has(lane.key)}
                  onDone={() => props.onDone(lane)}
                  className="border-e border-border"
                />
              ))}
        </View>
      </View>
    </>
  );
}

/** A phone: one lane per screen, reachable lane actions, and spring plate sheet. */
function PhoneSession(props: {
  readonly width: number;
  readonly source: SessionLaneSource;
  readonly position: LanePagerPosition;
  readonly setPosition: (position: LanePagerPosition) => void;
  readonly lanes: ReadonlyArray<Lane>;
  readonly closingKeys: ReadonlySet<string>;
  readonly compactApproval: boolean;
  readonly sourceToggle: ReactNode;
  readonly coordinatorShell: EnvironmentThreadShell | null;
  readonly coordinatorPane: (close?: () => void) => ReactNode;
  readonly emptyLanes: ReactNode;
  readonly onDone: (lane: Lane) => void;
  readonly onExit: () => void;
}) {
  const gt = useGT();
  const openLaneThread = useOpenLaneThread();
  const [plateOpen, setPlateOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [sheetHeight, setSheetHeight] = useState(0);
  const hasMeasuredSheet = useRef(false);
  const sheetTop = useSharedValue(-10_000);
  const keys = props.lanes.map((lane) => lane.key);
  const { position, setPosition } = props;
  const index = resolvePagerIndex(keys, position);
  const activeLane = props.lanes[index] ?? null;

  const menuActions = {
    onExit: props.onExit,
    onOpenThread: activeLane ? () => openLaneThread(activeLane.ref) : undefined,
  };
  const sessionMenu = props.coordinatorShell ? (
    <SessionContinuation key={activeLane?.key} shell={props.coordinatorShell} {...menuActions} />
  ) : (
    <SessionActionsMenu {...menuActions} />
  );

  const pagerRef = useRef<ScrollViewInstance>(null);

  const togglePlate = (next: boolean) => {
    Keyboard.dismiss();
    setPlateOpen(next);
  };

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native pager to the lane it should show after lanes change
  useLayoutEffect(() => {
    pagerRef.current?.scrollTo({ x: index * props.width, animated: false });
  }, [index, props.width]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the plate sheet to open or closed on the UI thread without a first-mount fly-in
  useEffect(() => {
    if (sheetHeight === 0) return;
    if (!hasMeasuredSheet.current) {
      hasMeasuredSheet.current = true;
      sheetTop.set(plateOpen ? 0 : -sheetHeight);
      return;
    }
    sheetTop.set(withSpring(plateOpen ? 0 : -sheetHeight, SHEET_SPRING));
  }, [plateOpen, sheetHeight, sheetTop]);

  const finishPull = (deltaY: number, direction: "down" | "up", canceled: boolean) => {
    const commits = !canceled && pullCommits(deltaY, direction);
    const open = direction === "down" ? commits : !commits;
    if (open === plateOpen) {
      sheetTop.set(withTiming(open ? 0 : -sheetHeight, SHEET_TIMING));
    } else {
      togglePlate(open);
    }
  };
  const pullDown = usePanGesture({
    activeOffsetY: 10,
    failOffsetX: [-20, 20],
    onUpdate: (event) => {
      sheetTop.set(Math.min(0, -sheetHeight + Math.max(0, event.translationY)));
    },
    onDeactivate: (event) => {
      runOnJS(finishPull)(event.translationY, "down", event.canceled);
    },
  });
  const pullUp = usePanGesture({
    activeOffsetY: [-10, 10],
    onUpdate: (event) => {
      sheetTop.set(Math.max(-sheetHeight, Math.min(0, event.translationY)));
    },
    onDeactivate: (event) => {
      runOnJS(finishPull)(event.translationY, "up", event.canceled);
    },
  });
  const sheetStyle = useAnimatedStyle(() => ({ transform: [{ translateY: sheetTop.value }] }));
  const showInlineCoordinator = props.source === "session" && props.lanes.length === 0;
  const plateCoversLane = plateOpen && !showInlineCoordinator;

  return (
    <View
      className="min-h-0 flex-1"
      onLayout={(event) => {
        setSheetHeight(Math.round(event.nativeEvent.layout.height));
      }}
    >
      <View
        className={cn("min-h-0 flex-1", plateCoversLane && "opacity-0")}
        pointerEvents={plateCoversLane ? "none" : "auto"}
        accessibilityElementsHidden={plateCoversLane}
        importantForAccessibility={plateCoversLane ? "no-hide-descendants" : "auto"}
      >
        {/* Pulling the merged 52pt top bar down brings the plate down when lanes are active. */}
        <GestureDetector gesture={pullDown}>
          <View className="min-h-[52px] flex-row items-center gap-1 border-b border-border px-2">
            {showInlineCoordinator ? (
              <>
                <View className="min-w-0 flex-1 flex-row items-center gap-2 pl-2">
                  {props.sourceToggle}
                </View>
                {sessionMenu}
              </>
            ) : (
              <>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: plateOpen }}
                  onPress={() => togglePlate(true)}
                  className="min-h-11 flex-row items-center gap-1 rounded-full border border-border px-3 active:opacity-70"
                >
                  <Text textRole="caption" className="font-t3-semibold text-foreground">
                    {props.source === "needs-you" ? gt("Needs me") : gt("Plate")}
                  </Text>
                  <SymbolView
                    name="chevron.down"
                    size={12}
                    tintColorClassName="accent-icon-subtle"
                  />
                </Pressable>
                <View className="min-w-0 flex-1 px-2">
                  {activeLane === null ? (
                    <Text textRole="headline" className="font-t3-bold">
                      {gt("Session")}
                    </Text>
                  ) : (
                    <>
                      <Text numberOfLines={1} textRole="headline" className="font-t3-bold">
                        {activeLane.title}
                      </Text>
                      {activeLane.detail ? (
                        <Text
                          numberOfLines={1}
                          textRole="caption"
                          className="text-foreground-muted"
                        >
                          {activeLane.detail}
                        </Text>
                      ) : null}
                    </>
                  )}
                </View>
                {sessionMenu}
              </>
            )}
          </View>
        </GestureDetector>
        {showInlineCoordinator ? (
          <View className="min-h-0 flex-1">{props.coordinatorPane()}</View>
        ) : props.lanes.length === 0 ? (
          props.emptyLanes
        ) : (
          // Register the pager so UIKit doesn't attach its scroll-edge blur to a lane's text input.
          <NativeScrollViewMarker
            style={{ flex: 1 }}
            scrollEdgeEffects={{ top: "hidden", bottom: "hidden", left: "hidden", right: "hidden" }}
          >
            <ScrollView
              ref={pagerRef}
              horizontal
              pagingEnabled
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              className="min-h-0 flex-1"
              onScrollBeginDrag={() => Keyboard.dismiss()}
              contentOffset={{ x: index * props.width, y: 0 }}
              onMomentumScrollEnd={(event) => {
                const next = pageIndexFromScroll(
                  event.nativeEvent.contentOffset.x,
                  props.width,
                  keys.length,
                );
                if (next !== index) setPosition({ key: keys[next] ?? null, index: next });
              }}
            >
              {props.lanes.map((lane, laneIndex) => (
                <View
                  key={lane.key}
                  style={{ width: props.width }}
                  accessibilityElementsHidden={laneIndex !== index}
                  importantForAccessibility={laneIndex === index ? "auto" : "no-hide-descendants"}
                >
                  {isPageMounted(laneIndex, index) ? (
                    <SessionLanePane
                      threadRef={lane.ref}
                      compact
                      hideHeader
                      compactApproval={props.compactApproval}
                      showApprovalEntry={laneIndex === index}
                      closing={props.closingKeys.has(lane.key)}
                      onDone={() => props.onDone(lane)}
                    />
                  ) : null}
                </View>
              ))}
            </ScrollView>
          </NativeScrollViewMarker>
        )}
        {activeLane !== null ? (
          <View className="min-h-11 flex-row items-center justify-between gap-1 border-t border-border px-2">
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Switch lane ({current} of {count})", {
                current: index + 1,
                count: props.lanes.length,
              })}
              accessibilityValue={{
                text: [activeLane.title, activeLane.detail].filter(Boolean).join(", "),
              }}
              onPress={() => {
                Keyboard.dismiss();
                setSwitcherOpen(true);
              }}
              className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2 px-2 active:opacity-70"
            >
              {activeLane.status === "working" ? (
                <View className="size-1.5 shrink-0 rounded-full bg-primary" />
              ) : activeLane.status === "waiting" ? (
                <View className="size-1.5 shrink-0 rounded-full bg-warning-foreground" />
              ) : null}
              <Text textRole="footnote" className="min-w-0 shrink font-t3-semibold text-foreground">
                {gt("Open lanes ({count})", { count: props.lanes.length })}
              </Text>
              <SymbolView name="chevron.up" size={11} tintColorClassName="accent-icon-subtle" />
            </Pressable>
            <Button
              tone="text"
              icon="checkmark"
              label={gt("Done")}
              accessibilityLabel={gt("Mark lane done")}
              disabled={props.closingKeys.has(activeLane.key)}
              onPress={() => props.onDone(activeLane)}
            />
          </View>
        ) : null}
      </View>

      {!showInlineCoordinator ? (
        <SessionPlateViewport>
          <Animated.View
            pointerEvents={plateOpen ? "auto" : "none"}
            className="absolute left-0 right-0 top-0 overflow-hidden rounded-b-3xl border-b border-border bg-screen"
            style={[{ height: sheetHeight }, sheetStyle]}
            accessibilityViewIsModal={plateOpen}
            accessibilityElementsHidden={!plateOpen}
            importantForAccessibility={plateOpen ? "auto" : "no-hide-descendants"}
          >
            <View className="min-h-12 flex-row items-center justify-between border-b border-border px-2">
              {props.sourceToggle}
            </View>
            <View className="min-h-0 flex-1">
              {props.coordinatorPane(() => togglePlate(false))}
            </View>
            <GestureDetector gesture={pullUp}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Close the plate")}
                onPress={() => togglePlate(false)}
                className="min-h-11 flex-row items-center justify-center gap-2 border-t border-border"
              >
                <SymbolView name="chevron.up" size={12} tintColorClassName="accent-icon-subtle" />
                <Text textRole="footnote" className="font-t3-semibold">
                  {gt("Close")}
                </Text>
              </Pressable>
            </GestureDetector>
          </Animated.View>
        </SessionPlateViewport>
      ) : null}
      {switcherOpen ? (
        <Sheet
          title={gt("Open lanes ({count})", { count: props.lanes.length })}
          onClose={() => setSwitcherOpen(false)}
        >
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            contentContainerClassName="px-4 pb-8 pt-2"
          >
            {props.lanes.map((lane, laneIndex) => (
              <LaneChoice
                key={lane.key}
                lane={lane}
                selected={laneIndex === index}
                onPress={() => {
                  setPosition({ key: lane.key, index: laneIndex });
                  setSwitcherOpen(false);
                }}
              />
            ))}
          </ScrollView>
        </Sheet>
      ) : null}
    </View>
  );
}

function LaneChoice(props: {
  readonly lane: Lane;
  readonly selected: boolean;
  readonly onPress: () => void;
  readonly className?: string;
}) {
  const gt = useGT();
  const status =
    props.lane.status === "waiting"
      ? gt("Waiting")
      : props.lane.status === "working"
        ? gt("Working")
        : gt("Ready");
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={[props.lane.title, props.lane.detail].filter(Boolean).join(", ")}
      accessibilityValue={{ text: status }}
      accessibilityState={{ selected: props.selected }}
      onPress={() => {
        void Haptics.selectionAsync();
        props.onPress();
      }}
      className={cn(
        "min-h-11 min-w-0 flex-row items-center gap-2 rounded-xl px-3 active:opacity-70",
        props.selected && "bg-thread-selected",
        props.className,
      )}
    >
      <View
        className={cn(
          "size-2 shrink-0 rounded-full",
          props.lane.status === "waiting"
            ? "bg-warning-foreground"
            : props.lane.status === "working"
              ? "bg-primary"
              : "bg-adaptive-emerald-600-400",
        )}
      />
      <View className="min-w-0 flex-1 py-1">
        <Text
          numberOfLines={2}
          textRole="footnote"
          className={cn(props.selected && "font-t3-semibold")}
        >
          {props.lane.title}
        </Text>
        {props.lane.detail ? (
          <Text numberOfLines={2} textRole="caption" className="text-foreground-muted">
            {props.lane.detail}
          </Text>
        ) : null}
      </View>
      {props.selected ? (
        <SymbolView name="checkmark" size={13} tintColorClassName="accent-primary" />
      ) : null}
    </Pressable>
  );
}
