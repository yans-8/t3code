import type { ThreadFolder } from "@t3tools/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import * as Haptics from "../../../lib/appHaptics";
import { useGT, plural, part } from "gt-react-native";
import { memo, useEffect, useMemo } from "react";
import { Pressable } from "react-native";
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
import {
  deleteThreadFolder,
  renameThreadFolder,
  reorderThreadFolders,
} from "./threadFolderActions";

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

export const ThreadFolderRow = memo(function ThreadFolderRow(props: {
  readonly folder: ThreadFolder;
  readonly count: number;
  readonly expanded: boolean;
  readonly pane?: "screen" | "sidebar";
  readonly reorderEnabled?: boolean;
  readonly previousFolderId?: string | undefined;
  readonly nextFolderId?: string | undefined;
}) {
  const gt = useGT();
  const { folder, expanded, reorderEnabled, previousFolderId, nextFolderId } = props;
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
      ...(reorderEnabled && previousFolderId
        ? [{ id: "up", title: gt`Move up`, image: "arrow.up" }]
        : []),
      ...(reorderEnabled && nextFolderId
        ? [{ id: "down", title: gt`Move down`, image: "arrow.down" }]
        : []),
      { id: "rename", title: gt`Rename folder`, image: "square.and.pencil" },
      {
        id: "delete",
        title: gt`Delete folder`,
        image: "trash",
        attributes: { destructive: true },
      },
    ],
    [gt, reorderEnabled, previousFolderId, nextFolderId],
  );
  const onAction = (action: string) => {
    if (action === "rename") void renameThreadFolder(folder);
    if (action === "delete") deleteThreadFolder(folder);
    if (action === "up" && previousFolderId) {
      void reorderThreadFolders(folder.id, previousFolderId, "before");
    }
    if (action === "down" && nextFolderId) {
      void reorderThreadFolders(folder.id, nextFolderId, "after");
    }
  };
  const collapseButton = (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`${{ name: folder.name }}, ${plural({ count: props.count }, { one: part`${{ count: props.count }} thread`, other: part`${{ count: props.count }} threads` })}`}
      accessibilityHint={expanded ? gt`Closes the folder` : gt`Opens the folder`}
      accessibilityState={{ expanded }}
      accessibilityActions={
        reorderEnabled
          ? actions.flatMap(({ id, title }) =>
              id === "up" || id === "down" ? [{ name: id, label: title }] : [],
            )
          : undefined
      }
      onAccessibilityAction={({ nativeEvent }) => onAction(nativeEvent.actionName)}
      onPress={() => {
        void Haptics.selectionAsync();
        toggleThreadFolder(folder.id);
      }}
      className={cn(
        "mt-3 min-h-11 min-w-0 flex-row items-center gap-2",
        sidebarPane ? "px-3" : "px-5",
      )}
      style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
    >
      <SymbolView
        name="folder"
        size={15}
        tintColorClassName={
          sidebarPane ? "accent-drawer-foreground-muted" : "accent-foreground-muted"
        }
        type="monochrome"
      />
      <Text
        className={cn(
          "flex-1 text-lg font-t3-semibold",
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
  );
  // A section heading, like Mail's: rename, delete and reorder sit behind a long press.
  return (
    <Menu
      actions={actions}
      shouldOpenOnLongPress
      onPressAction={({ nativeEvent }) => onAction(nativeEvent.event)}
    >
      {collapseButton}
    </Menu>
  );
});
