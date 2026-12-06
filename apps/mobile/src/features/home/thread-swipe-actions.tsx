import { msg, useMessages } from "gt-react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { Menu } from "../../components/ui/Menu";
import type { MenuAction } from "@react-native-menu/menu";
import * as Haptics from "../../lib/appHaptics";
import {
  createContext,
  use,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
  type RefObject,
} from "react";
import type {
  ColorValue,
  LayoutChangeEvent,
  NativeScrollEvent,
  NativeSyntheticEvent,
  StyleProp,
  ViewStyle,
} from "react-native";
import { Platform, Pressable, View, useWindowDimensions } from "react-native";
import ReanimatedSwipeable, {
  type SwipeableMethods,
} from "react-native-gesture-handler/ReanimatedSwipeable";
import Animated, {
  cancelAnimation,
  Easing,
  Extrapolation,
  ReduceMotion,
  interpolate,
  runOnJS,
  runOnUI,
  type SharedValue,
  useAnimatedReaction,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { AppText as Text } from "../../components/ui/AppText";
import type { MessageResolver } from "../../i18n/messages";
import { setListScrolling } from "../../lib/list-scroll-activity";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";
import { SwipeRowActivationContext, type SwipeRowActivation } from "./swipe-row-activation";
import { registerThreadDismissal } from "./thread-dismissal";

const ACTION_ITEM_WIDTH = 58;
const ACTION_CIRCLE_SIZE = 36;
const ACTION_ICON_SIZE = 15;
const COMPACT_ACTION_CIRCLE_SIZE = 28;
const COMPACT_ACTION_ICON_SIZE = 13;
// At the default app text size, "Unarchive", the longest label, fills its slot at about 1.12x.
const ACTION_LABEL_MAX_FONT_SCALE = 1.1;
const ACTION_LABEL_MIN_HEIGHT = 14;
const ACTION_LABEL_OFFSET = 2;

const THREAD_SWIPE_SPRING = {
  damping: 26,
  mass: 0.7,
  overshootClamping: true,
  stiffness: 330,
};

interface ThreadSwipeAction {
  readonly accessibilityLabel: string;
  readonly icon: ComponentProps<typeof SymbolView>["name"];
  readonly label: string;
  readonly destructive?: boolean;
  readonly menu?: {
    readonly actions: MenuAction[];
    readonly onPressAction: NonNullable<ComponentProps<typeof Menu>["onPressAction"]>;
    readonly title?: string;
  };
  readonly onPress: () => void;
}

interface ThreadSwipeSecondaryAction extends ThreadSwipeAction {
  readonly tone: "primary" | "secondary" | "danger";
}

function swipeActionsWidth(actionCount: number) {
  return ACTION_ITEM_WIDTH * actionCount;
}

/** Where an action starts to show as the row slides: the rightmost one first. */
function swipeActionEntryRange(fromRight: number): [number, number] {
  return fromRight === 0
    ? [8, ACTION_ITEM_WIDTH * 0.72]
    : [ACTION_ITEM_WIDTH * (fromRight - 0.45), ACTION_ITEM_WIDTH * (fromRight + 1) * 0.85];
}

function fullActionStackHeight(labelLineHeight: number, fontScale: number) {
  const labelHeight = labelLineHeight * Math.min(fontScale, ACTION_LABEL_MAX_FONT_SCALE);
  // The offset shifts the label after centering, so it needs room on both sides.
  return (
    ACTION_CIRCLE_SIZE + ACTION_LABEL_OFFSET * 2 + Math.max(ACTION_LABEL_MIN_HEIGHT, labelHeight)
  );
}

function resolveSecondaryAction(input: {
  readonly close: () => void;
  readonly onDelete: () => void;
  readonly secondaryAction: ThreadSwipeAction | null | undefined;
  readonly threadTitle: string;
  readonly resolve: MessageResolver;
}): ThreadSwipeSecondaryAction | null {
  if (input.secondaryAction === null) return null;
  if (input.secondaryAction === undefined) {
    return {
      accessibilityLabel: input.resolve(msg`Delete ${{ title: input.threadTitle }}`),
      tone: "danger",
      icon: "trash",
      label: input.resolve(msg({ context: "verb, swipe action that deletes a thread" })`Delete`),
      onPress: () => {
        input.close();
        input.onDelete();
      },
    };
  }
  const action = input.secondaryAction;
  return {
    ...action,
    tone: "secondary",
    menu:
      action.menu === undefined
        ? undefined
        : {
            ...action.menu,
            onPressAction: (event) => {
              input.close();
              action.menu?.onPressAction(event);
            },
          },
    onPress: () => {
      input.close();
      action.onPress();
    },
  };
}

/** Keep the scroll gate in context so scroll start cannot re-render every row and its subscriptions. */
/** A SharedValue flips the row pans natively (RNGH v3 binds it to the gesture config) without re-rendering rows. */
type SwipeableScrollGate = SharedValue<boolean> | boolean;

const SwipeableScrollGateContext = createContext<SwipeableScrollGate>(true);
// Swipeable rebuilds its native pan gesture whenever its config changes identity, so the props
// that feed it stay stable across row re-renders such as selection.
const FAIL_OFFSET_Y: [number, number] = [-10, 10];

export function SwipeableScrollGateProvider(props: {
  readonly enabled: SwipeableScrollGate;
  readonly activation?: SwipeRowActivation;
  readonly children: ReactNode;
}) {
  return (
    <SwipeableScrollGateContext.Provider value={props.enabled}>
      <SwipeRowActivationContext value={props.activation ?? null}>
        {props.children}
      </SwipeRowActivationContext>
    </SwipeableScrollGateContext.Provider>
  );
}

/** Trackpads can start pans mid-momentum, bypassing failOffsetY; disable swipes during vertical scrolls. */
export function useSwipeableScrollGate(options?: {
  readonly onScroll?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
  readonly onScrollBeginDrag?: (event: NativeSyntheticEvent<NativeScrollEvent>) => void;
}) {
  const swipeEnabled = useSharedValue(true);
  const gateActiveRef = useRef(false);
  const draggingRef = useRef(false);
  const momentumRef = useRef(false);
  const dragStartYRef = useRef(0);
  const scrollOwnerRef = useRef({});
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const externalOnScroll = options?.onScroll;
  const externalOnScrollBeginDrag = options?.onScrollBeginDrag;

  const update = useCallback(
    (next: boolean) => {
      if (gateActiveRef.current !== next) {
        gateActiveRef.current = next;
        swipeEnabled.set(!next);
      }
    },
    [swipeEnabled],
  );
  const clearSettle = useCallback(() => {
    if (settleTimerRef.current !== null) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  }, []);
  const settleScroll = useCallback(() => {
    clearSettle();
    momentumRef.current = false;
    update(false);
    setListScrolling(false, scrollOwnerRef.current);
  }, [clearSettle, update]);
  const scheduleSettle = useCallback(
    (delayMs: number) => {
      clearSettle();
      settleTimerRef.current = setTimeout(settleScroll, delayMs);
    },
    [clearSettle, settleScroll],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the scroll settle timer and active scroll gate on unmount
  useEffect(
    () => () => {
      clearSettle();
      setListScrolling(false, scrollOwnerRef.current);
    },
    [clearSettle],
  );

  const onScrollBeginDrag = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      draggingRef.current = true;
      momentumRef.current = false;
      dragStartYRef.current = event.nativeEvent.contentOffset.y;
      clearSettle();
      setListScrolling(true, scrollOwnerRef.current);
      externalOnScrollBeginDrag?.(event);
    },
    [clearSettle, externalOnScrollBeginDrag],
  );
  const onScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (
        draggingRef.current &&
        !gateActiveRef.current &&
        Math.abs(event.nativeEvent.contentOffset.y - dragStartYRef.current) > 4
      ) {
        update(true);
      }
      if (momentumRef.current) {
        // Guard against platforms dropping onMomentumScrollEnd after overscroll or list updates.
        scheduleSettle(400);
      }
      externalOnScroll?.(event);
    },
    [externalOnScroll, scheduleSettle, update],
  );
  const onScrollEndDrag = useCallback(() => {
    draggingRef.current = false;
    scheduleSettle(160);
  }, [scheduleSettle]);
  const onMomentumScrollBegin = useCallback(() => {
    momentumRef.current = true;
    setListScrolling(true, scrollOwnerRef.current);
    scheduleSettle(400);
  }, [scheduleSettle]);
  const onMomentumScrollEnd = useCallback(() => {
    settleScroll();
  }, [settleScroll]);

  return {
    swipeEnabled,
    scrollGateHandlers: {
      onScroll,
      onScrollBeginDrag,
      onScrollEndDrag,
      onMomentumScrollBegin,
      onMomentumScrollEnd,
    },
  };
}

