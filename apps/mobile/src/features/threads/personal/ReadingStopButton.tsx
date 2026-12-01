import * as Haptics from "../../../lib/appHaptics";
import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";
import Animated, { FadeInDown, FadeOut } from "react-native-reanimated";

import { AppText as Text } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import {
  cycleReadingSpeed,
  stopReading,
  togglePauseReading,
  useReadingState,
} from "./readAloudPlayer";

function formatSpeed(speed: number): string {
  return `${Number.isInteger(speed) ? `${speed}.0` : String(speed)}×`;
}

/**
 * Global read-aloud mini-player pill: works across thread tabs, docked above the composer so
 * it stays reachable and never collides with PinnedReplyCard or the header.
 */
export function ReadingStopButton(_props: { readonly threadKey?: string; readonly top?: number }) {
  const gt = useGT();
  const reading = useReadingState();
  if (reading === null) return null;

  return (
    <Animated.View
      entering={FadeInDown.duration(160)}
      exiting={FadeOut.duration(100)}
      className="mb-2 self-center"
    >
      <View className="min-h-11 flex-row items-center gap-1 rounded-full border border-border bg-card pl-3 pr-1">
        <SymbolView name="headphones" size={14} tintColorClassName="accent-foreground-secondary" />
        <Text className="px-1 font-t3-medium text-xs text-foreground">
          {reading.paused ? gt("Paused") : gt("Reading")}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={reading.paused ? gt("Resume reading") : gt("Pause reading")}
          onPress={() => {
            void Haptics.selectionAsync();
            togglePauseReading();
          }}
          className="size-10 items-center justify-center rounded-full active:opacity-70"
        >
          <SymbolView
            name={reading.paused ? "play" : "pause"}
            size={13}
            tintColorClassName="accent-foreground"
          />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Reading speed {speed}", { speed: formatSpeed(reading.speed) })}
          onPress={() => {
            void Haptics.selectionAsync();
            cycleReadingSpeed();
          }}
          className="min-h-10 min-w-11 items-center justify-center rounded-full bg-subtle px-2.5 active:opacity-70"
        >
          <Text className="font-t3-medium text-xs tabular-nums text-foreground">
            {formatSpeed(reading.speed)}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Stop reading")}
          onPress={() => {
            void Haptics.selectionAsync();
            stopReading();
          }}
          className="size-10 items-center justify-center rounded-full active:opacity-70"
        >
          <SymbolView name="stop.fill" size={12} tintColorClassName="accent-foreground" />
        </Pressable>
      </View>
    </Animated.View>
  );
}
