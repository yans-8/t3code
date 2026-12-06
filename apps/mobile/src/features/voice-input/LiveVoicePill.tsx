import {
  formatLiveVoiceCost,
  type LiveVoiceStatus,
} from "@t3tools/client-runtime/personal/live-voice";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";
import Animated, { FadeInDown, FadeOut } from "react-native-reanimated";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";

const STATUS_SYMBOL = {
  listening: "mic",
  speaking: "headphones",
  "agent-working": "ellipsis.bubble",
} as const;

export function formatLiveVoiceElapsed(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
}

/** Live voice above the composer: its state, time and running cost, with mute and end. */
export function LiveVoicePill(props: {
  readonly status: LiveVoiceStatus;
  readonly muted: boolean;
  readonly liveSeconds: number;
  readonly costUsd: number | null;
  readonly onToggleMute: () => void;
  readonly onStop: () => void;
}) {
  const gt = useGT();
  if (props.status === "off" || props.status === "failed") return null;
  const label =
    props.status === "connecting"
      ? gt("Connecting…")
      : props.status === "ending"
        ? gt("Ending…")
        : props.status === "speaking"
          ? gt("Speaking", { $context: "live voice status, the voice is talking" })
          : props.status === "agent-working"
            ? gt("Agent working")
            : props.muted
              ? gt("Muted", { $context: "live voice status, microphone off" })
              : gt("Listening", { $context: "live voice status" });
  const live =
    props.status === "listening" || props.status === "speaking" || props.status === "agent-working";
  const meta = live
    ? [
        formatLiveVoiceElapsed(props.liveSeconds),
        props.costUsd === null ? null : formatLiveVoiceCost(props.costUsd),
      ]
        .filter((part): part is string => part !== null)
        .join(" · ")
    : null;

  return (
    <Animated.View
      entering={FadeInDown.duration(160)}
      exiting={FadeOut.duration(100)}
      className="mb-2 self-center"
    >
      <View
        accessibilityRole="summary"
        accessibilityLiveRegion="polite"
        accessibilityLabel={gt("Live voice: {status}", { status: label })}
        className="min-h-11 flex-row items-center gap-1 rounded-full border border-border bg-card pl-3 pr-1"
      >
        {live ? (
          <SymbolView
            name={
              props.muted && props.status === "listening"
                ? "mic.slash"
                : STATUS_SYMBOL[props.status]
            }
            size={14}
            tintColorClassName={
              props.status === "listening" && !props.muted
                ? "accent-danger"
                : "accent-foreground-secondary"
            }
          />
        ) : (
          <AppActivityIndicator size="small" />
        )}
        <Text className="px-1 font-t3-medium text-xs text-foreground">{label}</Text>
        {meta ? (
          <Text
            className="pr-1 text-xs text-foreground-secondary"
            style={{ fontVariant: ["tabular-nums"] }}
          >
            {meta}
          </Text>
        ) : null}
        {live ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={props.muted ? gt("Unmute microphone") : gt("Mute microphone")}
            accessibilityState={{ selected: props.muted }}
            hitSlop={6}
            onPress={props.onToggleMute}
            className="size-10 items-center justify-center rounded-full active:opacity-70"
          >
            <SymbolView
              name={props.muted ? "mic.slash" : "mic"}
              size={13}
              tintColorClassName="accent-foreground"
            />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("End live voice")}
          hitSlop={6}
          onPress={props.onStop}
          className="size-10 items-center justify-center rounded-full active:opacity-70"
        >
          <SymbolView name="stop.fill" size={12} tintColorClassName="accent-foreground" />
        </Pressable>
      </View>
    </Animated.View>
  );
}