interface ThreadSwipeableProps {
  readonly backgroundColor: ColorValue;
  readonly children: (close: () => void) => ReactNode;
  readonly compactActions?: boolean;
  readonly containerStyle?: StyleProp<ViewStyle>;
  readonly enabled?: boolean;
  readonly enableTrackpadSwipe?: boolean;
  /** Omitted uses Delete only with the built-in Delete secondary action; otherwise it uses primary. */
  readonly fullSwipeAction?: "delete" | "primary";
  readonly fullSwipeWidth: number;
  /** The list animates item layout; collapse in one step so its transition moves siblings once. */
  readonly listAnimatesLayout?: boolean;
  readonly leadingAction?: ThreadSwipeAction;
  readonly onDelete: () => void;
  readonly onSwipeableClose?: (methods: SwipeableMethods) => void;
  readonly onSwipeableWillOpen?: (methods: SwipeableMethods) => void;
  readonly primaryAction?: ThreadSwipeAction | null;
  readonly threadKey: string;
  /** Omitted defaults to Delete; null removes it so gated Snooze cannot fall back to Delete. */
  readonly secondaryAction?: ThreadSwipeAction | null;
  /** A further action past the secondary one, at the row's edge, such as Move to folder. */
  readonly extraAction?: ThreadSwipeAction | null;
  readonly resetKey?: string;
  readonly dormant?: boolean;
  readonly simultaneousWith?: ComponentProps<typeof ReanimatedSwipeable>["simultaneousWith"];
  readonly threadTitle: string;
}

