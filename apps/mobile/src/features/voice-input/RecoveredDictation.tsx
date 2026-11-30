import { useGT } from "gt-react-native";
import { Pressable, ScrollView, View } from "react-native";
import { AppText as Text } from "../../components/ui/AppText";

export function RecoveredDictation(props: {
  readonly words: string;
  readonly destination: string;
  readonly onInsert: () => void;
  readonly onDiscard: () => void;
}) {
  const gt = useGT();
  if (!props.words) return null;
  return (
    <View className="gap-1 px-3 py-2">
      <Text className="text-xs text-foreground-muted">{gt("Recovered dictation")}</Text>
      <ScrollView className="max-h-36" nestedScrollEnabled keyboardShouldPersistTaps="handled">
        <Text selectable className="text-sm text-foreground">
          {props.words}
        </Text>
      </ScrollView>
      <View className="flex-row flex-wrap gap-x-4">
        <Pressable
          accessibilityRole="button"
          className="min-h-[44px] shrink justify-center"
          onPress={props.onInsert}
        >
          <Text className="font-t3-semibold text-foreground">
            {gt("Insert into {destination} draft", { destination: props.destination })}
          </Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          className="min-h-[44px] justify-center"
          onPress={props.onDiscard}
        >
          <Text className="text-foreground-muted">{gt("Discard")}</Text>
        </Pressable>
      </View>
    </View>
  );
}
