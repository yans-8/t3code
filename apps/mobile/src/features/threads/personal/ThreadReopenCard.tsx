import type { ReopenHandoff } from "@t3tools/client-runtime/personal/reopen-handoff";
import { useGT, plural, part } from "gt-react-native";
import { useEffectEvent, useState } from "react";
import { Dimensions, Pressable, View, useWindowDimensions } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import Animated, {
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";

import { AppText as Text } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";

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
    </View>
  );
  return props.onPress ? (
    <Pressable
      accessibilityRole="button"
      className="min-h-[44px] justify-center"
      onPress={props.onPress}
    >
      {content}
    </Pressable>
  ) : (
    content
  );
}

/**
 * Where the thread stands, shown once when you return to a run that finished while you were
 * away: what was done, what waits on you, what comes next and what still runs. Built from the
 * thread's own state, never a model call.
 */
export function ThreadReopenCard(props: {
  readonly handoff: ReopenHandoff;
  readonly waitingTitle: string | null;
  readonly onWaiting: () => void;
  readonly onDone?: () => void;
  readonly onDismiss: () => void;
}) {
  const gt = useGT();
  const { handoff, onDismiss } = props;
  const [userExpanded, setUserExpanded] = useState(false);
  const hasAttention =
    handoff.approvals > 0 || handoff.questions > 0 || props.waitingTitle !== null;
  const expanded = hasAttention || userExpanded;
  const { width } = useWindowDimensions();
  const offsetX = useSharedValue(0);
  const offsetY = useSharedValue(0);
  const dismiss = useEffectEvent(() => onDismiss());
  // Swipe sideways or up to dismiss, like a notification. A downward drag does nothing.
  const [swipe] = useState(() => {
    let vertical = false;
    const leave = (shared: typeof offsetX, to: number) => {
      shared.set(withTiming(to, { duration: 180 }));
      setTimeout(() => dismiss(), 180);
    };
    return Gesture.Pan()
      .activeOffsetX([-12, 12])
      .activeOffsetY([-12, 10_000])
      .runOnJS(true)
      .onStart((event) => {
        vertical = Math.abs(event.translationY) > Math.abs(event.translationX);
      })
      .onUpdate((event) => {
        if (vertical) offsetY.set(Math.min(0, event.translationY));
        else offsetX.set(event.translationX);
      })
      .onEnd((event) => {
        if (vertical) {
          if (event.translationY < -40 || event.velocityY < -600) leave(offsetY, -160);
          else offsetY.set(withSpring(0));
          return;
        }
        if (Math.abs(event.translationX) < 90 && Math.abs(event.velocityX) < 700) {
          offsetX.set(withSpring(0));
          return;
        }
        leave(
          offsetX,
          Math.sign(event.translationX || event.velocityX) * Dimensions.get("window").width,
        );
      });
  });
  const swipeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: offsetX.get() }, { translateY: offsetY.get() }],
    opacity: Math.min(
      interpolate(Math.abs(offsetX.get()), [0, width * 0.6], [1, 0.2], "clamp"),
      interpolate(-offsetY.get(), [0, 120], [1, 0], "clamp"),
    ),
  }));
  const waiting = [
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
  const running = [
    ...(handoff.running.run ? [gt({ context: "something still running" })`a run`] : []),
    ...(handoff.running.subagents > 0
      ? [
          gt`${plural({ count: handoff.running.subagents }, { one: part`${{ count: handoff.running.subagents }} subagent`, other: part`${{ count: handoff.running.subagents }} subagents` })}`,
        ]
      : []),
    ...(handoff.running.backgroundTasks > 0
      ? [
          gt`${plural({ count: handoff.running.backgroundTasks }, { one: part`${{ count: handoff.running.backgroundTasks }} background task`, other: part`${{ count: handoff.running.backgroundTasks }} background tasks` })}`,
        ]
      : []),
  ];
  if (
    handoff.done === null &&
    waiting.length === 0 &&
    handoff.next === null &&
    running.length === 0
  ) {
    return null;
  }
  return (
    <GestureDetector gesture={swipe}>
      <Animated.View
        accessibilityLabel={gt`Where this thread stands`}
        accessibilityHint={gt`Swipe sideways to dismiss`}
        className={
          expanded
            ? "mx-1 mb-2 mt-1 flex-row items-start gap-2 rounded-2xl border border-border bg-subtle py-2 pl-3"
            : "mx-1 mb-1 flex-row items-center gap-2 rounded-xl border border-border bg-subtle pl-3"
        }
        style={swipeStyle}
      >
        {expanded ? (
          <View className="min-w-0 flex-1 gap-1">
            {!hasAttention ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt`Where this thread stands`}
                accessibilityState={{ expanded: true }}
                onPress={() => setUserExpanded(false)}
                className="min-h-11 flex-row items-center gap-2 active:opacity-70"
              >
                <SymbolView
                  name="chevron.up"
                  size={12}
                  tintColorClassName="accent-foreground-muted"
                />
                <Text className="text-xs text-foreground-muted">{gt`Where this thread stands`}</Text>
              </Pressable>
            ) : null}
            {handoff.done !== null ? (
              <Row
                label={gt({ context: "work finished" })`Done`}
                value={handoff.done}
                {...(props.onDone && { onPress: props.onDone })}
              />
            ) : null}
            {waiting.length > 0 ? (
              <Row
                label={gt({ context: "work waiting on the user" })`Waiting`}
                value={props.waitingTitle || waiting.join(" · ")}
                onPress={props.onWaiting}
              />
            ) : null}
            {handoff.next !== null ? (
              <Row label={gt({ context: "next step" })`Next`} value={handoff.next} />
            ) : null}
            {running.length > 0 ? (
              <Row
                label={gt({ context: "work still in progress" })`Running`}
                value={running.join(" · ")}
                muted
              />
            ) : null}
          </View>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Where this thread stands`}
            accessibilityState={{ expanded: false }}
            onPress={() => setUserExpanded(true)}
            className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2 active:opacity-70"
          >
            <SymbolView
              name="chevron.down"
              size={12}
              tintColorClassName="accent-foreground-muted"
            />
            <Text numberOfLines={1} className="min-w-0 flex-1 text-xs text-foreground-muted">
              {gt`Where this thread stands`}
            </Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt`Dismiss`}
          className="size-11 items-center justify-center"
          onPress={onDismiss}
        >
          <SymbolView name="xmark" size={12} tintColorClassName="accent-foreground-muted" />
        </Pressable>
      </Animated.View>
    </GestureDetector>
  );
}