const COLLAPSED_ROW_STYLE = { height: 0, overflow: "hidden" } as const;

export function ThreadSwipeable(props: ThreadSwipeableProps) {
  const m = useMessages();
  const swipeableRef = useRef<SwipeableMethods | null>(null);
  const { leadingAction, primaryAction } = props;
  const hasRightActions = primaryAction != null;
  const hasSecondaryAction = hasRightActions && props.secondaryAction !== null;
  const hasExtraAction = hasRightActions && props.extraAction != null;
  const actionsWidth = hasRightActions
    ? swipeActionsWidth(1 + (hasSecondaryAction ? 1 : 0) + (hasExtraAction ? 1 : 0))
    : 0;
  const fullSwipeThreshold = Math.max(actionsWidth + 44, props.fullSwipeWidth * 0.58);
  const fullSwipeAction =
    props.fullSwipeAction ?? (props.secondaryAction === undefined ? "delete" : "primary");
  const rightFullSwipeEnabled =
    hasRightActions &&
    (fullSwipeAction === "delete"
      ? props.secondaryAction === undefined
      : primaryAction.menu === undefined);
  const close = useCallback(() => swipeableRef.current?.close(), []);
  const gateEnabled = use(SwipeableScrollGateContext);
  const mountedRef = useRef(true);
  const dismissalRef = useRef<{ finished: Promise<void>; restore: () => void } | null>(null);
  const pendingDismissRef = useRef<{ id: number; resolve: () => void } | null>(null);
  const dismissalIdRef = useRef(0);
  const activeTranslationRef = useRef<SharedValue<number> | null>(null);
  const content = useMemo(
    () => ({ resetKey: props.resetKey, threadKey: props.threadKey }),
    [props.resetKey, props.threadKey],
  );
  const contentRef = useRef(content);
  const [actionsFor, setActionsFor] = useState<typeof content | null>(null);
  const [isDismissing, setIsDismissing] = useState(false);
  const [collapsedInList, setCollapsedInList] = useState(false);
  const dismissing = useSharedValue(false);
  const rowHeight = useSharedValue(0);
  const rowWidth = useSharedValue(props.fullSwipeWidth);
  const collapse = useSharedValue(0);
  const fallbackTranslation = useSharedValue(0);
  const actionOpacity = useSharedValue(1);
  const velocityX = useSharedValue(0);
  const lastSampleX = useSharedValue(0);
  const lastSampleTime = useSharedValue(0);
  const [{ width: measuredRowWidth, height: measuredRowHeight }, setMeasuredRowSize] = useState({
    width: 0,
    height: 0,
  });
  const leadingFullSwipeThreshold = Math.min(
    180,
    (measuredRowWidth || props.fullSwipeWidth) * 0.45,
  );
  const onDelete = props.onDelete;
  const onSwipeableClose = props.onSwipeableClose;
  const listAnimatesLayout = props.listAnimatesLayout === true;

  const restoreRow = useCallback(() => {
    if (!mountedRef.current) return;
    dismissalRef.current = null;
    setActionsFor(null);
    // RN-to-UI jobs run in order, so this also resets a queued dismissal.
    runOnUI((methods: SwipeableMethods | null) => {
      "worklet";
      methods?.reset();
      // RNGH reset() leaves tap-to-close enabled; close() clears it.
      methods?.close();
      fallbackTranslation.set(0);
      collapse.set(0);
      actionOpacity.set(1);
      dismissing.set(false);
      velocityX.set(0);
      lastSampleX.set(0);
      lastSampleTime.set(0);
    })(swipeableRef.current);
    setIsDismissing(false);
    setCollapsedInList(false);
  }, [
    actionOpacity,
    collapse,
    dismissing,
    fallbackTranslation,
    lastSampleTime,
    lastSampleX,
    velocityX,
  ]);

  const finishDismiss = useCallback((id?: number) => {
    const pending = pendingDismissRef.current;
    if (!pending || (id !== undefined && pending.id !== id)) return;
    pendingDismissRef.current = null;
    pending.resolve();
  }, []);
  const collapseInList = useCallback(
    (id: number) => {
      if (!mountedRef.current || pendingDismissRef.current?.id !== id) return;
      setCollapsedInList(true);
      finishDismiss(id);
    },
    [finishDismiss],
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancels the row's Reanimated animations and settles a pending dismissal on unmount
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelAnimation(collapse);
      cancelAnimation(actionOpacity);
      cancelAnimation(fallbackTranslation);
      if (activeTranslationRef.current) cancelAnimation(activeTranslationRef.current);
      finishDismiss();
    };
  }, [actionOpacity, collapse, fallbackTranslation, finishDismiss]);

  // Reset recycled rows in place so their child views stay mounted.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- resets the swipeable and its shared values when the list recycles this row for new content
  useLayoutEffect(() => {
    if (contentRef.current === content) return;
    contentRef.current = content;
    finishDismiss();
    restoreRow();
  }, [content, finishDismiss, restoreRow]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- closes the open swipeable and resets its shared values when the row goes dormant
  useLayoutEffect(() => {
    if (props.dormant && actionsFor !== null && dismissalRef.current === null) {
      restoreRow();
    }
  }, [actionsFor, props.dormant, restoreRow]);

  const dismiss = useCallback(
    (translation: SharedValue<number>, id: number) => {
      "worklet";
      if (dismissing.value) return;
      dismissing.set(true);
      const timing = {
        duration: 220,
        easing: Easing.out(Easing.cubic),
        reduceMotion: ReduceMotion.System,
      };
      actionOpacity.set(withTiming(0, timing));
      const exit =
        translation.value > 0
          ? Math.max(translation.value, rowWidth.value)
          : Math.min(translation.value, -rowWidth.value);
      translation.set(
        withTiming(exit, timing, (finished) => {
          if (!finished) return;
          // LegendList re-measures rows only on React commits, so a UI-thread height animation
          // reaches it in late jumps. Collapse through React and let its transition move rows.
          if (listAnimatesLayout) {
            runOnJS(collapseInList)(id);
            return;
          }
          collapse.set(
            withTiming(1, { ...timing, duration: 180 }, (collapsed) => {
              if (collapsed) runOnJS(finishDismiss)(id);
            }),
          );
        }),
      );
    },
    [
      actionOpacity,
      collapse,
      collapseInList,
      dismissing,
      finishDismiss,
      listAnimatesLayout,
      rowWidth,
    ],
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- registers this row's animated dismissal in the module-level thread dismissal registry
  useLayoutEffect(
    () =>
      props.dormant
        ? undefined
        : registerThreadDismissal(props.threadKey, () => {
            if (dismissalRef.current) return dismissalRef.current;
            const id = ++dismissalIdRef.current;
            const finished = new Promise<void>((resolve) => {
              pendingDismissRef.current = { id, resolve };
            });
            setIsDismissing(true);
            if (swipeableRef.current) onSwipeableClose?.(swipeableRef.current);
            runOnUI(dismiss)(activeTranslationRef.current ?? fallbackTranslation, id);
            const dismissal = {
              finished,
              restore: () => {
                if (dismissalRef.current === dismissal) restoreRow();
              },
            };
            dismissalRef.current = dismissal;
            return dismissal;
          }),
    [dismiss, fallbackTranslation, onSwipeableClose, props.dormant, props.threadKey, restoreRow],
  );
  const dismissStyle = useAnimatedStyle(() => ({
    // Native prop updates omit undefined, leaving a collapsed height in place.
    height: dismissing.value ? rowHeight.value * (1 - collapse.value) : "auto",
    pointerEvents: dismissing.value ? "none" : "auto",
    overflow: "hidden",
    transform: [{ translateX: fallbackTranslation.value }],
  }));
  const commitPrimaryAction = useCallback(() => {
    if (!mountedRef.current || contentRef.current !== content || !primaryAction) return;
    primaryAction.onPress();
    if (!pendingDismissRef.current) swipeableRef.current?.close();
  }, [content, primaryAction]);
  const commitLeadingAction = useCallback(() => {
    if (!mountedRef.current || contentRef.current !== content || !leadingAction) return;
    leadingAction.onPress();
    if (!pendingDismissRef.current) swipeableRef.current?.close();
  }, [content, leadingAction]);
  const hasLeadingAction = leadingAction !== undefined;
  // RNGH lifecycle events call the latest handler, so commit from this release.
  const commitFullSwipe = useCallback(() => {
    if (!mountedRef.current || contentRef.current !== content) return;
    if (fullSwipeAction === "primary") commitPrimaryAction();
    else {
      swipeableRef.current?.close();
      onDelete();
    }
  }, [commitPrimaryAction, content, fullSwipeAction, onDelete]);
  const handleRelease = useCallback(
    (translation: SharedValue<number>, canceled: boolean) => {
      "worklet";
      if (dismissing.value) return true;
      if (canceled) return false;
      if (
        hasLeadingAction &&
        (translation.value >= leadingFullSwipeThreshold ||
          (velocityX.value > 700 && translation.value > ACTION_ITEM_WIDTH * 1.4))
      ) {
        runOnJS(commitLeadingAction)();
        return true;
      }
      if (rightFullSwipeEnabled && -translation.value >= fullSwipeThreshold) {
        runOnJS(commitFullSwipe)();
        return true;
      }
      return false;
    },
    [
      commitFullSwipe,
      commitLeadingAction,
      dismissing,
      fullSwipeThreshold,
      hasLeadingAction,
      leadingFullSwipeThreshold,
      rightFullSwipeEnabled,
      velocityX,
    ],
  );
  const handleFullSwipeArmedChange = useCallback(
    (armed: boolean) => {
      if (!mountedRef.current || contentRef.current !== content) return;
      void Haptics.impactAsync(
        armed ? Haptics.ImpactFeedbackStyle.Medium : Haptics.ImpactFeedbackStyle.Soft,
      );
    },
    [content],
  );
  const { dormant, onSwipeableWillOpen, backgroundColor, containerStyle } = props;
  const handleWillOpen = useCallback(() => {
    if (!dormant && !dismissalRef.current && swipeableRef.current) {
      setActionsFor(content);
      onSwipeableWillOpen?.(swipeableRef.current);
    }
  }, [content, dormant, onSwipeableWillOpen]);
  const handleSwipeableClose = useCallback(() => {
    if (!dismissalRef.current) setActionsFor(null);
    if (swipeableRef.current) onSwipeableClose?.(swipeableRef.current);
  }, [onSwipeableClose]);
  const { fontScale } = useWindowDimensions();
  const fullActionsHeight = fullActionStackHeight(useScaledTextRole("micro").lineHeight, fontScale);
  // A shared value write from JS schedules UI work even when the dimension is unchanged.
  const lastLayout = useRef({ height: 0, width: props.fullSwipeWidth });
  const onRowLayout = useCallback(
    ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
      if (layout.height !== lastLayout.current.height) rowHeight.set(layout.height);
      if (layout.width !== lastLayout.current.width) rowWidth.set(layout.width);
      lastLayout.current = layout;
      setMeasuredRowSize((size) =>
        size.width === layout.width && size.height === layout.height
          ? size
          : { width: layout.width, height: layout.height },
      );
    },
    [rowHeight, rowWidth],
  );
  const compactActions =
    props.compactActions === true ||
    (measuredRowHeight > 0 && measuredRowHeight < fullActionsHeight);
  const { secondaryAction, extraAction, threadTitle } = props;
  const actionSlotStyle = useMemo(
    () => ({ width: actionsWidth, height: "100%" as const }),
    [actionsWidth],
  );
  const renderRightActions = (
    _progress: SharedValue<number>,
    translation: SharedValue<number>,
    methods: SwipeableMethods,
  ) => {
    if (dormant || !primaryAction) return null;
    // RNGH measures the slot when the pan activates, before JS receives the start-drag event.
    return (
      <View style={actionSlotStyle}>
        {actionsFor === content && (
          <SwipeActionSlot
            actionOpacity={actionOpacity}
            activeTranslationRef={activeTranslationRef}
            translation={translation}
          >
            <ThreadSwipeActions
              backgroundColor={backgroundColor}
              compact={compactActions}
              dismissing={dismissing}
              rowHeight={measuredRowHeight}
              fullSwipeAction={fullSwipeAction}
              fullSwipeEnabled={rightFullSwipeEnabled}
              fullSwipeThreshold={fullSwipeThreshold}
              onFullSwipeArmedChange={handleFullSwipeArmedChange}
              primaryAction={{
                ...primaryAction,
                menu:
                  primaryAction.menu === undefined
                    ? undefined
                    : {
                        ...primaryAction.menu,
                        onPressAction: (event) => {
                          methods.close();
                          primaryAction.menu?.onPressAction(event);
                        },
                      },
                onPress: commitPrimaryAction,
              }}
              secondaryAction={resolveSecondaryAction({
                close: () => methods.close(),
                onDelete,
                secondaryAction,
                threadTitle,
                resolve: m,
              })}
              extraAction={
                extraAction == null
                  ? null
                  : resolveSecondaryAction({
                      close: () => methods.close(),
                      onDelete,
                      secondaryAction: extraAction,
                      threadTitle,
                      resolve: m,
                    })
              }
              translation={translation}
            />
          </SwipeActionSlot>
        )}
      </View>
    );
  };
  // The leading action has no fixed slot width, so it stays mounted for RNGH to measure.
  const renderLeftActions = (_progress: SharedValue<number>, translation: SharedValue<number>) =>
    leadingAction === undefined || dormant ? null : (
      <SwipeActionSlot
        actionOpacity={actionOpacity}
        activeTranslationRef={activeTranslationRef}
        translation={translation}
      >
        <ThreadSwipeActions
          backgroundColor={backgroundColor}
          compact={compactActions}
          direction={1}
          dismissing={dismissing}
          rowHeight={measuredRowHeight}
          fullSwipeAction="primary"
          fullSwipeEnabled={leadingAction.menu === undefined}
          fullSwipeThreshold={leadingFullSwipeThreshold}
          onFullSwipeArmedChange={handleFullSwipeArmedChange}
          primaryAction={{ ...leadingAction, onPress: commitLeadingAction }}
          secondaryAction={null}
          translation={translation}
          velocityTracking={{ velocityX, lastSampleX, lastSampleTime }}
        />
      </SwipeActionSlot>
    );
  const childrenContainerStyle = useMemo(() => ({ backgroundColor }), [backgroundColor]);
  const swipeableContainerStyle = useMemo(
    () => [{ backgroundColor }, containerStyle],
    [backgroundColor, containerStyle],
  );

  return (
    <View style={collapsedInList ? COLLAPSED_ROW_STYLE : undefined}>
      <Animated.View style={dismissStyle}>
        <View onLayout={onRowLayout}>
          <ReanimatedSwipeable
            ref={swipeableRef}
            animationOptions={THREAD_SWIPE_SPRING}
            childrenContainerStyle={childrenContainerStyle}
            containerStyle={swipeableContainerStyle}
            dragOffsetFromLeft={hasLeadingAction ? 8 : undefined}
            dragOffsetFromRight={hasRightActions ? -8 : undefined}
            // ReanimatedSwipeable forwards `enabled` to its v3 pan config, which accepts a SharedValue.
            enabled={
              (!props.dormant && !isDismissing && props.enabled !== false
                ? gateEnabled
                : false) as boolean
            }
            enableTrackpadTwoFingerGesture={props.enableTrackpadSwipe ?? true}
            // Reject vertical pans via patched RNGH failOffsetY; simultaneous trackpad scrolls otherwise open rows on horizontal drift.
            failOffsetY={FAIL_OFFSET_Y}
            friction={1}
            leftThreshold={hasLeadingAction ? ACTION_ITEM_WIDTH * 0.42 : undefined}
            onSwipeableClose={handleSwipeableClose}
            onSwipeableRelease={handleRelease}
            onSwipeableOpenStartDrag={handleWillOpen}
            onSwipeableWillOpen={handleWillOpen}
            overshootFriction={1}
            overshootLeft={hasLeadingAction}
            overshootRight={hasRightActions}
            renderLeftActions={hasLeadingAction ? renderLeftActions : undefined}
            renderRightActions={hasRightActions ? renderRightActions : undefined}
            rightThreshold={hasRightActions ? actionsWidth * 0.42 : undefined}
            // Only iPad trackpad pans need rows to swipe while the list scrolls; on Android touch it
            // lets a diagonal swipe scroll the list, which the scroll gate turns into a closed row.
            simultaneousWith={Platform.OS === "ios" ? props.simultaneousWith : undefined}
          >
            {
              /* oxlint-disable react/refs -- The render callback receives a close/open handler; only invoking that handler accesses the ref. */
              props.children(close)
              /* oxlint-enable react/refs */
            }
          </ReanimatedSwipeable>
        </View>
      </Animated.View>
    </View>
  );
}

