import { useAtomValue } from "@effect/atom-react";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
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
import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { AsyncResult } from "effect/reactivity";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";
import { Pressable, ScrollView, type ScrollViewInstance, View } from "react-native";
import { usePanGesture, GestureDetector } from "react-native-gesture-handler";
import { KeyboardAvoidingView, useKeyboardState } from "react-native-keyboard-controller";
import Animated, {
  ReduceMotion,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import * as Dialog from "../../../components/ui/Dialog";
import { IconButton } from "../../../components/ui/IconButton";
import { Toast } from "../../../components/ui/Toast";
import { cn } from "../../../lib/cn";
import { MOBILE_MOTION } from "../../../lib/designTokens";
import { appAtomRegistry } from "../../../state/atom-registry";
import { useQuietThreadShell, useThreadShells } from "../../../state/entities";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../state/preferences";
import { useEnvironmentShellReadiness } from "../../../state/shell";
import { environmentThreadShells, threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useWorkspaceTabs } from "../../layout/workspace/WorkspaceTabsContext";
import { useNeedsYouQueue } from "../needs-you-state";
import { listNeedsYouLaneShells } from "./needsYouLanes";
import { SessionCoordinatorPane, SessionLanePane } from "./SessionPanes";
import { setSessionCoordinator } from "./sessionState";

interface Lane {
  readonly key: string;
  readonly ref: ScopedThreadRef;
  readonly title: string;
}

interface ClosedNotice {
  readonly id: number;
  readonly lane: Lane;
  readonly undo: "unarchive" | "unsettle" | null;
}

/** Narrower than this, the lanes page one per screen and the plate comes down as a sheet. */
const SIDE_BY_SIDE_MIN_WIDTH = 640;
/** The plate column beside an iPad's lanes: two 300pt lanes still fit beside it in landscape. */
const PLATE_COLUMN_WIDTH = 340;
const CLOSED_NOTICE_MS = 5_000;
const SHEET_TIMING = { duration: MOBILE_MOTION.enter, reduceMotion: ReduceMotion.System };

function useSessionLanes(coordinator: ScopedThreadRef, source: SessionLaneSource) {
  const shells = useThreadShells();
  const needsYouQueue = useNeedsYouQueue();
  const toLane = (thread: (typeof shells)[number]): Lane => {
    const ref = scopeThreadRef(thread.environmentId, thread.id);
    return { key: scopedThreadKey(ref), ref, title: thread.title };
  };
  const sessionLanes = listSessionLaneThreads(shells, coordinator).map(toLane);
  const lanes =
    source === "session"
      ? sessionLanes
      : listNeedsYouLaneShells(shells, coordinator, needsYouQueue).map(toLane);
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
  const keyboardHeight = useKeyboardState((keyboard) => keyboard.height);
  // The keyboard lifts the composers itself; the tab bar's room returns when it hides.
  const bottomInset =
    keyboardHeight > 0 ? 0 : Math.max(insets.bottom, workspace?.bottomClearance ?? 0);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences, { reportFailure: false });
  const source: SessionLaneSource = AsyncResult.isSuccess(preferences)
    ? (preferences.value.sessionLaneSource ?? "session")
    : "session";
  const coordinatorShell = useQuietThreadShell(coordinator);
  const readiness = useEnvironmentShellReadiness(coordinator.environmentId);
  const shellsLive = readiness.status === "live";
  const { sessionLanes, lanes } = useSessionLanes(coordinator, source);
  const [width, setWidth] = useState<number | null>(null);
  const sideBySide = width !== null && width >= SIDE_BY_SIDE_MIN_WIDTH;

  const settle = useAtomCommand(threadEnvironment.settle, { reportFailure: false });
  const unsettle = useAtomCommand(threadEnvironment.unsettle, { reportFailure: false });
  const unarchive = useAtomCommand(threadEnvironment.unarchive, { reportFailure: false });
  const closeLane = async (ref: ScopedThreadRef) => {
    const result = await settle({
      environmentId: ref.environmentId,
      input: { threadId: ref.threadId },
    });
    if (result._tag === "Failure") {
      Dialog.alert(gt("Could not close the lane"), gt("The thread could not be settled."));
    }
  };

  const [notice, setNotice] = useState<ClosedNotice | null>(null);
  const nextNoticeId = useRef(0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the Closed notice offers Undo for five seconds, then goes
  useEffect(() => {
    if (notice === null) return;
    const timer = setTimeout(
      () => setNotice((current) => (current?.id === notice.id ? null : current)),
      CLOSED_NOTICE_MS,
    );
    return () => clearTimeout(timer);
  }, [notice]);
  const undoClose = async (closed: ClosedNotice) => {
    setNotice(null);
    const input = { environmentId: closed.lane.ref.environmentId };
    const result =
      closed.undo === "unsettle"
        ? await unsettle({
            ...input,
            input: { threadId: closed.lane.ref.threadId, reason: "user" },
          })
        : await unarchive({ ...input, input: { threadId: closed.lane.ref.threadId } });
    if (result._tag === "Failure") {
      Dialog.alert(gt("Could not reopen the lane"), gt("The thread could not be reopened."));
    }
  };

  // Every way a lane closes shows the notice: Done, the lane agent settling itself, or the
  // coordinator's refresh. Only this session's lanes; the needs-you list changes too often.
  const previousLanes = useRef<ReadonlyArray<Lane> | null>(null);
  const announceLanesThatLeft = useEffectEvent((next: ReadonlyArray<Lane> | null) => {
    const previous = previousLanes.current;
    previousLanes.current = next;
    if (previous === null || next === null) return;
    const left = lanesThatLeft(previous, next).at(-1);
    if (left === undefined) return;
    nextNoticeId.current += 1;
    setNotice({
      id: nextNoticeId.current,
      lane: left,
      undo: closedLaneUndo(appAtomRegistry.get(environmentThreadShells.threadShellAtom(left.ref))),
    });
  });
  const trackedLanes = source === "session" && shellsLive ? sessionLanes : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- notices a lane that left this session, whatever closed it
  useEffect(() => announceLanesThatLeft(trackedLanes), [trackedLanes]);

  const setSource = (next: SessionLaneSource) => {
    if (next !== source) void savePreferences({ sessionLaneSource: next });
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
          {sideBySide
            ? gt('Ask the coordinator to open items, for example "do 3, 5".')
            : gt(
                'Pull down the plate and ask the coordinator to open items, for example "do 3, 5".',
              )}
        </Text>
      ) : null}
    </View>
  );
  const coordinatorPane = <SessionCoordinatorPane threadRef={coordinator} settled={shellsLive} />;

  return (
    <KeyboardAvoidingView
      behavior="padding"
      className="flex-1 bg-screen"
      onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
    >
      <View
        className="min-h-0 flex-1"
        style={{ paddingTop: insets.top, paddingBottom: bottomInset }}
      >
        {width === null ? null : sideBySide ? (
          <WideSession
            title={coordinatorShell?.title ?? null}
            lanes={lanes}
            sourceToggle={sourceToggle}
            coordinatorPane={coordinatorPane}
            emptyLanes={emptyLanes}
            onDone={(ref) => void closeLane(ref)}
            onExit={exit}
          />
        ) : (
          <PhoneSession
            key={source}
            width={width}
            lanes={lanes}
            sourceToggle={sourceToggle}
            coordinatorPane={coordinatorPane}
            emptyLanes={emptyLanes}
            onDone={(ref) => void closeLane(ref)}
            onExit={exit}
          />
        )}
      </View>
      {notice === null ? null : (
        <View
          className="absolute z-[100] left-4 right-4"
          style={{ bottom: bottomInset + 12 }}
          pointerEvents="box-none"
        >
          <Toast
            key={notice.id}
            message={gt("Closed {title}", { title: notice.lane.title })}
            {...(notice.undo === null
              ? {}
              : {
                  action: {
                    label: gt("Undo"),
                    onPress: () => {
                      void undoClose(notice);
                    },
                  },
                })}
            dismissMode="swipe"
            onDismiss={() => setNotice((current) => (current?.id === notice.id ? null : current))}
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
    { value: "session", label: gt("This session") },
    { value: "needs-you", label: gt("Everything that needs me") },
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
  readonly lanes: ReadonlyArray<Lane>;
  readonly sourceToggle: ReactNode;
  readonly coordinatorPane: ReactNode;
  readonly emptyLanes: ReactNode;
  readonly onDone: (ref: ScopedThreadRef) => void;
  readonly onExit: () => void;
}) {
  const gt = useGT();
  const [areaWidth, setAreaWidth] = useState<number | null>(null);
  const [promotedKey, setPromotedKey] = useState<string | null>(null);
  const slots = laneSlotCount(props.lanes.length, areaWidth, "tablet");
  const { visible, waiting } = splitLanes(props.lanes, slots, promotedKey);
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
        {waiting.length > 0 ? (
          <Text textRole="footnote" className="text-foreground-muted">
            {gt("{count} waiting", { count: waiting.length })}
          </Text>
        ) : null}
        {props.sourceToggle}
        <IconButton
          icon="xmark"
          accessibilityLabel={gt("Exit session mode")}
          onPress={props.onExit}
        />
      </View>
      <View className="min-h-0 flex-1 flex-row">
        <View className="border-e border-border" style={{ width: PLATE_COLUMN_WIDTH }}>
          {props.coordinatorPane}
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
                  onDone={() => props.onDone(lane.ref)}
                  className="border-e border-border"
                />
              ))}
          {waiting.length > 0 ? (
            <ScrollView
              accessibilityLabel={gt("Waiting lanes")}
              className="w-11 shrink-0 grow-0 border-s border-border"
              contentContainerClassName="gap-1 py-1"
            >
              {waiting.map((lane) => (
                <Pressable
                  key={lane.key}
                  accessibilityRole="button"
                  accessibilityLabel={lane.title}
                  onPress={() => setPromotedKey(lane.key)}
                  className="h-32 w-11 items-center justify-center"
                >
                  <Text
                    numberOfLines={1}
                    textRole="caption"
                    className="w-28 text-center text-foreground-muted"
                    style={{ transform: [{ rotate: "90deg" }] }}
                  >
                    {lane.title}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
        </View>
      </View>
    </>
  );
}

/** A phone: one lane per screen, paged sideways, and the plate as a sheet from the top. */
function PhoneSession(props: {
  readonly width: number;
  readonly lanes: ReadonlyArray<Lane>;
  readonly sourceToggle: ReactNode;
  readonly coordinatorPane: ReactNode;
  readonly emptyLanes: ReactNode;
  readonly onDone: (ref: ScopedThreadRef) => void;
  readonly onExit: () => void;
}) {
  const gt = useGT();
  const [plateOpen, setPlateOpen] = useState(false);
  const [sheetHeight, setSheetHeight] = useState(0);
  const sheetTop = useSharedValue(-10_000);
  const keys = props.lanes.map((lane) => lane.key);
  const [position, setPosition] = useState<LanePagerPosition>({ key: null, index: 0 });
  const index = resolvePagerIndex(keys, position);
  // The pager follows its lane as others open and close; a closed lane's neighbor slides in.
  const shownKey = keys[index] ?? null;
  if (shownKey !== position.key && shownKey !== null) setPosition({ key: shownKey, index });
  const pagerRef = useRef<ScrollViewInstance>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls the native pager to the lane it should show after lanes change
  useEffect(() => {
    pagerRef.current?.scrollTo({ x: index * props.width, animated: true });
  }, [index, props.width]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- moves the plate sheet to open or closed on the UI thread
  useEffect(() => {
    if (sheetHeight === 0) return;
    sheetTop.set(withTiming(plateOpen ? 0 : -sheetHeight, SHEET_TIMING));
  }, [plateOpen, sheetHeight, sheetTop]);
  const finishPull = (deltaY: number, direction: "down" | "up", canceled: boolean) => {
    const commits = !canceled && pullCommits(deltaY, direction);
    const open = direction === "down" ? commits : !commits;
    if (open === plateOpen) sheetTop.set(withTiming(open ? 0 : -sheetHeight, SHEET_TIMING));
    else setPlateOpen(open);
  };
  const pullDown = usePanGesture({
    activeOffsetY: [-10, 10],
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

  return (
    <View
      className="min-h-0 flex-1"
      onLayout={(event) => setSheetHeight(Math.round(event.nativeEvent.layout.height * 0.88))}
    >
      {/* Pulling the top bar down brings the plate down. */}
      <GestureDetector gesture={pullDown}>
        <View className="min-h-14 flex-row items-center gap-1 border-b border-border ps-4 pe-1">
          <View className="min-w-0 flex-1">
            <Text textRole="headline" className="font-t3-bold">
              {gt("Session")}
            </Text>
            {props.lanes.length > 0 ? (
              <Text textRole="caption" className="text-foreground-muted">
                {gt("Lane {current} of {count}", {
                  current: index + 1,
                  count: props.lanes.length,
                })}
              </Text>
            ) : null}
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: plateOpen }}
            onPress={() => setPlateOpen(true)}
            className="min-h-11 flex-row items-center gap-1 rounded-full border border-border px-3.5"
          >
            <Text textRole="footnote" className="font-t3-bold">
              {gt("Plate")}
            </Text>
            <SymbolView name="chevron.down" size={14} tintColorClassName="accent-icon-subtle" />
          </Pressable>
          <IconButton
            icon="xmark"
            accessibilityLabel={gt("Exit session mode")}
            onPress={props.onExit}
          />
        </View>
      </GestureDetector>
      {props.lanes.length === 0 ? (
        props.emptyLanes
      ) : (
        <ScrollView
          ref={pagerRef}
          horizontal
          pagingEnabled
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          className="min-h-0 flex-1"
          onMomentumScrollEnd={(event) => {
            const next = pageIndexFromScroll(
              event.nativeEvent.contentOffset.x,
              props.width,
              keys.length,
            );
            setPosition({ key: keys[next] ?? null, index: next });
          }}
        >
          {props.lanes.map((lane, laneIndex) => (
            <View key={lane.key} style={{ width: props.width }}>
              {isPageMounted(laneIndex, index) ? (
                <SessionLanePane
                  threadRef={lane.ref}
                  compact
                  onDone={() => props.onDone(lane.ref)}
                />
              ) : null}
            </View>
          ))}
        </ScrollView>
      )}
      {plateOpen ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Close the plate")}
          onPress={() => setPlateOpen(false)}
          className="absolute inset-0 bg-black/30"
        />
      ) : null}
      <Animated.View
        pointerEvents={plateOpen ? "auto" : "none"}
        className="absolute left-0 right-0 top-0 overflow-hidden rounded-b-3xl border-b border-border bg-screen"
        style={[{ height: sheetHeight }, sheetStyle]}
        accessibilityViewIsModal={plateOpen}
      >
        <View className="flex-row items-center gap-2 border-b border-border px-3 py-1.5">
          <ScrollView horizontal showsHorizontalScrollIndicator={false}>
            {props.sourceToggle}
          </ScrollView>
        </View>
        <View className="min-h-0 flex-1">{props.coordinatorPane}</View>
        {/* Pushing the grabber up puts the plate away. */}
        <GestureDetector gesture={pullUp}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Close the plate")}
            onPress={() => setPlateOpen(false)}
            className="min-h-11 items-center justify-center"
          >
            <View className="h-1.5 w-10 rounded-full bg-subtle-strong" />
          </Pressable>
        </GestureDetector>
      </Animated.View>
    </View>
  );
}
