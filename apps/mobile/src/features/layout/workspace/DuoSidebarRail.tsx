import { useGT } from "gt-react-native";
import type { ReactNode } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Haptics from "../../../lib/appHaptics";
import { openNeedsYouEntry, useNeedsYouQueue } from "../../personal/needs-you-state";
import { PERSONAL_SHELL } from "../../personal/personal-shell";
import { useDuoSidebarWidthPreference } from "../duo-sidebar-width";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";

function RailButton(props: {
  readonly accessibilityLabel: string;
  readonly onPress: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.accessibilityLabel}
      className="size-11 items-center justify-center rounded-full active:opacity-60"
      onPress={() => {
        void Haptics.selectionAsync();
        props.onPress();
      }}
    >
      {props.children}
    </Pressable>
  );
}

/**
 * The unfolded Duo's very narrow sidebar: icons and the Needs you count, without thread names.
 * Any action that needs the list brings the full sidebar back.
 */
export function DuoSidebarRail() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const { setMode } = useDuoSidebarWidthPreference();
  const workspace = useWorkspaceTabs();
  const queue = useNeedsYouQueue();
  const oldest = queue[0];
  const selectedTab = workspace?.state.selectedTab;
  const searchTab =
    selectedTab === "threads" || selectedTab === "pullRequests" || selectedTab === "issues"
      ? selectedTab
      : null;

  return (
    <View
      testID="duo-sidebar-rail"
      className="flex-1 items-center gap-2"
      style={{ paddingTop: insets.top + 26 }}
    >
      <RailButton
        accessibilityLabel={gt("Show full thread list")}
        onPress={() => setMode("expanded")}
      >
        <SymbolView name="sidebar.left" size={20} tintColorClassName="accent-foreground" />
      </RailButton>
      {PERSONAL_SHELL && oldest ? (
        <RailButton
          accessibilityLabel={gt("{count} need you. Open the oldest", { count: queue.length })}
          onPress={() => openNeedsYouEntry(oldest)}
        >
          <View className="min-w-7 items-center justify-center rounded-full bg-warning px-1.5 py-0.5">
            <Text className="font-t3-bold text-sm text-warning-foreground">
              {String(queue.length)}
            </Text>
          </View>
        </RailButton>
      ) : null}
      {searchTab && workspace ? (
        <RailButton
          accessibilityLabel={gt("Search")}
          onPress={() => {
            setMode("expanded");
            workspace.dispatch({ type: "search", tab: searchTab });
          }}
        >
          <SymbolView name="magnifyingglass" size={18} tintColorClassName="accent-foreground" />
        </RailButton>
      ) : null}
    </View>
  );
}
