import type { ReopenHandoff } from "@t3tools/client-runtime/personal/reopen-handoff";
import type { SubagentPillSegment } from "@t3tools/client-runtime/state/thread-subagents";
import { useGT, plural, part } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View, type ViewInstance } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from "react-native-reanimated";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { GlassSurface } from "../../../components/ui/GlassSurface";
import { OverlayPortal } from "../../../components/ui/OverlayPortal";
import * as Haptics from "../../../lib/appHaptics";

/** The in-flow row the capsule sits in: a 44 pt hit area around a 32 pt capsule. */
const DOCK_ROW_HEIGHT = 44;
const CAPSULE_HEIGHT = 32;
const SCROLL_BUTTON_SIZE = 36;
/** Above the dock with no capsule, in the same band as the floating working control. */
const SCROLL_BUTTON_FLOATING_TOP = -(SCROLL_BUTTON_SIZE + 4);
const PANEL_MAX_WIDTH = 340;
const PANEL_GAP = 6;

export interface ThreadStatusAgents {
  readonly segment: SubagentPillSegment;
  /** Agents still working in the latest turn. */
  readonly live: number;
}

/** Whether the capsule has anything to say; with nothing to show there is no capsule. */
export function threadStatusHasContent(
  handoff: ReopenHandoff | null,
  agents: ThreadStatusAgents | null,
): boolean {
  if (agents !== null) return true;
  if (handoff === null) return false;
  return (
    handoff.done !== null ||
    handoff.next !== null ||
    handoff.approvals + handoff.questions + handoff.queued > 0 ||
    handoff.running.run ||
    handoff.running.subagents + handoff.running.backgroundTasks > 0
  );
}

type CapsuleTone = "attention" | "running" | "done" | "neutral";

function Row(props: {
  readonly label: string;
  readonly value: string;
  readonly muted?: boolean;
  readonly onPress?: () => void;
}) {
  const content = (
    <View className="flex-row gap-3">
      <Text className="w-16 text-xs text-foreground-muted">{props.label}</Text>
      <Text
        numberOfLines={2}
        className={
          props.muted
            ? "min-w-0 flex-1 text-xs text-foreground-muted"
            : "min-w-0 flex-1 text-xs text-foreground"
        }
      >
        {props.value}
      </Text>
      {props.onPress ? (
        <SymbolView name="chevron.right" size={10} tintColorClassName="accent-foreground-muted" />
      ) : null}
    </View>
  );
  return props.onPress ? (
    <Pressable
      accessibilityRole="button"
      className="min-h-[44px] justify-center active:opacity-70"
      onPress={props.onPress}
    >
      {content}
    </Pressable>
  ) : (
    <View className="min-h-9 justify-center">{content}</View>
  );
}

/**
 * Where the thread stands, as one small capsule bottom left above the composer ("2 running",
 * "Done", "1 question"); tap for the rows, tap outside or swipe down to close. Also holds the
 * bottom-right scroll-to-end button. Built from the thread's own state, never a model call.
 */
