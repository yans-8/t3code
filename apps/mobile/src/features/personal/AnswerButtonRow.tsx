import { Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { cn } from "../../lib/cn";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";

export interface AnswerButton {
  readonly key: string;
  readonly label: string;
  readonly onPress: () => void;
  readonly accessibilityLabel?: string;
}

/**
 * A row of pill buttons from the Duo redesign: the first one filled in ink, the rest soft gray.
 * Labels never wrap inside a button. On a card the row wraps; under a reply it stays one line and
 * scrolls sideways, so it never stacks into tall boxes above the composer.
 */
export function AnswerButtonRow(props: {
  readonly buttons: ReadonlyArray<AnswerButton>;
  /** `card` on Needs you, `feed` under a reply in the thread. */
  readonly size: "card" | "feed";
  readonly disabled?: boolean;
  /** Whether the first button is the filled one; false keeps every button gray. */
  readonly primaryFirst?: boolean;
}) {
  const labelRole = useScaledTextRole(props.size === "card" ? "footnote" : "label");
  const primaryFirst = props.primaryFirst ?? true;
  const buttons = props.buttons.map((button, index) => {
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
          "justify-center px-3.5 active:opacity-70",
          props.size === "card" ? "max-w-full" : "max-w-72",
          primary ? "bg-foreground" : "bg-subtle",
          props.disabled && "opacity-50",
        )}
        style={{ borderRadius: 18, minHeight: 36 }}
        onPress={button.onPress}
      >
        <Text
          numberOfLines={1}
          className={cn("font-t3-medium", primary ? "text-screen" : "text-foreground")}
          style={labelRole}
        >
          {button.label}
        </Text>
      </Pressable>
    );
  });
  return props.size === "feed" ? (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ alignItems: "center", gap: 10, paddingVertical: 4 }}
    >
      {buttons}
    </ScrollView>
  ) : (
    <View className="flex-row flex-wrap gap-2.5">{buttons}</View>
  );
}
