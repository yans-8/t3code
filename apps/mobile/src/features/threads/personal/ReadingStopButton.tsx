import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { Pressable } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { stopReading, useReadingKey } from "./readAloudPlayer";

/** Stop, shown while a reply in this thread is being read aloud. */
export function ReadingStopButton(props: { readonly threadKey: string; readonly top: number }) {
  const gt = useGT();
  const key = useReadingKey();
  if (key === null || !key.startsWith(`${props.threadKey}:`)) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt("Stop reading")}
      onPress={() => {
        void Haptics.selectionAsync();
        stopReading();
      }}
      className="absolute min-h-11 flex-row items-center gap-2 self-center rounded-full border border-border bg-card px-4 active:opacity-70"
      style={{ top: props.top }}
    >
      <SymbolView name="stop.fill" size={12} tintColorClassName="accent-foreground" />
      <Text className="font-t3-medium text-sm text-foreground">{gt("Stop reading")}</Text>
    </Pressable>
  );
}
