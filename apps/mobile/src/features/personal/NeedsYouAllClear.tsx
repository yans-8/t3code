import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { resolveThreadTitlePresentation } from "@t3tools/shared/threadTitleIcon";
import { part, plural, useGT } from "gt-react-native";
import { Fragment } from "react";
import { Pressable, View } from "react-native";

import { RelativeTime } from "../../components/RelativeTime";
import { ThreadTitleMark } from "../../components/ThreadTitleMark";
import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { useNavigationThreadShells, useProject } from "../../state/entities";
import { deriveAllClearActivity } from "./needs-you-all-clear";
import { openThreadDetail } from "./needs-you-state";
import { PERSONAL_SHELL } from "./personal-shell";

function ActivityRow(props: {
  readonly thread: EnvironmentThreadShell;
  readonly working: boolean;
  readonly last: boolean;
}) {
  const { thread } = props;
  const project = useProject(scopeProjectRef(thread.environmentId, thread.projectId));
  const gt = useGT();
  const { displayTitle, mark } = resolveThreadTitlePresentation(thread.title);
  const projectName = project === null ? null : project.isScratch ? gt`No project` : project.title;
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={thread.title}
        className="flex-row items-center gap-3 px-4 active:opacity-70"
        style={{ minHeight: 60 }}
        onPress={() => openThreadDetail(scopeThreadRef(thread.environmentId, thread.id))}
      >
        {!PERSONAL_SHELL ? <ThreadTitleMark mark={mark} /> : null}
        <View className="min-w-0 flex-1 gap-0.5">
          <Text
            className="font-t3-medium text-base text-foreground"
            numberOfLines={PERSONAL_SHELL ? 2 : 1}
          >
            {PERSONAL_SHELL ? (
              <>
                <ThreadTitleMark mark={mark} />{" "}
              </>
            ) : null}
            {displayTitle}
          </Text>
          <Text className="text-sm text-foreground-muted" numberOfLines={1}>
            {projectName ? `${projectName} · ` : ""}
            <RelativeTime timestamp={thread.updatedAt} />
          </Text>
        </View>
        {props.working ? (
          <View className="size-2 shrink-0 rounded-full bg-primary" />
        ) : (
          <SymbolView name="chevron.right" size={12} tintColorClassName="accent-icon-muted" />
        )}
      </Pressable>
      {props.last ? null : <View className="ml-4 border-b border-border-subtle" />}
    </>
  );
}

function ActivitySection(props: {
  readonly heading: string;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly working: boolean;
}) {
  if (props.threads.length === 0) return null;
  return (
    <View className="gap-2">
      <Text className="px-5 font-t3-semibold text-xs uppercase tracking-wide text-foreground-muted">
        {props.heading}
      </Text>
      <View className="mx-5 overflow-hidden rounded-[18px] bg-card">
        {props.threads.map((thread, index) => (
          <Fragment key={`${thread.environmentId}:${thread.id}`}>
            <ActivityRow
              thread={thread}
              working={props.working}
              last={index === props.threads.length - 1}
            />
          </Fragment>
        ))}
      </View>
    </View>
  );
}

/**
 * Needs you with nothing waiting: a quiet confirmation, then what is still running and what
 * finished last, so the tab stays a launch point instead of a blank page.
 */
export function NeedsYouAllClear() {
  const gt = useGT();
  const { working, finished } = deriveAllClearActivity(useNavigationThreadShells());
  return (
    <View className="gap-6 pt-2">
      <View className="mx-5 flex-row items-center gap-4 rounded-[22px] bg-card p-5">
        <View className="size-12 items-center justify-center rounded-full bg-primary/15">
          <SymbolView name="checkmark" size={22} tintColorClassName="accent-primary" />
        </View>
        <View className="min-w-0 flex-1 gap-0.5">
          <Text textRole="title" className="font-t3-bold text-foreground">
            {gt`All caught up`}
          </Text>
          <Text className="text-sm text-foreground-muted">
            {working.length > 0
              ? gt`${plural({ count: working.length }, { one: part`${{ count: working.length }} thread is still working.`, other: part`${{ count: working.length }} threads are still working.` })}`
              : gt`No threads are waiting on you.`}
          </Text>
        </View>
      </View>
      <ActivitySection heading={gt`Working now`} threads={working} working />
      <ActivitySection heading={gt`Finished recently`} threads={finished} working={false} />
    </View>
  );
}
