import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";
import Animated, { FadeInDown, FadeOut } from "react-native-reanimated";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import type { VoiceConversationStatus } from "./voiceConversation";

const STATUS_SYMBOL = {
  listening: "mic",
  sending: "arrow.up.circle",
  waiting: "ellipsis.bubble",
  speaking: "headphones",
} as const;

/** The hands-free conversation's state above the composer, with one tap to end it. */
export function VoiceConversationPill(props: {
  readonly status: VoiceConversationStatus;
  readonly openingMic: boolean;
  readonly onStop: () => void;
}) {
  const gt = useGT();
  if (props.status === "off") return null;
  const label =
    props.status === "listening"
      ? props.openingMic
        ? gt("Opening microphone…")
        : gt("Listening", { $context: "voice conversation status" })
      : props.status === "sending"
        ? gt("Sending…")
        : props.status === "waiting"
          ? gt("Waiting for reply")
          : gt("Speaking", { $context: "voice conversation status, reading the reply aloud" });
  const working = props.status === "sending" || (props.status === "listening" && props.openingMic);

  return (
    <Animated.View
      entering={FadeInDown.duration(160)}
      exiting={FadeOut.duration(100)}
      className="mb-2 self-center"
    >
      <View
        accessibilityRole="summary"
        accessibilityLiveRegion="polite"
        accessibilityLabel={gt("Voice conversation: {status}", { status: label })}
        className="min-h-11 flex-row items-center gap-1 rounded-full border border-border bg-card pl-3 pr-1"
      >
        {working ? (
          <AppActivityIndicator size="small" />
        ) : (
          <SymbolView
            name={STATUS_SYMBOL[props.status]}
            size={14}
            tintColorClassName={
              props.status === "listening" ? "accent-danger" : "accent-foreground-secondary"
            }
          />
        )}
        <Text className="px-1 font-t3-medium text-xs text-foreground">{label}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("End voice conversation")}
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
