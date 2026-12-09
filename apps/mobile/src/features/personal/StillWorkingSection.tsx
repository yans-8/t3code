import { useNavigation } from "@react-navigation/native";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { StillWorkingEntry } from "@t3tools/client-runtime/personal/needs-you";
import { resolveThreadTitlePresentation } from "@t3tools/shared/threadTitleIcon";
import { useGT } from "gt-react-native";
import { Fragment, memo } from "react";
import { Pressable, View } from "react-native";

import { RelativeTime } from "../../components/RelativeTime";
import { ThreadTitleMark } from "../../components/ThreadTitleMark";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../components/ui/AppText";
import { useProject, useQuietThreadShell } from "../../state/entities";
import { useAtomValueWhileVisible } from "../home/home-route-visibility";
import { openThreadDetail, stillWorkingAtom } from "./needs-you-state";

/** Needs you's second section: threads still running that do not need the user yet. */
export function StillWorkingSection(props: { readonly visible: boolean }) {
  const gt = useGT();
  const navigation = useNavigation();
  const working = useAtomValueWhileVisible(stillWorkingAtom, props.visible);
  if (working.length === 0) return null;
  const peek = (entry: StillWorkingEntry) =>
    navigation.navigate("ThreadInspectorFullscreen", {
      environmentId: entry.ref.environmentId,
      threadId: entry.ref.threadId,
    });
  return (
    <View className="pt-3">
      <View className="flex-row items-baseline gap-2 px-5 pb-1 pt-2">
        <Text
          accessibilityRole="header"
          className="font-t3-semibold text-xs uppercase tracking-wide text-foreground-muted"
        >
          {gt`Still working`}
        </Text>
        <Text className="text-xs text-foreground-muted">{String(working.length)}</Text>
      </View>
      {working.map((entry, index) => (
        <Fragment key={entry.key}>
          <StillWorkingRow entry={entry} onPeek={peek} />
          {index < working.length - 1 ? (
            <View className="ml-5 border-b border-border-subtle" />
          ) : null}
        </Fragment>
      ))}
    </View>
  );
}

const StillWorkingRow = memo(function StillWorkingRow(props: {
  readonly entry: StillWorkingEntry;
  readonly onPeek: (entry: StillWorkingEntry) => void;
}) {
  const gt = useGT();
  const thread = useQuietThreadShell(props.entry.ref);
  const project = useProject(
    thread ? scopeProjectRef(thread.environmentId, thread.projectId) : null,
  );
  if (thread === null) return null;
  const { displayTitle, mark } = resolveThreadTitlePresentation(thread.title);
  const projectName = project === null ? null : project.isScratch ? gt`No project` : project.title;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={gt`${{ title: thread.title }}, still working`}
      accessibilityHint={gt`Opens the thread.`}
      className="min-h-[56px] flex-row items-center gap-3 px-5 py-2 active:opacity-70"
      onPress={() => openThreadDetail(props.entry.ref)}
      onLongPress={() => props.onPeek(props.entry)}
    >
      <View className="min-w-0 flex-1 gap-0.5">
        <Text className="font-t3-medium text-base text-foreground" numberOfLines={1}>
          <ThreadTitleMark mark={mark} /> {displayTitle}
        </Text>
        <View className="flex-row items-center gap-1.5">
          <View className="w-3 shrink-0 items-center justify-center">
            <AppActivityIndicator size="small" style={{ transform: [{ scale: 0.6 }] }} />
          </View>
          <Text className="flex-1 text-sm text-foreground-muted" numberOfLines={1}>
            {projectName ? `${projectName} · ` : ""}
            <RelativeTime timestamp={new Date(props.entry.sinceMs).toISOString()} />
          </Text>
        </View>
      </View>
    </Pressable>
  );
});
