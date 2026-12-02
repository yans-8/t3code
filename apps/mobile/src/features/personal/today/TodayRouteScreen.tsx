import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useIsFocused, useRoute } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useCallback, useEffect, useRef, useState } from "react";
import { type ScrollViewInstance, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { RefreshControl } from "../../../components/ui/RefreshControl";
import { ScreenScrollView as ScrollView } from "../../../components/ui/ScreenScrollView";
import { Toast } from "../../../components/ui/Toast";
import { useContentTopInset } from "../../../components/ui/useBarInset";
import { useNowMinuteMs } from "../../../lib/clock";
import { useProjects } from "../../../state/entities";
import { steadyNavigationThreadShellsAtom } from "../../../state/threads";
import { useAtomValueWhileVisible, useHomeRouteVisible } from "../../home/home-route-visibility";
import { useThreadListActions } from "../../home/useThreadListActions";
import { useOpenWorkspaceDetail } from "../../layout/useOpenWorkspaceDetail";
import { useSelectWorkspaceTab } from "../../layout/workspace/useSelectWorkspaceTab";
import { useWorkspaceTabs } from "../../layout/workspace/WorkspaceTabsContext";
import { SettingsScreen } from "../../settings/components/SettingsScreen";
import { usePersonalClientSettings } from "../personalSettings";
import { TodayEndOfDaySection } from "./TodayEndOfDaySection";
import { TodayRecordingsSection } from "./TodayRecordingsSection";
import { TodayTidySection } from "./TodayTidySection";
import type { TodayToast } from "./today.logic";

const TOAST_DURATION_MS = 5_000;

interface ActiveTodayToast {
  readonly id: number;
  readonly toast: TodayToast;
}

export function TodayRouteScreen() {
  const gt = useGT();
  // A tab root has nothing to go back to; opened from Settings, it does.
  const route = useRoute();
  const isTabRoot = route.name !== "SettingsToday";
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  const workspace = useWorkspaceTabs();
  const reselectRevision = workspace?.reselectRevision;
  const canReselect =
    isTabRoot && workspace?.state.selectedTab === "today" && !workspace.settingsOpen;
  const homeVisible = useHomeRouteVisible();
  const routeFocused = useIsFocused();
  const visible = isTabRoot ? homeVisible : routeFocused;
  const nowMs = useNowMinuteMs(visible);
  const { dayStartHour } = usePersonalClientSettings();
  const projects = useProjects();
  const threads: ReadonlyArray<EnvironmentThreadShell> = useAtomValueWhileVisible(
    steadyNavigationThreadShellsAtom,
    visible,
  );
  const openDetail = useOpenWorkspaceDetail();
  const selectTab = useSelectWorkspaceTab();
  const { archiveThread } = useThreadListActions();

  const scrollRef = useRef<ScrollViewInstance>(null);
  const lastReselectRef = useRef(reselectRevision);
  const recordingsRefreshRef = useRef<(() => Promise<void>) | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [activeToast, setActiveToast] = useState<ActiveTodayToast | null>(null);
  const nextToastId = useRef(0);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- scrolls Today back to top when the user re-taps the active tab
  useEffect(() => {
    if (reselectRevision === undefined || reselectRevision === lastReselectRef.current) return;
    lastReselectRef.current = reselectRevision;
    if (!canReselect) return;
    scrollRef.current?.scrollTo({ y: -contentTopInset, animated: true });
  }, [canReselect, contentTopInset, reselectRevision]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-dismisses the floating Undo/result toast after 5 seconds
  useEffect(() => {
    if (activeToast === null) return;
    const timer = setTimeout(
      () => setActiveToast((current) => (current?.id === activeToast.id ? null : current)),
      TOAST_DURATION_MS,
    );
    return () => clearTimeout(timer);
  }, [activeToast]);

  const showToast = useCallback((toast: TodayToast) => {
    nextToastId.current += 1;
    setActiveToast({ id: nextToastId.current, toast });
  }, []);

  const handleRefresh = useCallback(async () => {
    setRefreshing(true);
    await Promise.resolve()
      .then(() => recordingsRefreshRef.current?.())
      .finally(() => setRefreshing(false));
  }, []);

  const openThread = (environmentId: string, threadId: string) =>
    openDetail({ name: "Thread", params: { environmentId, threadId } });

  const bottomClearance = Math.max(insets.bottom, workspace?.bottomClearance ?? 0);

  return (
    <SettingsScreen
      title={gt("Today")}
      workspaceRoot={isTabRoot}
      actions={
        isTabRoot
          ? [
              {
                accessibilityLabel: gt("Settings"),
                icon: "gearshape",
                onPress: () => selectTab("settings"),
              },
            ]
          : undefined
      }
    >
      <TodayTidySection
        threads={threads}
        projects={projects}
        nowMs={nowMs}
        onOpenThread={openThread}
        onToast={showToast}
        renderLayout={(tidy, footer) => (
          <View className="flex-1">
            <View className="flex-1">
              <ScrollView
                ref={scrollRef}
                contentInsetAdjustmentBehavior={isTabRoot ? "never" : "automatic"}
                contentInset={isTabRoot ? { top: contentTopInset } : undefined}
                contentOffset={isTabRoot ? { x: 0, y: -contentTopInset } : undefined}
                showsVerticalScrollIndicator={false}
                className="flex-1"
                contentContainerClassName="gap-6 px-5 pt-4"
                contentContainerStyle={{
                  paddingBottom: footer ? 18 : Math.max(bottomClearance, 18) + 18,
                }}
                refreshControl={
                  <RefreshControl refreshing={refreshing} onRefresh={() => void handleRefresh()} />
                }
              >
                <TodayRecordingsSection
                  threads={threads}
                  nowMs={nowMs}
                  onOpenThread={openThread}
                  onArchiveThread={archiveThread}
                  onToast={showToast}
                  onRegisterRefresh={(fn) => {
                    recordingsRefreshRef.current = fn;
                  }}
                />
                {tidy}
                <TodayEndOfDaySection
                  threads={threads}
                  projects={projects}
                  nowMs={nowMs}
                  dayStartHour={dayStartHour}
                  onOpenThread={openThread}
                />
                {isTabRoot ? (
                  <ListSection>
                    <ListRow
                      icon="gearshape"
                      label={gt("Settings")}
                      onPress={() => selectTab("settings")}
                    />
                  </ListSection>
                ) : null}
              </ScrollView>
              {activeToast === null ? null : (
                <View
                  className="absolute left-4 right-4 z-[100]"
                  style={{ bottom: footer ? 12 : bottomClearance + 12 }}
                  pointerEvents="box-none"
                >
                  <Toast
                    key={activeToast.id}
                    message={activeToast.toast.message}
                    tone={activeToast.toast.tone}
                    {...(activeToast.toast.action
                      ? {
                          action: {
                            label: activeToast.toast.action.label,
                            onPress: () => {
                              const action = activeToast.toast.action;
                              setActiveToast(null);
                              action?.onPress();
                            },
                          },
                        }
                      : {})}
                    dismissMode="swipe"
                    onDismiss={() =>
                      setActiveToast((current) => (current?.id === activeToast.id ? null : current))
                    }
                  />
                </View>
              )}
            </View>
            {footer ? (
              <View
                className="border-t border-border-subtle bg-screen px-5 pt-2"
                style={{ paddingBottom: bottomClearance + 8 }}
              >
                {footer}
              </View>
            ) : null}
          </View>
        )}
      />
    </SettingsScreen>
  );
}
