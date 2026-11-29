import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { use, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Pressable, type ScrollViewInstance, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { environmentCatalog } from "../../connection/catalog";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { shellCachesReadAtom } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import { useWorkspaceState } from "../../state/workspace";
import {
  holdLaunchSplashForHomeRows,
  settleLaunchSplashHomeRows,
} from "../home/home-launch-splash";
import { ThreadUndoNotice } from "../home/ThreadUndoNotice";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { openSettings } from "../settings/settings-navigation";
import { NeedsYouList, partitionNeedsYouQueue } from "./NeedsYouList";
import { bumpNeedsYouSnoozeClock, openNeedsYouEntry, useNeedsYouQueue } from "./needs-you-state";

/**
 * The phone's home tab: every thread waiting on the user, oldest first. Opening one starts Next,
 * so finishing it moves on to the next one.
 */
export function NeedsYouScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const queue = useNeedsYouQueue();
  const workspace = useWorkspaceTabs();
  const bottomClearance = workspace?.bottomClearance ?? 0;
  const reselectRevision = workspace?.reselectRevision ?? 0;
  const selectedTab = workspace?.state.selectedTab;
  const settingsOpen = workspace?.settingsOpen ?? false;
  const { environments, state: workspaceState } = useWorkspaceState();
  const retryNow = useAtomCommand(environmentCatalog.retryNow, { reportFailure: false });
  const shellCachesRead = useAtomValue(shellCachesReadAtom);
  const tabActive = use(NativeWorkspaceTabActivityContext)?.active ?? true;
  const scrollRef = useRef<ScrollViewInstance>(null);
  const lastReselectRef = useRef(reselectRevision);
  const [refreshing, setRefreshing] = useState(false);
  const [laidOutAfterCache, setLaidOutAfterCache] = useState(false);

  const shouldHoldSplash = tabActive && !laidOutAfterCache;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- holds the native launch splash until NeedsYouScreen lays out after cached shells are readable
  useLayoutEffect(() => {
    return shouldHoldSplash ? holdLaunchSplashForHomeRows() : undefined;
  }, [shouldHoldSplash]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls to the top with selection haptic when the user taps the active Needs you tab
  useEffect(() => {
    if (reselectRevision === lastReselectRef.current) return;
    lastReselectRef.current = reselectRevision;
    if (selectedTab !== "needsYou" || settingsOpen) return;
    scrollRef.current?.scrollTo({ y: 0, animated: true });
    void Haptics.selectionAsync();
  }, [reselectRevision, selectedTab, settingsOpen]);

  const handleRefresh = async () => {
    if (refreshing) return;
    setRefreshing(true);
    bumpNeedsYouSnoozeClock();
    const toRetry = environments.filter(
      (environment) => environment.isEnabled && environment.connectionState !== "connected",
    );
    await Promise.all([
      ...toRetry.map((environment) => retryNow(environment.environmentId)),
      new Promise<void>((resolve) => setTimeout(resolve, 400)),
    ]);
    setRefreshing(false);
  };

  const { blocking, completions } = partitionNeedsYouQueue(queue);
  const oldestEntry = blocking[0] ?? completions[0] ?? null;

  const isSyncingOrConnecting =
    workspaceState.isLoadingConnections ||
    workspaceState.hasConnectingEnvironment ||
    workspaceState.hasPendingShellSnapshot ||
    workspaceState.hasSyncingConnectedEnvironment;
  const isOfflineOrDisconnected =
    workspaceState.networkStatus === "offline" || !workspaceState.hasReadyEnvironment;

  const emptyContent = isSyncingOrConnecting ? (
    <View className="items-center px-8 py-12">
      <AppActivityIndicator />
      <Text textRole="title" className="mt-4 text-center font-t3-bold text-foreground">
        {workspaceState.hasConnectingEnvironment ? gt("Reconnecting…") : gt("Syncing…")}
      </Text>
      <Text
        textRole="body"
        className="mt-2 text-center font-sans leading-normal text-foreground-muted"
      >
        {gt("Checking threads across your environments.")}
      </Text>
    </View>
  ) : isOfflineOrDisconnected ? (
    !workspaceState.hasConnections ? (
      <EmptyState
        variant="plain"
        title={gt("No environments connected")}
        detail={gt("Add an environment to see threads waiting on you.")}
        actionLabel={gt("Add environment")}
        onAction={() => openSettings(navigation, "SettingsEnvironmentNew")}
      />
    ) : (
      <EmptyState
        variant="plain"
        title={
          workspaceState.networkStatus === "offline" ? gt("You are offline") : gt("Not connected")
        }
        detail={workspaceState.connectionError ?? gt("Reconnect to see threads waiting on you.")}
        actionLabel={gt("Environments")}
        onAction={() => openSettings(navigation, "SettingsEnvironments")}
      />
    )
  ) : (
    <EmptyState
      variant="plain"
      title={gt("Nothing needs you")}
      detail={gt("Threads that wait on an approval, an answer or a restart show up here.")}
    />
  );

  return (
    <>
      <NativeStackScreenOptions options={{ headerSearchBarOptions: undefined }} />
      <ScreenScrollView
        ref={scrollRef}
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ paddingBottom: bottomClearance + 16 }}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={() => void handleRefresh()} />
        }
      >
        <View
          key={shellCachesRead ? "cached" : "pending"}
          onLayout={() => {
            if (shellCachesRead && !laidOutAfterCache) {
              setLaidOutAfterCache(true);
              settleLaunchSplashHomeRows();
            }
          }}
        >
          {queue.length === 0 ? (
            emptyContent
          ) : (
            <>
              <View className="flex-row items-center justify-between gap-3 px-5 pb-1 pt-2">
                <Text className="min-w-0 shrink text-xs text-foreground-muted" numberOfLines={1}>
                  {gt(
                    "{count, plural, one {# thread waits on you} other {# threads wait on you}}, oldest first",
                    { count: queue.length },
                  )}
                </Text>
                {oldestEntry !== null ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={gt("Open oldest thread waiting on you")}
                    hitSlop={8}
                    className="flex-row items-center gap-1 rounded-full bg-subtle px-2.5 py-1 active:opacity-60"
                    onPress={() => {
                      void Haptics.selectionAsync();
                      openNeedsYouEntry(oldestEntry);
                    }}
                  >
                    <Text className="font-t3-medium text-xs text-foreground">
                      {gt("Open oldest")}
                    </Text>
                    <SymbolView
                      name="chevron.right"
                      size={11}
                      tintColorClassName="accent-foreground-muted"
                    />
                  </Pressable>
                ) : null}
              </View>
              <NeedsYouList queue={queue} onOpen={openNeedsYouEntry} />
            </>
          )}
        </View>
      </ScreenScrollView>
      <ThreadUndoNotice visible />
    </>
  );
}
