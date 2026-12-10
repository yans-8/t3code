import { useGT } from "gt-react-native";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { isDuoDevice, type DeviceType } from "../../lib/device-type";
import { PERSONAL_SHELL } from "../personal/personal-shell";
import type { ThreadsTitleSubtitle } from "./threads-title-subtitle";

/**
 * The Duo's Threads list draws its own large title in place of the small logo and "Threads" in
 * the navigation bar, folded and unfolded alike.
 */
export function usesThreadsLargeTitle(deviceType: DeviceType): boolean {
  return PERSONAL_SHELL && isDuoDevice(deviceType);
}

/** "Threads" in large type, with the connected environment and running count under it. */
export function ThreadsLargeTitle(props: {
  readonly compact: boolean;
  readonly subtitle: ThreadsTitleSubtitle | null;
  readonly onOpenEnvironments: () => void;
}) {
  const gt = useGT();
  const { compact, subtitle } = props;
  return (
    <View className={cn(compact ? "px-3 pb-1" : "px-5 pb-2")}>
      <Text
        accessibilityRole="header"
        className="font-t3-bold text-foreground"
        numberOfLines={1}
        style={{
          fontSize: compact ? 28 : 34,
          lineHeight: compact ? 34 : 41,
          letterSpacing: compact ? -0.5 : -0.7,
        }}
      >
        {gt({ context: "screen title, list of chat threads" })`Threads`}
      </Text>
      {subtitle ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={subtitle.text}
          accessibilityHint={gt`Opens environment settings`}
          hitSlop={8}
          onPress={props.onOpenEnvironments}
          className="flex-row items-center gap-1.5 self-start"
          style={({ pressed }) => ({ marginTop: 2, opacity: pressed ? 0.6 : 1 })}
        >
          {subtitle.connected ? (
            <View
              className="bg-adaptive-emerald-600-400"
              style={{ width: 7, height: 7, borderRadius: 3.5 }}
            />
          ) : null}
          <Text
            className="text-foreground-muted"
            numberOfLines={1}
            style={{ fontSize: compact ? 12.5 : 14, lineHeight: compact ? 16 : 19 }}
          >
            {subtitle.text}
          </Text>
        </Pressable>
      ) : null}
    </View>
  );
}
