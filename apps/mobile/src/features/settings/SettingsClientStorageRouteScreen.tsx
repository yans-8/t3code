import { T, useGT } from "gt-react-native";
import * as Dialog from "../../components/ui/Dialog";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { useAtomSet, useAtomValue } from "@effect/atom-react";
import { type EnvironmentMachineKind, resolveEnvironmentMachineKind } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useMemo } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ENVIRONMENT_MACHINE_SYMBOLS } from "../../components/EnvironmentMachineSymbol";
import {
  clearClientCacheAtom,
  clientCacheSummaryAtom,
  type EnvironmentClientCacheSummary,
} from "../../state/client-cache-state";
import { useServerConfigs } from "../../state/entities";
import {
  decodeOfflineSyncSummary,
  downloadOfflineThreadsAtom,
  LAST_OFFLINE_SYNC_KEY,
} from "../../state/offline-thread-download";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { useSavedRemoteConnections } from "../../state/use-remote-environment-registry";
import { ListActionRow as SettingsActionRow } from "../../components/ui/ListActionRow";
import { SettingsSection } from "./components/SettingsSection";
import { SettingsSwitchRow } from "./components/SettingsSwitchRow";
import { SettingsScreen } from "./components/SettingsScreen";
import { formatBytes } from "../../lib/formatBytes";
import { useStoredValue } from "../threads/personal/deviceMarks";

const syncTimeFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

