import { useAtomValue } from "@effect/atom-react";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { useNavigation } from "@react-navigation/native";
import * as Haptics from "../../lib/appHaptics";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages, plural, part } from "gt-react-native";
import { use, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Pressable, type ScrollViewInstance, View } from "react-native";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { EmptyState } from "../../components/ui/EmptyState";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { ScreenScrollView } from "../../components/ui/ScreenScrollView";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { environmentThreadShells } from "../../state/threads";
import { composerDraftsAtom } from "../../state/use-composer-drafts";
import { shellSnapshotTimeAtom } from "../../connection/shell-snapshot-time";
import type { WorkspaceEnvironment } from "../../state/workspaceModel";
import { Button } from "../../components/ui/Button";
import { environmentCatalog } from "../../connection/catalog";
import { NativeStackScreenOptions } from "../../native/StackHeader";
import { NativeWorkspaceTabActivityContext } from "../../native/v5-workspace-context";
import { shellCachesReadAtom } from "../../state/shell";
import { useAtomCommand } from "../../state/use-atom-command";
import { workspaceConnections, workspaceStateAtom } from "../../state/workspace";
import {
  holdLaunchSplashForHomeRows,
  settleLaunchSplashHomeRows,
} from "../home/home-launch-splash";
import { useAtomValueWhileVisible, useHomeRouteVisible } from "../home/home-route-visibility";
import { ThreadUndoNotice } from "../home/ThreadUndoNotice";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { openSettings } from "../settings/settings-navigation";
import { distinguishHost } from "../connection/environmentStatusText";
import { workspaceConnectionStatusPresentation } from "../home/workspace-connection-status";
import { NeedsYouAllClear } from "./NeedsYouAllClear";
import { NeedsYouList } from "./NeedsYouList";
import { NeedsYouUsageResets } from "./NeedsYouUsageResets";
import {
  bumpNeedsYouSnoozeClock,
  needsYouQueueAtom,
  openNeedsYouEntry,
  openThreadDetail,
} from "./needs-you-state";

function HostAvailability({
  host,
  label,
}: {
  readonly host: WorkspaceEnvironment;
  readonly label: string;
}) {
  const gt = useGT();
  const snapshot = useAtomValue(shellSnapshotTimeAtom(host.environmentId));
  const retry = useAtomCommand(environmentCatalog.retryNow, { reportFailure: false });
  const [retryState, setRetryState] = useState<"idle" | "requesting" | "requested" | "failed">(
    "idle",
  );
  async function handleRetry() {
    setRetryState("requesting");
    const result = await retry(host.environmentId);
    setRetryState(AsyncResult.isFailure(result) ? "failed" : "requested");
  }
  const state =
    host.connectionState === "connected"
      ? gt`Syncing…`
      : host.connectionState === "connecting" || host.connectionState === "reconnecting"
        ? gt`Reconnecting…`
        : gt`Not connected`;
  return (
    <View className="gap-1">
      <Text textRole="footnote" className="text-foreground">
        {label} · {state}
      </Text>
      {snapshot !== null ? (
        <Text textRole="footnote">
          {gt`Last snapshot ${{ time: new Date(snapshot).toLocaleString() }}`}
        </Text>
      ) : null}
      {host.connectionState !== "connected" ? (
        <Button
          label={gt`Retry`}
          accessibilityLabel={gt`Retry ${{ environment: label }}`}
          loading={retryState === "requesting"}
          onPress={() => void handleRetry()}
        />
      ) : null}
      {retryState === "requested" || retryState === "failed" ? (
        <Text accessibilityRole="alert" textRole="footnote">
          {retryState === "requested" ? gt`Retry requested.` : gt`Could not retry. Try again.`}
        </Text>
      ) : null}
    </View>
  );
}

