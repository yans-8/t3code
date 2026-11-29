import { useAtomValue } from "@effect/atom-react";
import {
  buildEndOfDaySummary,
  dayStartAt,
  endOfDayMarkdown,
  endOfDayThreadOf,
  type EndOfDayRow,
  type EndOfDayScheduledTask,
} from "@t3tools/client-runtime/personal/end-of-day";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { Atom, AsyncResult } from "effect/reactivity";
import { useGT, useLocale, useMessages } from "gt-react-native";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { tryCopyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { relativeTime } from "../../../lib/time";
import { connectedEnvironmentIdsAtom } from "../../../state/presentation";
import { serverEnvironment } from "../../../state/server";
import { endOfDayRowDetail, formatUpcomingTime, isUpcomingEndOfDayRow } from "./today.logic";

const NO_TASKS = Atom.make<ReadonlyArray<EndOfDayScheduledTask>>([]).pipe(
  Atom.withLabel("today:scheduled-tasks:none"),
);

/** Each connected host's live scheduled tasks; the subscriptions the Tasks page also uses. */
function useScheduledTasks(): ReadonlyArray<EndOfDayScheduledTask> {
  const environmentIds = useAtomValue(connectedEnvironmentIdsAtom);
  const tasksAtom = useMemo(
    () =>
      environmentIds.length === 0
        ? NO_TASKS
        : Atom.make((get) =>
            environmentIds.flatMap((environmentId) => {
              const result = get(
                serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
              );
              const data = AsyncResult.getOrElse(result, () => null);
              return (data?.tasks ?? []).map((task) => ({ environmentId, task }));
            }),
          ).pipe(Atom.withLabel("today:scheduled-tasks")),
    [environmentIds],
  );
  return useAtomValue(tasksAtom);
}

/**
 * What finished today, what waits on Yan or on something else, and what is queued for tomorrow,
 * from the thread shells the list already holds. No model calls.
 */
export function TodayEndOfDaySection(props: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly nowMs: number;
  readonly dayStartHour: number;
  readonly onOpenThread: (environmentId: string, threadId: string) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const locale = useLocale();
  const scheduledTasks = useScheduledTasks();
  const [copiedAt, setCopiedAt] = useState<number | null>(null);
  const { nowMs, dayStartHour } = props;

  const summary = buildEndOfDaySummary({
    threads: props.threads.map(endOfDayThreadOf),
    scheduledTasks,
    nowMs,
    dayStartHour,
  });
  const projectTitles = new Map(
    props.projects.map((project) => [`${project.environmentId}:${project.id}`, project.title]),
  );
  const projectOf = (row: EndOfDayRow) =>
    projectTitles.get(`${row.environmentId}:${row.projectId}`) ?? null;
  const whenOf = (row: EndOfDayRow) =>
    row.at === null
      ? null
      : isUpcomingEndOfDayRow(row)
        ? formatUpcomingTime(row.at, nowMs, locale)
        : relativeTime(row.at, nowMs, messages);

  const sections = [
    {
      id: "finished",
      title: gt("Finished today"),
      empty: gt("Nothing finished today"),
      rows: summary.finished,
    },
    {
      id: "waiting",
      title: gt("Waiting on you"),
      empty: gt("Nothing waits on you"),
      rows: summary.waitingOnYou,
    },
    {
      id: "running",
      title: gt("Running or waiting on others"),
      empty: gt("Nothing is running"),
      rows: summary.running,
    },
    {
      id: "queued",
      title: gt("Queued for tomorrow"),
      empty: gt("Nothing is queued for tomorrow"),
      rows: summary.queued,
    },
  ];
  const heading = gt("End-of-day summary");
  const since = new Date(dayStartAt(nowMs, dayStartHour)).toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
  });

  const copyMarkdown = async () => {
    const copied = await tryCopyTextWithHaptic(
      endOfDayMarkdown(
        heading,
        sections.map((section) => ({
          title: section.title,
          empty: section.empty,
          rows: section.rows.map((row) => ({
            title: row.title,
            project: projectOf(row),
            when: whenOf(row),
            detail: endOfDayRowDetail(row, messages),
          })),
        })),
      ),
      { target: "end-of-day summary" },
    );
    if (copied) setCopiedAt(nowMs);
  };
  const copied = copiedAt === nowMs;

  return (
    <View className="gap-5">
      <View className="flex-row items-center justify-between gap-3 px-2">
        <View className="min-w-0 flex-1">
          <Text textRole="headline" className="font-t3-medium text-foreground">
            {heading}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {gt("Since {time}", { time: since })}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Copy as Markdown")}
          onPress={() => void copyMarkdown()}
          className="min-h-11 flex-row items-center gap-1.5 rounded-full px-3 active:opacity-60"
        >
          <SymbolView
            name={copied ? "checkmark" : "doc.on.doc"}
            size={15}
            tintColorClassName="accent-primary-text"
            type="monochrome"
          />
          <Text textRole="footnote" className="font-t3-medium text-primary-text">
            {copied ? gt("Copied") : gt("Copy as Markdown")}
          </Text>
        </Pressable>
      </View>
      {sections.map((section) => (
        <ListSection key={section.id} title={`${section.title} (${section.rows.length})`}>
          {section.rows.length === 0 ? (
            <View className="min-h-11 justify-center px-4 py-3">
              <Text textRole="footnote" className="text-foreground-muted">
                {section.empty}
              </Text>
            </View>
          ) : (
            section.rows.map((row, index) => {
              const project = projectOf(row);
              const detail = endOfDayRowDetail(row, messages);
              const description = [project, detail].filter((part) => part !== null).join(" · ");
              const threadId = row.threadId;
              return (
                <View
                  key={row.key}
                  className={index > 0 ? "border-t border-border-subtle" : undefined}
                >
                  <ListRow
                    label={row.title}
                    description={description === "" ? undefined : description}
                    detail={whenOf(row) ?? undefined}
                    disabled={threadId === null}
                    onPress={() => {
                      if (threadId !== null) props.onOpenThread(row.environmentId, threadId);
                    }}
                  />
                </View>
              );
            })
          )}
        </ListSection>
      ))}
    </View>
  );
}