function SwipeActionSlot({
  actionOpacity,
  activeTranslationRef,
  children,
  translation,
}: {
  readonly actionOpacity: SharedValue<number>;
  readonly activeTranslationRef: RefObject<SharedValue<number> | null>;
  readonly children: ReactNode;
  readonly translation: SharedValue<number>;
}) {
  const style = useAnimatedStyle(() => ({ opacity: actionOpacity.value, height: "100%" }));
  const attach = useCallback(() => {
    activeTranslationRef.current = translation;
    return () => {
      if (activeTranslationRef.current === translation) activeTranslationRef.current = null;
    };
  }, [activeTranslationRef, translation]);

  return (
    <Animated.View ref={attach} style={style}>
      {children}
    </Animated.View>
  );
}

function SwipeActionButton(props: {
  readonly accessibilityLabel: string;
  readonly actionsWidth: number;
  readonly tone: "primary" | "secondary" | "danger";
  readonly compact: boolean;
  readonly direction: 1 | -1;
  readonly entryRange: readonly [number, number];
  readonly fullSwipeThreshold: number;
  readonly icon: ComponentProps<typeof SymbolView>["name"];
  readonly label: string;
  readonly menu?: ThreadSwipeAction["menu"];
  readonly onPress: () => void;
  readonly rowHeight: number;
  /** A trailing action slides left under the stretching action's pill on a full swipe. */
  readonly slidesUnderStretch: boolean;
  readonly stretchesOnFullSwipe: boolean;
  readonly translation: SharedValue<number>;
}) {
  const {
    actionsWidth,
    direction,
    entryRange: [entryRangeStart, entryRangeEnd],
    fullSwipeThreshold,
    slidesUnderStretch,
    stretchesOnFullSwipe,
    translation,
  } = props;
  const circleSize = props.compact ? COMPACT_ACTION_CIRCLE_SIZE : ACTION_CIRCLE_SIZE;
  const iconSize = props.compact ? COMPACT_ACTION_ICON_SIZE : ACTION_ICON_SIZE;
  const { fontScale } = useWindowDimensions();
  // Even compact actions can outgrow a short row at large app text sizes; shrink the label's
  // leading to the room left under the circle.
  const labelRoom =
    props.compact && props.rowHeight > 0
      ? (props.rowHeight - circleSize) / Math.min(fontScale, ACTION_LABEL_MAX_FONT_SCALE)
      : Infinity;
  const labelLineHeight = Math.min(useScaledTextRole("micro").lineHeight, labelRoom);
  // Android scales lineHeight by the full font scale, past maxFontSizeMultiplier.
  const labelTextStyle = {
    lineHeight:
      Platform.OS === "android" && fontScale > ACTION_LABEL_MAX_FONT_SCALE
        ? (labelLineHeight * ACTION_LABEL_MAX_FONT_SCALE) / fontScale
        : labelLineHeight,
  };
  const actionStyle = useAnimatedStyle(() => {
    const reveal = Math.max(direction * translation.value, 0);
    const entryProgress = interpolate(
      reveal,
      [entryRangeStart, entryRangeEnd],
      [0, 1],
      Extrapolation.CLAMP,
    );
    const stretch = Math.max(reveal - actionsWidth, 0);
    const fullSwipeProgress = interpolate(
      reveal,
      [actionsWidth, fullSwipeThreshold + 20],
      [0, 1],
      Extrapolation.CLAMP,
    );

    return {
      opacity: stretchesOnFullSwipe ? entryProgress : entryProgress * (1 - fullSwipeProgress),
      transform: [
        {
          translateX:
            direction *
            ((stretchesOnFullSwipe ? 0 : stretch) - interpolate(entryProgress, [0, 1], [22, 0])),
        },
        { scale: interpolate(entryProgress, [0, 1], [0.78, 1]) },
      ],
    };
  });
  const circleStyle = useAnimatedStyle(() => {
    const reveal = Math.max(direction * translation.value, 0);
    const stretch = stretchesOnFullSwipe ? Math.max(reveal - actionsWidth, 0) : 0;

    return {
      transform: [{ translateX: direction * stretch }],
      width: circleSize + stretch,
    };
  });
  const iconStyle = useAnimatedStyle(() => {
    const reveal = Math.max(direction * translation.value, 0);
    const stretch = stretchesOnFullSwipe ? Math.max(reveal - actionsWidth, 0) : 0;
    const armedProgress = interpolate(
      reveal,
      [fullSwipeThreshold, fullSwipeThreshold + 20],
      [0, 1],
      Extrapolation.CLAMP,
    );

    return {
      transform: [{ translateX: direction * stretch * (0.5 + armedProgress * 0.5) }],
    };
  });
  const labelStyle = useAnimatedStyle(() => {
    const reveal = Math.max(direction * translation.value, 0);
    const stretch = Math.max(reveal - actionsWidth, 0);
    if (!stretchesOnFullSwipe) {
      // The pill covers this action's circle but not its label, so hide the label before its
      // circle reaches the pill; otherwise it runs into the stretching action's label.
      return {
        opacity: slidesUnderStretch
          ? interpolate(stretch, [0, ACTION_ITEM_WIDTH - circleSize], [1, 0], Extrapolation.CLAMP)
          : 1,
      };
    }

    return {
      opacity: interpolate(
        reveal,
        [fullSwipeThreshold - 24, fullSwipeThreshold],
        [1, 0],
        Extrapolation.CLAMP,
      ),
      transform: [{ translateX: direction * stretch * 0.5 }],
    };
  });

  const button = (
    <Pressable
      accessibilityLabel={props.accessibilityLabel}
      accessibilityRole="button"
      onPress={props.menu === undefined ? props.onPress : undefined}
      style={({ pressed }) => ({
        alignItems: "center",
        height: "100%",
        justifyContent: "center",
        opacity: pressed ? 0.72 : 1,
        width: "100%",
      })}
    >
      <View style={{ height: circleSize, width: circleSize }}>
        <Animated.View
          className={
            props.tone === "danger"
              ? "bg-danger"
              : props.tone === "secondary"
                ? "bg-secondary"
                : "bg-primary"
          }
          style={[
            {
              borderRadius: 999,
              height: circleSize,
              ...(direction === 1 ? { right: 0 } : { left: 0 }),
              position: "absolute",
              top: 0,
            },
            circleStyle,
          ]}
        />
        <Animated.View
          style={[
            {
              alignItems: "center",
              height: circleSize,
              justifyContent: "center",
              left: 0,
              position: "absolute",
              top: 0,
              width: circleSize,
            },
            iconStyle,
          ]}
        >
          <SymbolView
            name={props.icon}
            size={iconSize}
            tintColorClassName={
              props.tone === "danger"
                ? "accent-danger-foreground"
                : props.tone === "secondary"
                  ? "accent-secondary-foreground"
                  : "accent-primary-foreground"
            }
            type="monochrome"
          />
        </Animated.View>
      </View>
      {/* An offset, not padding: padding would grow the box and move the circle at 1x. */}
      <Animated.View
        style={[
          {
            justifyContent: "center",
            minHeight: ACTION_LABEL_MIN_HEIGHT,
            top: props.compact ? 0 : ACTION_LABEL_OFFSET,
          },
          labelStyle,
        ]}
      >
        <Text
          className="text-3xs font-t3-medium text-foreground-muted"
          maxFontSizeMultiplier={ACTION_LABEL_MAX_FONT_SCALE}
          numberOfLines={1}
          style={labelTextStyle}
        >
          {props.label}
        </Text>
      </Animated.View>
    </Pressable>
  );

  return (
    <Animated.View
      style={[
        {
          alignItems: "center",
          height: "100%",
          justifyContent: "center",
          width: ACTION_ITEM_WIDTH,
          zIndex: props.stretchesOnFullSwipe ? 2 : 1,
        },
        actionStyle,
      ]}
    >
      {props.menu === undefined ? (
        button
      ) : (
        <Menu
          actions={props.menu.actions}
          onPressAction={props.menu.onPressAction}
          title={props.menu.title}
          style={{ height: "100%", width: "100%" }}
        >
          {button}
        </Menu>
      )}
    </Animated.View>
  );
}