export function ThreadStatusDock(props: {
  /** Set while the run that finished unseen is still the latest one. */
  readonly handoff: ReopenHandoff | null;
  readonly agents: ThreadStatusAgents | null;
  readonly waitingTitle: string | null;
  readonly onWaiting: () => void;
  readonly onDone?: () => void;
  readonly onOpenAgents: () => void;
  /** Short screens with the keyboard up keep the capsule out of the way. */
  readonly hideCapsule: boolean;
  readonly showScrollToEnd: boolean;
  readonly onScrollToEnd: () => void;
}) {
  const gt = useGT();
  const { handoff, agents } = props;
  const [open, setOpen] = useState(false);
  const rowRef = useRef<ViewInstance>(null);
  const overlayRef = useRef<ViewInstance>(null);
  const [anchor, setAnchor] = useState<{ x: number; y: number; width: number } | null>(null);
  const [overlay, setOverlay] = useState<{ x: number; y: number; height: number } | null>(null);
  const dragY = useSharedValue(0);

  const close = () => {
    setOpen(false);
    dragY.set(0);
  };
  // Swipe the panel down to put it away.
  const [swipe] = useState(() =>
    Gesture.Pan()
      .activeOffsetY([-10_000, 10])
      .failOffsetX([-24, 24])
      .runOnJS(true)
      .onUpdate((event) => dragY.set(Math.max(0, event.translationY)))
      .onEnd((event) => {
        if (event.translationY > 36 || event.velocityY > 500) close();
        else dragY.set(withSpring(0));
      }),
  );
  const dragStyle = useAnimatedStyle(() => ({ transform: [{ translateY: dragY.get() }] }));

  const waitingCount = handoff === null ? 0 : handoff.approvals + handoff.questions;
  const waiting =
    handoff === null
      ? []
      : [
          ...(handoff.approvals > 0
            ? [
                gt`${plural({ count: handoff.approvals }, { one: part`${{ count: handoff.approvals }} approval`, other: part`${{ count: handoff.approvals }} approvals` })}`,
              ]
            : []),
          ...(handoff.questions > 0
            ? [
                gt`${plural({ count: handoff.questions }, { one: part`${{ count: handoff.questions }} question`, other: part`${{ count: handoff.questions }} questions` })}`,
              ]
            : []),
          ...(handoff.queued > 0
            ? [
                gt`${plural({ count: handoff.queued }, { one: part`${{ count: handoff.queued }} queued message`, other: part`${{ count: handoff.queued }} queued messages` })}`,
              ]
            : []),
        ];
  const liveAgents = Math.max(agents?.live ?? 0, handoff?.running.subagents ?? 0);
  const liveCount = liveAgents + (handoff?.running.backgroundTasks ?? 0);
  const running = [
    ...(handoff?.running.run ? [gt({ context: "something still running" })`a run`] : []),
    ...(agents !== null
      ? [agents.segment.accessibilityLabel]
      : handoff !== null && handoff.running.subagents > 0
        ? [
            gt`${plural({ count: handoff.running.subagents }, { one: part`${{ count: handoff.running.subagents }} subagent`, other: part`${{ count: handoff.running.subagents }} subagents` })}`,
          ]
        : []),
    ...(handoff !== null && handoff.running.backgroundTasks > 0
      ? [
          gt`${plural({ count: handoff.running.backgroundTasks }, { one: part`${{ count: handoff.running.backgroundTasks }} background task`, other: part`${{ count: handoff.running.backgroundTasks }} background tasks` })}`,
        ]
      : []),
  ];
  const attention = waitingCount > 0 || (handoff !== null && props.waitingTitle !== null);

  const summary: { readonly tone: CapsuleTone; readonly label: string } | null = attention
    ? {
        tone: "attention",
        label:
          handoff !== null && handoff.questions > 0 && handoff.approvals === 0
            ? waiting[0]!
            : handoff !== null && handoff.approvals > 0 && handoff.questions === 0
              ? waiting[0]!
              : gt`${{ count: Math.max(1, waitingCount) }} waiting`,
      }
    : liveCount > 0
      ? { tone: "running", label: gt`${{ count: liveCount }} running` }
      : handoff?.running.run
        ? { tone: "running", label: gt({ context: "work still in progress" })`Running` }
        : handoff !== null && handoff.done !== null
          ? { tone: "done", label: gt({ context: "work finished" })`Done` }
          : agents !== null
            ? { tone: "done", label: agents.segment.label }
            : handoff !== null && handoff.next !== null
              ? { tone: "neutral", label: gt({ context: "next step" })`Next` }
              : waiting.length > 0
                ? { tone: "neutral", label: waiting.join(" · ") }
                : null;
  const showCapsule = summary !== null && !props.hideCapsule;
  if (!showCapsule && open) setOpen(false);

  const toggle = () => {
    void Haptics.selectionAsync();
    if (open) {
      close();
      return;
    }
    rowRef.current?.measureInWindow((x, y, width) => setAnchor({ x, y, width }));
    setOpen(true);
  };
  // Each row closes the panel before it opens what it points at.
  const then = (action: () => void) => () => {
    close();
    action();
  };

  const panelPlacement =
    anchor !== null && overlay !== null
      ? {
          left: anchor.x - overlay.x,
          bottom: overlay.y + overlay.height - anchor.y + PANEL_GAP,
          width: Math.min(PANEL_MAX_WIDTH, anchor.width),
        }
      : { left: 0, bottom: 0, opacity: 0 };

  return (
    <>
      {showCapsule ? (
        <View
          ref={rowRef}
          collapsable={false}
          pointerEvents="box-none"
          className="w-full flex-row items-center px-3"
          style={{ height: DOCK_ROW_HEIGHT }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Where this thread stands: ${{ status: summary.label }}`}
            accessibilityHint={gt`Shows what was done, what waits on you and what still runs`}
            accessibilityState={{ expanded: open }}
            hitSlop={(DOCK_ROW_HEIGHT - CAPSULE_HEIGHT) / 2}
            onPress={toggle}
            className="active:opacity-70"
          >
            <GlassSurface
              tintColor={null}
              chrome="none"
              fallbackClassName="bg-card"
              className={
                summary.tone === "attention"
                  ? "flex-row items-center gap-1.5 border border-warning px-3"
                  : "flex-row items-center gap-1.5 border border-border px-3"
              }
              style={{ height: CAPSULE_HEIGHT, borderRadius: CAPSULE_HEIGHT / 2 }}
            >
              {summary.tone === "attention" ? (
                <View className="size-2 rounded-full bg-warning" />
              ) : summary.tone === "running" ? (
                <View className="size-3 items-center justify-center">
                  <AppActivityIndicator
                    size="small"
                    colorClassName="accent-icon-muted"
                    style={{ transform: [{ scale: 0.6 }] }}
                  />
                </View>
              ) : summary.tone === "done" ? (
                <SymbolView name="checkmark" size={11} tintColorClassName="accent-foreground" />
              ) : (
                <View className="size-2 rounded-full bg-foreground-muted" />
              )}
              <Text
                numberOfLines={1}
                className="max-w-48 font-t3-medium text-xs tabular-nums text-foreground"
              >
                {summary.label}
              </Text>
            </GlassSurface>
          </Pressable>
        </View>
      ) : null}
      {props.showScrollToEnd ? (
        <View
          pointerEvents="box-none"
          className="absolute right-3 z-20"
          style={{
            top: showCapsule
              ? (DOCK_ROW_HEIGHT - SCROLL_BUTTON_SIZE) / 2
              : SCROLL_BUTTON_FLOATING_TOP,
          }}
        >
          {/* Acts on release: the button hides once pressed, and a press-in would strand the
            responder and lose the next tap. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Scroll to end`}
            hitSlop={(44 - SCROLL_BUTTON_SIZE) / 2}
            onPress={props.onScrollToEnd}
            className="active:opacity-70"
          >
            <GlassSurface
              tintColor={null}
              fallbackClassName="bg-card"
              className="items-center justify-center"
              style={{
                width: SCROLL_BUTTON_SIZE,
                height: SCROLL_BUTTON_SIZE,
                borderRadius: SCROLL_BUTTON_SIZE / 2,
              }}
            >
              <SymbolView name="chevron.down" size={14} tintColorClassName="accent-foreground" />
            </GlassSurface>
          </Pressable>
        </View>
      ) : null}
      {open && showCapsule ? (
        <OverlayPortal>
          <View
            ref={overlayRef}
            collapsable={false}
            className="absolute inset-0"
            onLayout={() =>
              overlayRef.current?.measureInWindow((x, y, _width, height) =>
                setOverlay({ x, y, height }),
              )
            }
          >
            <Pressable accessible={false} className="absolute inset-0" onPress={close} />
            <GestureDetector gesture={swipe}>
              <Animated.View
                accessibilityViewIsModal
                onAccessibilityEscape={close}
                className="absolute"
                style={[panelPlacement, dragStyle]}
              >
                <GlassSurface
                  tintColor={null}
                  fallbackClassName="bg-card"
                  className="gap-0.5 px-3 py-1.5"
                  style={{ borderRadius: 18 }}
                >
                  <Text className="pb-0.5 pt-1 text-xs font-t3-medium text-foreground-muted">
                    {gt`Where this thread stands`}
                  </Text>
                  {handoff !== null && handoff.done !== null ? (
                    <Row
                      label={gt({ context: "work finished" })`Done`}
                      value={handoff.done}
                      {...(props.onDone && { onPress: then(props.onDone) })}
                    />
                  ) : null}
                  {waiting.length > 0 ? (
                    <Row
                      label={gt({ context: "work waiting on the user" })`Waiting`}
                      value={props.waitingTitle || waiting.join(" · ")}
                      onPress={then(props.onWaiting)}
                    />
                  ) : null}
                  {handoff !== null && handoff.next !== null ? (
                    <Row label={gt({ context: "next step" })`Next`} value={handoff.next} />
                  ) : null}
                  {running.length > 0 ? (
                    <Row
                      label={
                        liveCount > 0 || handoff?.running.run
                          ? gt({ context: "work still in progress" })`Running`
                          : gt({ context: "subagents of this thread" })`Agents`
                      }
                      value={running.join(" · ")}
                      muted={agents === null}
                      {...(agents !== null && { onPress: then(props.onOpenAgents) })}
                    />
                  ) : null}
                </GlassSurface>
              </Animated.View>
            </GestureDetector>
          </View>
        </OverlayPortal>
      ) : null}
    </>
  );
}