function OfflineDrafts({
  hosts,
  visible,
}: {
  readonly hosts: ReadonlyArray<WorkspaceEnvironment>;
  readonly visible: boolean;
}) {
  const gt = useGT();
  const drafts = useAtomValueWhileVisible(composerDraftsAtom, visible);
  const shells = useAtomValueWhileVisible(environmentThreadShells.quietThreadShellsAtom, visible);
  const hostIds = new Set(hosts.map((host) => host.environmentId));
  const saved = shells.filter((shell) => {
    if (!hostIds.has(shell.environmentId)) return false;
    const draft = drafts[scopedThreadKey(scopeThreadRef(shell.environmentId, shell.id))];
    return draft && (draft.text.trim() || draft.attachments.length);
  });
  if (!saved.length) return null;
  return (
    <View className="gap-1 px-5 py-2">
      {saved.map((shell) => {
        const ref = scopeThreadRef(shell.environmentId, shell.id);
        return (
          <Button
            key={scopedThreadKey(ref)}
            label={gt`Open saved draft · ${{ thread: shell.title }}`}
            onPress={() => openThreadDetail(ref)}
          />
        );
      })}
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
  const visible = useHomeRouteVisible();
  const queue = useAtomValueWhileVisible(needsYouQueueAtom, visible);
  const m = useMessages();
  const [showHosts, setShowHosts] = useState(false);
  const contentTopInset = useContentTopInset();
  const workspace = useWorkspaceTabs();
  const bottomClearance = workspace?.bottomClearance ?? 0;
  // The machine load pill reports how far above the bottom the list must end to stay clear of it.
  const [noticeClearance, setNoticeClearance] = useState(0);
  const reselectRevision = workspace?.reselectRevision ?? 0;
  const selectedTab = workspace?.state.selectedTab;
  const settingsOpen = workspace?.settingsOpen ?? false;
  const environments = useAtomValueWhileVisible(workspaceConnections.environmentsAtom, visible);
  const workspaceState = useAtomValueWhileVisible(workspaceStateAtom, visible);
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
  const statusHosts = pendingHosts.length
    ? pendingHosts
    : environments.filter((host) => host.isEnabled);
  const availability =
    showStatus && statusHosts.length > 0 ? (
      <View className="px-5">
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: showHosts }}
          className="min-h-11 flex-row items-center justify-between gap-2"
          onPress={() => setShowHosts((open) => !open)}
        >
          <Text className="min-w-0 shrink text-sm font-t3-semibold text-foreground-muted">
            {workspaceConnectionStatusPresentation(workspaceState, m)?.label ??
              (pendingHosts.length
                ? gt`${plural({ count: pendingHosts.length }, { one: part`${{ count: pendingHosts.length }} environment disconnected`, other: part`${{ count: pendingHosts.length }} environments disconnected` })}`
                : gt`Syncing…`)}
          </Text>
          <SymbolView
            name={showHosts ? "chevron.up" : "chevron.down"}
            size={14}
            tintColorClassName="accent-icon-muted"
          />
        </Pressable>
        {showHosts ? (
          <View className="gap-3 pb-3">
            {statusHosts.map((host) => (
              <HostAvailability
                key={host.environmentId}
                host={host}
                label={distinguishHost(host, environments)}
              />
            ))}
            <Button
              label={gt`Environments`}
              onPress={() => openSettings(navigation, "SettingsEnvironments")}
            />
            {isOfflineOrDisconnected ? (
              <Button
                label={gt`Subway Mode`}
                onPress={() => openSettings(navigation, "SettingsClientStorage")}
              />
            ) : null}
          </View>
        ) : null}
      </View>
    ) : null;
  const emptyContent =
    isOfflineOrDisconnected && !workspaceState.isLoadingConnections ? (
      !workspaceState.hasConnections ? (
        <EmptyState
          variant="plain"
          title={gt`No environments connected`}
          detail={gt`Add an environment to see threads waiting on you.`}
          actionLabel={gt`Add environment`}
          onAction={() => openSettings(navigation, "SettingsEnvironmentNew")}
        />
      ) : (
        <EmptyState
          variant="plain"
          title={
            workspaceState.networkStatus === "offline" ? gt`You are offline` : gt`Not connected`
          }
          detail={workspaceState.connectionError ?? gt`Reconnect to see threads waiting on you.`}
          actionLabel={gt`Environments`}
          onAction={() => openSettings(navigation, "SettingsEnvironments")}
        />
      )
    ) : isSyncingOrConnecting ? (
      <AppActivityIndicator />
    ) : (
      <NeedsYouAllClear />
    );

  return (
    <>
      <NativeStackScreenOptions options={{ headerSearchBarOptions: undefined }} />
      <ScreenScrollView
        ref={scrollRef}
        contentInsetAdjustmentBehavior="never"
        contentInset={{ top: contentTopInset }}
        contentOffset={{ x: 0, y: -contentTopInset }}
        contentContainerStyle={{ paddingBottom: Math.max(noticeClearance, bottomClearance + 16) }}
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
          <NeedsYouUsageResets visible={visible} />
          <NeedsYouList queue={queue} onOpen={openNeedsYouEntry} visible={visible} />
          {showStatus && statusHosts.length > 0 ? (
            <>
              <OfflineDrafts hosts={statusHosts} visible={visible} />
              <View className="px-5 py-2">
                <Button
                  label={gt`Open saved threads and drafts`}
                  onPress={() => workspace?.dispatch({ type: "select", tab: "threads" })}
                />
              </View>
            </>
          ) : null}
          {queue.length === 0 ? emptyContent : null}
        </View>
      </ScreenScrollView>
      <ThreadUndoNotice
        visible={visible}
        onOpenThread={(target) =>
          openThreadDetail(
            scopeThreadRef(
              EnvironmentId.make(target.environmentId),
              ThreadId.make(target.threadId),
            ),
          )
        }
        onClearanceChange={setNoticeClearance}
      />
    </>
  );
}
