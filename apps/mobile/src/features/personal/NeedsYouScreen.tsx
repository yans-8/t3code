import { useAtomValue } from "@effect/atom-react";
import { useNavigation } from "@react-navigation/native";
import * as Haptics from "../../lib/appHaptics";
import { useGT } from "gt-react-native";
import { use, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type ScrollViewInstance, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { EmptyState } from "../../components/ui/EmptyState";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useThreadShells } from "../../state/entities";
import { composerDraftsAtom } from "../../state/use-composer-drafts";
import { shellSnapshotTimeAtom } from "../../connection/shell-snapshot-time";
import type { WorkspaceEnvironment } from "../../state/workspaceModel";
import { Button } from "../../components/ui/Button";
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
import { NeedsYouList } from "./NeedsYouList";
import {
  bumpNeedsYouSnoozeClock,
  openNeedsYouEntry,
  openThreadDetail,
  useNeedsYouQueue,
} from "./needs-you-state";

function HostAvailability({ host }: { readonly host: WorkspaceEnvironment }) {
  const gt = useGT();
  const snapshot = useAtomValue(shellSnapshotTimeAtom(host.environmentId));
  const drafts = useAtomValue(composerDraftsAtom);
  const saved = useThreadShells().filter((shell) => {
    if (shell.environmentId !== host.environmentId) return false;
    const draft = drafts[scopedThreadKey(scopeThreadRef(host.environmentId, shell.id))];
    return draft && (draft.text.trim() || draft.attachments.length);
  });
  const retry = useAtomCommand(environmentCatalog.retryNow, { reportFailure: false });
  const state =
    host.connectionState === "connected"
      ? gt("Syncing…")
      : host.connectionState === "connecting" || host.connectionState === "reconnecting"
        ? gt("Reconnecting…")
        : gt("Not connected");
  return (
    <View className="gap-1">
      <Text textRole="footnote" className="text-foreground">
        {host.environmentLabel} · {state}
      </Text>
      {snapshot !== null ? (
        <Text textRole="footnote">
          {gt("Last snapshot {time}", { time: new Date(snapshot).toLocaleString() })}
        </Text>
      ) : null}
      {host.connectionState !== "connected" ? (
        <Button
          label={gt("Retry {environment}", { environment: host.environmentLabel })}
          onPress={() => void retry(host.environmentId)}
        />
      ) : null}
      {saved.map((shell) => (
        <Button
          key={shell.id}
          label={gt("Open saved draft · {thread}", { thread: shell.title })}
          onPress={() => openThreadDetail(scopeThreadRef(host.environmentId, shell.id))}
        />
      ))}
    </View>
  );
}

/**
 * The phone's home tab: every thread waiting on the user, oldest first. Opening one starts Next,
 * so finishing it moves on to the next one.
 */
export function NeedsYouScreen() {
  const gt = useGT();
  const navigation = useNavigation();
  const queue = useNeedsYouQueue();
  const contentTopInset = useContentTopInset();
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
    scrollRef.current?.scrollTo({ y: -contentTopInset, animated: true });
    void Haptics.selectionAsync();
  }, [contentTopInset, reselectRevision, selectedTab, settingsOpen]);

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

  const isSyncingOrConnecting =
    workspaceState.isLoadingConnections ||
    workspaceState.hasConnectingEnvironment ||
    workspaceState.hasPendingShellSnapshot ||
    workspaceState.hasSyncingConnectedEnvironment;
  const isOfflineOrDisconnected =
    workspaceState.networkStatus === "offline" || !workspaceState.hasReadyEnvironment;

  const pendingHosts = environments.filter(
    (host) => host.isEnabled && host.connectionState !== "connected",
  );
  const showStatus =
    isSyncingOrConnecting || pendingHosts.length > 0 || workspaceState.networkStatus === "offline";
  const availability = showStatus ? (
    <View className="gap-2 px-5 py-3">
      {(pendingHosts.length ? pendingHosts : environments.filter((host) => host.isEnabled)).map(
        (host) => (
          <HostAvailability key={host.environmentId} host={host} />
        ),
      )}
      {environments.length === 0 && isSyncingOrConnecting ? (
        <Text textRole="footnote">{gt("Loading environments…")}</Text>
      ) : null}
      <Button
        label={gt("Open saved threads and drafts")}
        tone="secondary"
        onPress={() => workspace?.dispatch({ type: "select", tab: "threads" })}
      />
    </View>
  ) : null;
  const emptyContent =
    isOfflineOrDisconnected && !workspaceState.isLoadingConnections ? (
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
    ) : isSyncingOrConnecting ? (
      <AppActivityIndicator />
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
        contentInsetAdjustmentBehavior="never"
        contentInset={{ top: contentTopInset }}
        contentOffset={{ x: 0, y: -contentTopInset }}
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
          {availability}
          {queue.length === 0 ? emptyContent : null}
          <NeedsYouList queue={queue} onOpen={openNeedsYouEntry} />
        </View>
      </ScreenScrollView>
      <ThreadUndoNotice visible />
    </>
  );
}
