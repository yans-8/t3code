import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { useRoute } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { ScreenScrollView as ScrollView } from "../../../components/ui/ScreenScrollView";
import { useNowMinuteMs } from "../../../lib/clock";
import { useProjects } from "../../../state/entities";
import { steadyNavigationThreadShellsAtom } from "../../../state/threads";
import { useThreadListActions } from "../../home/useThreadListActions";
import { useSelectWorkspaceDetail } from "../../layout/workspace/useSelectWorkspaceDetail";
import { useSelectWorkspaceTab } from "../../layout/workspace/useSelectWorkspaceTab";
import { SettingsScreen } from "../../settings/components/SettingsScreen";
import { startDesktopClientSettingsCopy, usePersonalClientSettings } from "../personalSettings";
import { TodayEndOfDaySection } from "./TodayEndOfDaySection";
import { TodayRecordingsSection } from "./TodayRecordingsSection";
import { TodayTidySection } from "./TodayTidySection";

/**
 * The low-frequency things: what today held, calls waiting for a follow-up, tidying old
 * threads, and Settings. Everything here reads the thread list the app already holds.
 */
export function TodayRouteScreen() {
  const gt = useGT();
  // A tab root has nothing to go back to; opened from Settings, it does.
  const route = useRoute();
  const insets = useSafeAreaInsets();
  const nowMs = useNowMinuteMs();
  const { dayStartHour } = usePersonalClientSettings();
  const projects = useProjects();
  const threads: ReadonlyArray<EnvironmentThreadShell> = useAtomValue(
    steadyNavigationThreadShellsAtom,
  );
  const selectDetail = useSelectWorkspaceDetail();
  const selectTab = useSelectWorkspaceTab();
  const { archiveThread } = useThreadListActions();

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- copies the desktop app's menu order and day start once, when its host first connects; idempotent across mounts
  useEffect(() => startDesktopClientSettingsCopy(), []);

  const openThread = (environmentId: string, threadId: string) =>
    selectDetail({ name: "Thread", params: { environmentId, threadId } });

  return (
    <SettingsScreen title={gt("Today")} workspaceRoot={route.name !== "SettingsToday"}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <TodayEndOfDaySection
          threads={threads}
          projects={projects}
          nowMs={nowMs}
          dayStartHour={dayStartHour}
          onOpenThread={openThread}
        />
        <TodayRecordingsSection
          threads={threads}
          nowMs={nowMs}
          onOpenThread={openThread}
          onArchiveThread={archiveThread}
        />
        <TodayTidySection threads={threads} projects={projects} nowMs={nowMs} />
        <View>
          <ListSection>
            <ListRow
              icon="gearshape"
              label={gt("Settings")}
              onPress={() => selectTab("settings")}
            />
          </ListSection>
        </View>
      </ScrollView>
    </SettingsScreen>
  );
}
