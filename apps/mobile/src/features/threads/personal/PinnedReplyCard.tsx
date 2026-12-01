import * as Haptics from "../../../lib/appHaptics";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { setPinnedReply } from "./deviceMarks";

/**
 * The pinned reply, kept at the top of the thread on iPhone the way the Mac keeps it in the side
 * panel. It reads the reply live from the thread, so a streaming or edited reply stays current.
 * Tap the header to fold it to one line; Unpin removes it.
 */
export function PinnedReplyCard(props: {
  readonly threadKey: string;
  /** The reply's first line, shown while the card is folded. */
  readonly summary: string;
  /** Null when the pinned reply is no longer in the loaded thread. */
  readonly children: ReactNode | null;
  readonly onJumpToMessage?: () => void;
}) {
  const gt = useGT();
  const { height } = useWindowDimensions();
  const [expanded, setExpanded] = useState(false);
  const unpin = () => {
    void Haptics.selectionAsync();
    setPinnedReply(props.threadKey, null);
  };
  return (
    <View className="overflow-hidden rounded-2xl border border-border bg-card">
      <View className="min-h-11 flex-row items-center">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={expanded ? gt("Fold pinned reply") : gt("Show pinned reply")}
          accessibilityState={{ expanded }}
          className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2 pl-3"
          onPress={() => {
            void Haptics.selectionAsync();
            setExpanded((value) => !value);
          }}
        >
          <SymbolView name="pin" size={13} tintColorClassName="accent-foreground-muted" />
          <Text numberOfLines={1} className="min-w-0 flex-1 font-t3-medium text-xs text-foreground">
            {expanded ? gt("Pinned reply") : props.summary || gt("Pinned reply")}
          </Text>
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={12}
            tintColorClassName="accent-foreground-muted"
          />
        </Pressable>
        {props.onJumpToMessage ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Jump to pinned reply")}
            className="size-11 items-center justify-center active:opacity-70"
            onPress={() => {
              void Haptics.selectionAsync();
              props.onJumpToMessage?.();
            }}
          >
            <SymbolView
              name="arrow.down.circle"
              size={14}
              tintColorClassName="accent-foreground-muted"
            />
          </Pressable>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Unpin")}
          className="size-11 items-center justify-center active:opacity-70"
          onPress={unpin}
        >
          <SymbolView name="pin.slash" size={14} tintColorClassName="accent-foreground-muted" />
        </Pressable>
      </View>
      {expanded ? (
        <ScrollView
          className="border-t border-border-subtle"
          style={{ maxHeight: Math.round(height * 0.26) }}
          contentContainerStyle={{ paddingHorizontal: 12, paddingVertical: 8 }}
        >
          {props.children ?? (
            <Text className="text-sm text-foreground-muted">
              {gt("This reply is no longer in the thread. It may have been reverted or removed.")}
            </Text>
          )}
        </ScrollView>
      ) : null}
    </View>
  );
}
