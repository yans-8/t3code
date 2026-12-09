import { Pressable, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";

export interface AnswerButton {
  readonly key: string;
  readonly label: string;
  readonly onPress: () => void;
  readonly accessibilityLabel?: string;
}

/**
 * A wrapping row of pill buttons from the Duo redesign: the first one filled in ink, the rest
 * soft gray. Labels never wrap inside a button; the row wraps instead.
 */
export function AnswerButtonRow(props: {
  readonly buttons: ReadonlyArray<AnswerButton>;
  /** `card` on Needs you, `feed` under a reply in the thread. */
  readonly size: "card" | "feed";
  readonly disabled?: boolean;
  /** Whether the first button is the filled one; false keeps every button gray. */
  readonly primaryFirst?: boolean;
}) {
  const fontSize = props.size === "card" ? 14 : 13.5;
  const primaryFirst = props.primaryFirst ?? true;
  return (
    <View className="flex-row flex-wrap gap-2">
      {props.buttons.map((button, index) => {
        const primary = primaryFirst && index === 0;
        return (
          <Pressable
            key={button.key}
            accessibilityRole="button"
            accessibilityLabel={button.accessibilityLabel ?? button.label}
            accessibilityState={{ disabled: props.disabled === true }}
            disabled={props.disabled}
            hitSlop={4}
            className={cn(
              "max-w-full justify-center px-3.5 active:opacity-70",
              primary ? "bg-foreground" : "bg-subtle",
              props.disabled && "opacity-50",
            )}
            style={{ borderRadius: 16, minHeight: 34 }}
            onPress={button.onPress}
          >
            <Text
              numberOfLines={1}
              className={cn("font-t3-medium", primary ? "text-screen" : "text-foreground")}
              style={{ fontSize, lineHeight: fontSize + 4 }}
            >
              {button.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
