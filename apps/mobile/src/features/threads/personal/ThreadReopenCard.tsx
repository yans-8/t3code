import type { ReopenHandoff } from "@t3tools/client-runtime/personal/reopen-handoff";
import { useGT } from "gt-react-native";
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
  const { width } = useWindowDimensions();
  const offset = useSharedValue(0);
  const dismiss = useEffectEvent(() => onDismiss());
  // Swipe sideways to dismiss, like a notification; vertical drags keep scrolling the thread.
  const [swipe] = useState(() =>
    Gesture.Pan()
      .activeOffsetX([-12, 12])
      .failOffsetY([-10, 10])
      .runOnJS(true)
      .onUpdate((event) => offset.set(event.translationX))
      .onEnd((event) => {
        if (Math.abs(event.translationX) < 90 && Math.abs(event.velocityX) < 700) {
          offset.set(withSpring(0));
          return;
        }
        offset.set(
          withTiming(
            Math.sign(event.translationX || event.velocityX) * Dimensions.get("window").width,
            {
              duration: 180,
            },
          ),
        );
        setTimeout(() => dismiss(), 180);
      }),
  );
  const swipeStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: offset.get() }],
    opacity: interpolate(Math.abs(offset.get()), [0, width * 0.6], [1, 0.2], "clamp"),
  }));
  const waiting = [
    ...(handoff.approvals > 0
      ? [
          gt("{count, plural, one {{count} approval} other {{count} approvals}}", {
            count: handoff.approvals,
          }),
        ]
      : []),
    ...(handoff.questions > 0
      ? [
          gt("{count, plural, one {{count} question} other {{count} questions}}", {
            count: handoff.questions,
          }),
        ]
      : []),
    ...(handoff.queued > 0
      ? [
          gt("{count, plural, one {{count} queued message} other {{count} queued messages}}", {
            count: handoff.queued,
          }),
        ]
      : []),
  ];
  const running = [
    ...(handoff.running.run ? [gt("a run", { $context: "something still running" })] : []),
    ...(handoff.running.subagents > 0
      ? [
          gt("{count, plural, one {{count} subagent} other {{count} subagents}}", {
            count: handoff.running.subagents,
          }),
        ]
      : []),
    ...(handoff.running.backgroundTasks > 0
      ? [
          gt("{count, plural, one {{count} background task} other {{count} background tasks}}", {
            count: handoff.running.backgroundTasks,
          }),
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
        accessibilityLabel={gt("Where this thread stands")}
        accessibilityHint={gt("Swipe sideways to dismiss")}
        className="mx-1 mb-2 mt-1 flex-row items-start gap-2 rounded-2xl border border-border bg-subtle py-2 pl-3"
        style={swipeStyle}
      >
        <View className="min-w-0 flex-1 gap-1">
          {handoff.done !== null ? (
            <Row
              label={gt("Done", { $context: "work finished" })}
              value={handoff.done}
              {...(props.onDone && { onPress: props.onDone })}
            />
          ) : null}
          {waiting.length > 0 ? (
            <Row
              label={gt("Waiting", { $context: "work waiting on the user" })}
              value={props.waitingTitle || waiting.join(" · ")}
              onPress={props.onWaiting}
            />
          ) : null}
          {handoff.next !== null ? (
            <Row label={gt("Next", { $context: "next step" })} value={handoff.next} />
          ) : null}
          {running.length > 0 ? (
            <Row
              label={gt("Running", { $context: "work still in progress" })}
              value={running.join(" · ")}
              muted
            />
          ) : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Dismiss")}
          className="size-11 items-center justify-center"
          onPress={onDismiss}
        >
          <SymbolView name="xmark" size={12} tintColorClassName="accent-foreground-muted" />
        </Pressable>
      </Animated.View>
    </GestureDetector>
  );
}
