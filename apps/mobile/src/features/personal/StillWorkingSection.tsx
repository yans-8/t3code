import { useNavigation } from "@react-navigation/native";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { StillWorkingEntry } from "@t3tools/client-runtime/personal/needs-you";
import { resolveThreadTitlePresentation } from "@t3tools/shared/threadTitleIcon";
import { useGT } from "gt-react-native";
import { memo } from "react";
import { Pressable, View } from "react-native";

import { RelativeTime } from "../../components/RelativeTime";
import { AppText as Text } from "../../components/ui/AppText";
import { useControlTheme } from "../../components/ui/useControlTheme";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { useAtomValueWhileVisible } from "../home/home-route-visibility";
import { ThreadStatusTile } from "../threads/PersonalThreadRowBody";
import { useScaledTextRole } from "../settings/appearance/useScaledTextRole";
import { openThreadDetail, stillWorkingAtom } from "./needs-you-state";

/**
 * Needs you's second section: threads still running that do not need the user yet. Rows carry
 * their state on the emoji tile (a ring while running), with no dividers.
 */
export function StillWorkingSection(props: { readonly visible: boolean }) {
  const gt = useGT();
  const sectionTitleRole = useScaledTextRole("title");
  const countRole = useScaledTextRole("label");
  const navigation = useNavigation();
  const working = useAtomValueWhileVisible(stillWorkingAtom, props.visible);
  if (working.length === 0) return null;
  const peek = (entry: StillWorkingEntry) =>
    navigation.navigate("ThreadInspectorFullscreen", {
      environmentId: entry.ref.environmentId,
      threadId: entry.ref.threadId,
    });
  return (
    <View className="pt-4">
      <View className="flex-row items-baseline justify-between px-5 pb-1.5 pt-2">
        <Text
          accessibilityRole="header"
          className="font-t3-bold text-foreground"
          style={[sectionTitleRole, { letterSpacing: -0.2 }]}
        >
          {gt`Still working`}
        </Text>
        <Text className="text-foreground-tertiary" style={countRole}>
          {String(working.length)}
        </Text>
      </View>
      {working.map((entry) => (
        <StillWorkingRow key={entry.key} entry={entry} onPeek={peek} />
      ))}
    </View>
  );
}

const StillWorkingRow = memo(function StillWorkingRow(props: {
  readonly entry: StillWorkingEntry;
  readonly onPeek: (entry: StillWorkingEntry) => void;
}) {
  const gt = useGT();
  const titleRole = useScaledTextRole("body");
  const timeRole = useScaledTextRole("label");
  const projectRole = useScaledTextRole("footnote");
  const { colors } = useControlTheme();
  const thread = useQuietThreadShell(props.entry.ref);
  const project = useProject(
    thread ? scopeProjectRef(thread.environmentId, thread.projectId) : null,
  );
  if (thread === null) return null;
  const { displayTitle, mark } = resolveThreadTitlePresentation(thread.title);
  const projectName = project === null ? null : project.isScratch ? null : project.title;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`${{ title: thread.title }}, still working`}
      accessibilityHint={gt`Opens the thread.`}
      className="min-h-[56px] flex-row items-center gap-3 px-5 py-2 active:opacity-70"
      onPress={() => openThreadDetail(props.entry.ref)}
      onLongPress={() => props.onPeek(props.entry)}
    >
      <ThreadStatusTile
        mark={mark}
        state="running"
        compact={false}
        surfaceColor={colors["--color-screen"]}
      />
      <View className="min-w-0 flex-1">
        <View className="flex-row items-baseline gap-2">
          <Text
            className="min-w-0 flex-1 font-t3-bold text-foreground"
            style={titleRole}
            numberOfLines={1}
          >
            {displayTitle}
          </Text>
          <Text className="shrink-0 text-foreground-tertiary" style={timeRole}>
            <RelativeTime timestamp={new Date(props.entry.sinceMs).toISOString()} />
          </Text>
        </View>
        {projectName ? (
          <Text
            className="text-foreground-muted"
            style={[projectRole, { marginTop: 2 }]}
            numberOfLines={1}
          >
            {projectName}
          </Text>
        ) : null}
      </View>
    </Pressable>
  );
});
