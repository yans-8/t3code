import type { ThreadFolder } from "@t3tools/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { memo, useEffect, useMemo } from "react";
import { Pressable, View } from "react-native";
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from "react-native-reanimated";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Menu } from "../../../components/ui/Menu";
import { cn } from "../../../lib/cn";
import { appAtomRegistry } from "../../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../state/preferences";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { deleteThreadFolder, renameThreadFolder } from "./threadFolderActions";

const EMPTY_IDS: ReadonlyArray<string> = [];

/** Folders the user left open, as a stable set keyed by its sorted ids. */
export function useCollapsedThreadFolderIds(): ReadonlySet<string> {
  const key = useAtomValue(mobilePreferencesAtom, (preferences) =>
    [
      ...(AsyncResult.isSuccess(preferences)
        ? (preferences.value.collapsedThreadFolders ?? EMPTY_IDS)
        : EMPTY_IDS),
    ]
      .sort()
      .join("\n"),
  );
  return useMemo(() => new Set(key.length === 0 ? [] : key.split("\n")), [key]);
}

function toggleThreadFolder(folderId: string): void {
  void runAtomCommand(
    appAtomRegistry,
    saveMobilePreferences,
    {
      transform: (current) => {
        const collapsed = current.collapsedThreadFolders ?? EMPTY_IDS;
        return {
          collapsedThreadFolders: collapsed.includes(folderId)
            ? collapsed.filter((id) => id !== folderId)
            : [...collapsed, folderId],
        };
      },
    },
    { reportFailure: false },
  );
}

/** A personal folder in the thread list: tap opens or closes it, long press renames or deletes. */
export const ThreadFolderRow = memo(function ThreadFolderRow(props: {
  readonly folder: ThreadFolder;
  readonly count: number;
  readonly expanded: boolean;
  readonly pane?: "screen" | "sidebar";
}) {
  const gt = useGT();
  const { folder, expanded } = props;
  const sidebarPane = props.pane === "sidebar";
  const chevronRotation = useSharedValue(expanded ? 90 : 0);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- drives the chevron rotation timing animation when folder expansion changes
  useEffect(() => {
    chevronRotation.set(
      withTiming(expanded ? 90 : 0, { duration: 180, easing: Easing.out(Easing.cubic) }),
    );
  }, [chevronRotation, expanded]);
  const chevronStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${chevronRotation.get()}deg` }],
  }));
  const actions = useMemo<MenuAction[]>(
    () => [
      { id: "rename", title: gt("Rename folder"), image: "square.and.pencil" },
      {
        id: "delete",
        title: gt("Delete folder"),
        image: "trash",
        attributes: { destructive: true },
      },
    ],
    [gt],
  );
  return (
    <Menu
      actions={actions}
      shouldOpenOnLongPress
      onPressAction={({ nativeEvent }) => {
        if (nativeEvent.event === "rename") void renameThreadFolder(folder);
        if (nativeEvent.event === "delete") deleteThreadFolder(folder);
      }}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("{name}, {count, plural, one {# thread} other {# threads}}", {
          name: folder.name,
          count: props.count,
        })}
        accessibilityHint={expanded ? gt("Closes the folder") : gt("Opens the folder")}
        accessibilityState={{ expanded }}
        onPress={() => {
          void Haptics.selectionAsync();
          toggleThreadFolder(folder.id);
        }}
        className={cn("min-h-11 flex-row items-center gap-2.5", sidebarPane ? "px-3" : "px-5")}
        style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
      >
        <View
          pointerEvents="none"
          className={cn(
            "absolute inset-y-0.5 rounded-lg border border-primary/15 bg-primary/8",
            sidebarPane ? "inset-x-1" : "inset-x-3",
          )}
        />
        <SymbolView
          name="folder.fill"
          size={16}
          tintColorClassName="accent-primary-text"
          type="monochrome"
        />
        <Text
          className={cn(
            "flex-1 text-base font-t3-semibold",
            sidebarPane ? "text-drawer-foreground" : "text-foreground",
          )}
          numberOfLines={1}
        >
          {folder.name}
        </Text>
        <Text
          className={cn(
            "text-sm tabular-nums",
            sidebarPane ? "text-drawer-foreground-muted" : "text-foreground-muted",
          )}
        >
          {props.count}
        </Text>
        <Animated.View style={chevronStyle}>
          <SymbolView
            name="chevron.right"
            size={11}
            tintColorClassName={
              sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted"
            }
            type="monochrome"
          />
        </Animated.View>
      </Pressable>
    </Menu>
  );
});