function ThreadSwipeActions(props: {
  readonly backgroundColor: ColorValue;
  readonly compact: boolean;
  readonly direction?: 1 | -1;
  readonly dismissing: SharedValue<boolean>;
  readonly fullSwipeAction?: "delete" | "primary";
  readonly fullSwipeEnabled?: boolean;
  readonly fullSwipeThreshold: number;
  readonly onFullSwipeArmedChange: (armed: boolean) => void;
  readonly primaryAction: ThreadSwipeAction;
  readonly rowHeight: number;
  readonly secondaryAction: ThreadSwipeSecondaryAction | null;
  readonly extraAction?: ThreadSwipeSecondaryAction | null;
  readonly translation: SharedValue<number>;
  readonly velocityTracking?: {
    readonly velocityX: SharedValue<number>;
    readonly lastSampleX: SharedValue<number>;
    readonly lastSampleTime: SharedValue<number>;
  };
}) {
  const {
    dismissing,
    fullSwipeThreshold,
    onFullSwipeArmedChange,
    secondaryAction,
    translation,
    velocityTracking,
  } = props;
  const direction = props.direction ?? -1;
  const fullSwipeEnabled = props.fullSwipeEnabled !== false;
  const extraAction = props.extraAction ?? null;
  const fullSwipeIsPrimary =
    fullSwipeEnabled && (props.fullSwipeAction === "primary" || secondaryAction === null);
  const trailing = [secondaryAction, extraAction].filter(
    (action): action is ThreadSwipeSecondaryAction => action !== null,
  );
  const actionsWidth = swipeActionsWidth(1 + trailing.length);
  useAnimatedReaction(
    () => fullSwipeEnabled && direction * translation.value >= fullSwipeThreshold,
    (armed, previous) => {
      if (!fullSwipeEnabled || previous === null || armed === previous) return;
      if (armed || (!dismissing.value && direction * translation.value > 8)) {
        runOnJS(onFullSwipeArmedChange)(armed);
      }
    },
    [
      direction,
      dismissing,
      fullSwipeEnabled,
      fullSwipeThreshold,
      onFullSwipeArmedChange,
      translation,
    ],
  );
  useAnimatedReaction(
    () => translation.value,
    (next) => {
      if (!velocityTracking) return;
      if (next === 0) {
        velocityTracking.velocityX.set(0);
        velocityTracking.lastSampleX.set(0);
        velocityTracking.lastSampleTime.set(0);
        return;
      }
      const now = Date.now();
      const dt = now - velocityTracking.lastSampleTime.value;
      if (dt > 0 && dt < 120) {
        const instant = ((next - velocityTracking.lastSampleX.value) / dt) * 1000;
        velocityTracking.velocityX.set(velocityTracking.velocityX.value * 0.35 + instant * 0.65);
      } else if (dt >= 120) {
        velocityTracking.velocityX.set(0);
      }
      velocityTracking.lastSampleX.set(next);
      velocityTracking.lastSampleTime.set(now);
    },
    [translation, velocityTracking],
  );

  return (
    <View
      style={{
        backgroundColor: props.backgroundColor,
        flexDirection: "row",
        height: "100%",
        width: actionsWidth,
      }}
    >
      <SwipeActionButton
        accessibilityLabel={props.primaryAction.accessibilityLabel}
        actionsWidth={actionsWidth}
        tone={props.primaryAction.destructive === true ? "danger" : "primary"}
        compact={props.compact}
        direction={direction}
        entryRange={swipeActionEntryRange(trailing.length)}
        fullSwipeThreshold={props.fullSwipeThreshold}
        icon={props.primaryAction.icon}
        label={props.primaryAction.label}
        menu={props.primaryAction.menu}
        onPress={props.primaryAction.onPress}
        rowHeight={props.rowHeight}
        slidesUnderStretch={false}
        stretchesOnFullSwipe={fullSwipeIsPrimary}
        translation={props.translation}
      />
      {trailing.map((action, index) => (
        <SwipeActionButton
          key={action === extraAction ? "extra" : "secondary"}
          accessibilityLabel={action.accessibilityLabel}
          actionsWidth={actionsWidth}
          tone={action.tone}
          compact={props.compact}
          direction={direction}
          entryRange={swipeActionEntryRange(trailing.length - 1 - index)}
          fullSwipeThreshold={props.fullSwipeThreshold}
          icon={action.icon}
          label={action.label}
          menu={action.menu}
          onPress={action.onPress}
          rowHeight={props.rowHeight}
          slidesUnderStretch={fullSwipeIsPrimary}
          stretchesOnFullSwipe={
            fullSwipeEnabled && !fullSwipeIsPrimary && action === secondaryAction
          }
          translation={props.translation}
        />
      ))}
    </View>
  );
}