export function SettingsClientStorageRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const summaryResult = useAtomValue(clientCacheSummaryAtom);
  const clearResult = useAtomValue(clearClientCacheAtom);
  const clearCache = useAtomSet(clearClientCacheAtom);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const savePreferences = useAtomCommand(saveMobilePreferences);
  const downloadResult = useAtomValue(downloadOfflineThreadsAtom);
  const downloadOfflineThreads = useAtomSet(downloadOfflineThreadsAtom);
  const connected = useAtomValue(connectedEnvironmentIdsAtom).length > 0;
  const downloading = downloadResult.waiting;
  const lastSync = useStoredValue(LAST_OFFLINE_SYNC_KEY, decodeOfflineSyncSummary, null);
  const { savedConnectionsById } = useSavedRemoteConnections();
  const serverConfigs = useServerConfigs();
  const isClearing = clearResult.waiting;
  const summary = AsyncResult.isSuccess(summaryResult) ? summaryResult.value : null;
  const environmentSummaries = useMemo(
    () =>
      [...(summary?.environments ?? [])].sort((left, right) => {
        const leftLabel = savedConnectionsById[left.environmentId]?.environmentLabel ?? "";
        const rightLabel = savedConnectionsById[right.environmentId]?.environmentLabel ?? "";
        return leftLabel.localeCompare(rightLabel);
      }),
    [savedConnectionsById, summary?.environments],
  );

  const confirmClearEnvironment = (environment: EnvironmentClientCacheSummary) => {
    const label =
      savedConnectionsById[environment.environmentId]?.environmentLabel ??
      environment.environmentId;
    Dialog.confirm({
      title: gt("Clear cache for {environment}?", { environment: label }),
      message: gt(
        "This removes offline threads, server metadata, and cached branches for this environment. The saved connection and credentials stay intact.",
      ),
      confirmText: gt("Clear Cache"),
      destructive: true,
      onConfirm: () =>
        clearCache({ type: "environment", environmentId: environment.environmentId }),
    });
  };

  const confirmClearAll = () => {
    Dialog.confirm({
      title: gt("Clear all client caches?"),
      message: gt(
        "This removes offline data for every environment. Connections, credentials, account data, and app preferences stay intact.",
      ),
      confirmText: gt("Clear All Caches"),
      destructive: true,
      onConfirm: () => clearCache({ type: "all" }),
    });
  };

  return (
    <SettingsScreen title={gt("Client Storage")}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection title={gt("Subway Mode")}>
          {lastSync ? (
            <View className="gap-1 border-b border-border-subtle px-4 py-3">
              <Text className="text-sm font-medium text-foreground">
                {gt("Last sync · {date}", { date: syncTimeFormat.format(lastSync.completedAt) })}
              </Text>
              <Text className="text-sm text-foreground-muted">
                {gt("{updated} updated · {ready} ready for offline use · {missing} unavailable", {
                  updated: lastSync.updated,
                  ready: lastSync.ready,
                  missing: lastSync.missing,
                })}
              </Text>
              {lastSync.unavailableEnvironments > 0 ? (
                <Text className="text-sm text-foreground-muted">
                  {gt("Some environments could not be downloaded.")}
                </Text>
              ) : null}
            </View>
          ) : null}
          <SettingsActionRow
            icon="clock"
            label={gt("Download last 3 hours")}
            description={gt("Save recent messages from threads updated in the last 3 hours.")}
            disabled={!connected || isClearing || downloading}
            onPress={() => downloadOfflineThreads({ scope: "last-3-hours" })}
          />
          <SettingsActionRow
            icon="clock"
            label={gt("Download recent threads")}
            description={gt("Save recent messages from threads updated in the last 7 days.")}
            disabled={!connected || isClearing || downloading}
            onPress={() => downloadOfflineThreads({ scope: "recent" })}
          />
          <SettingsActionRow
            icon="arrow.down.circle"
            label={gt("Download all threads")}
            description={gt("Save recent messages in each thread, including archived threads.")}
            disabled={!connected || isClearing || downloading}
            onPress={() => downloadOfflineThreads({ scope: "all" })}
          />
          {downloading ? (
            <Text className="px-4 pb-3 text-sm text-foreground-muted">{gt("Downloading…")}</Text>
          ) : AsyncResult.isFailure(downloadResult) ? (
            <Text className="px-4 pb-3 text-sm text-danger-foreground">
              {gt("Could not finish downloading threads. Try again while connected.")}
            </Text>
          ) : null}
        </SettingsSection>
        <SettingsSection title={gt("Offline threads")}>
          <SettingsSwitchRow
            icon="wifi"
            tapRow
            label={gt("Auto-refresh on Wi-Fi")}
            subtitle={gt(
              "Updates offline threads while the app is open on Wi-Fi. Manual downloads also work over cellular.",
            )}
            disabled={!AsyncResult.isSuccess(preferences)}
            value={
              AsyncResult.isSuccess(preferences) &&
              preferences.value.refreshOfflineThreadsOnWifi === true
            }
            onValueChange={(value) => {
              void savePreferences({ refreshOfflineThreadsOnWifi: value });
            }}
          />
        </SettingsSection>
        <SettingsSection title={gt("Environment caches")}>
          {AsyncResult.isFailure(summaryResult) ? (
            <View className="items-center gap-2 px-6 py-8">
              <SymbolView
                name="exclamationmark.triangle"
                size={28}
                tintColorClassName="accent-danger-foreground"
                type="monochrome"
                weight="regular"
              />
              <Text className="text-center text-base text-foreground">
                <T>Storage unavailable</T>
              </Text>
              <Text className="text-center text-sm text-foreground-muted">
                <T>Restart the app and try again.</T>
              </Text>
            </View>
          ) : !summary ? (
            <View className="items-center gap-3 px-6 py-8">
              <AppActivityIndicator />
              <Text className="text-center text-sm text-foreground-muted">
                <T>Inspecting cached data…</T>
              </Text>
            </View>
          ) : environmentSummaries.length > 0 ? (
            environmentSummaries.map((environment, index) => (
              <CacheEnvironmentRow
                key={environment.environmentId}
                environment={environment}
                environmentLabel={
                  savedConnectionsById[environment.environmentId]?.environmentLabel ??
                  environment.environmentId
                }
                machine={resolveEnvironmentMachineKind(
                  serverConfigs.get(environment.environmentId) ?? null,
                )}
                disabled={isClearing || downloading}
                first={index === 0}
                onClear={() => confirmClearEnvironment(environment)}
              />
            ))
          ) : (
            <View className="items-center gap-2 px-6 py-8">
              <SymbolView
                name="checkmark.circle"
                size={28}
                tintColorClassName="accent-icon"
                type="monochrome"
                weight="regular"
              />
              <Text className="text-center text-base text-foreground">
                <T>No cached data</T>
              </Text>
              <Text className="text-center text-sm text-foreground-muted">
                <T>Offline cache records will appear here after environments are used.</T>
              </Text>
            </View>
          )}
        </SettingsSection>

        <View className="gap-3">
          <SettingsSection title={gt("Actions")}>
            <SettingsActionRow
              icon="trash"
              label={
                summary
                  ? gt("Clear {size}", { size: formatBytes(summary.payloadBytes) })
                  : gt("Clear caches")
              }
              tone="danger"
              disabled={isClearing || downloading || !summary || summary.recordCount === 0}
              loading={isClearing}
              onPress={confirmClearAll}
            />
          </SettingsSection>
          <Text className="px-2 text-sm leading-normal text-foreground-muted">
            <T>
              Clearing caches never removes environment connections, credentials, account data, or
              appearance preferences.
            </T>
          </Text>
          {AsyncResult.isFailure(summaryResult) || AsyncResult.isFailure(clearResult) ? (
            <Text selectable className="px-2 text-sm text-danger-foreground">
              <T>Client storage is temporarily unavailable. Try again after restarting the app.</T>
            </Text>
          ) : null}
        </View>
      </ScrollView>
    </SettingsScreen>
  );
}

function CacheEnvironmentRow(props: {
  readonly environment: EnvironmentClientCacheSummary;
  readonly environmentLabel: string;
  readonly machine: EnvironmentMachineKind;
  readonly disabled: boolean;
  readonly first: boolean;
  readonly onClear: () => void;
}) {
  const gt = useGT();
  return (
    <View className={props.first ? undefined : "border-t border-border"}>
      <SettingsActionRow
        icon={ENVIRONMENT_MACHINE_SYMBOLS[props.machine]}
        label={props.environmentLabel}
        description={gt("Clear {size} of cached data", {
          size: formatBytes(props.environment.payloadBytes),
        })}
        tone="danger"
        disabled={props.disabled}
        onPress={props.onClear}
      />
    </View>
  );
}
