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
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { tryCopyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { relativeTime } from "../../../lib/time";
import { connectedEnvironmentIdsAtom } from "../../../state/presentation";
import { serverEnvironment } from "../../../state/server";
import {
  endOfDayRowDetail,
  formatUpcomingTime,
  isDayStartOnPreviousCalendarDay,
  isUpcomingEndOfDayRow,
} from "./today.logic";

const FINISHED_PREVIEW_LIMIT = 5;
const COPIED_RESET_MS = 2_000;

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
 * Today's activity ordered by mobile urgency: waiting on you, running/queued, then finished today
 * (capped at 5 with a disclosure). Empty sub-cards hide; all-empty shows one compact line.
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
  const [copied, setCopied] = useState(false);
  const [showAllFinished, setShowAllFinished] = useState(false);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const { nowMs, dayStartHour } = props;

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears the copied feedback timer on unmount
  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) clearTimeout(copiedTimerRef.current);
    };
  }, []);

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
    {
      id: "finished",
      title: gt("Finished today"),
      empty: gt("Nothing finished today"),
      rows: summary.finished,
    },
  ];
  const nonEmptySections = sections.filter((section) => section.rows.length > 0);
  const heading = gt("End-of-day summary");
  const since = new Date(dayStartAt(nowMs, dayStartHour)).toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
  });
  const sinceLabel = isDayStartOnPreviousCalendarDay(nowMs, dayStartHour)
    ? gt("Since yesterday, {time}", { time: since })
    : gt("Since {time}", { time: since });

  const copyMarkdown = async () => {
    const ok = await tryCopyTextWithHaptic(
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
    if (!ok) return;
    setCopied(true);
    if (copiedTimerRef.current !== null) clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = setTimeout(() => {
      copiedTimerRef.current = null;
      setCopied(false);
    }, COPIED_RESET_MS);
  };

  return (
    <View className="gap-5">
      <View className="flex-row items-center justify-between gap-3 px-2">
        <View className="min-w-0 flex-1">
          <Text textRole="headline" className="font-t3-medium text-foreground">
            {heading}
          </Text>
          <Text textRole="footnote" className="text-foreground-muted">
            {sinceLabel}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Copy as Markdown")}
          onPress={() => void copyMarkdown()}
          className="min-h-10 flex-row items-center gap-1.5 rounded-full bg-secondary px-3 active:opacity-60"
        >
          <SymbolView
            name={copied ? "checkmark" : "doc.on.doc"}
            size={14}
            tintColorClassName="accent-primary-text"
            type="monochrome"
          />
          <Text textRole="footnote" className="font-t3-medium text-primary-text">
            {copied ? gt("Copied") : gt("Copy MD")}
          </Text>
        </Pressable>
      </View>
      {nonEmptySections.length === 0 ? (
        <ListSection>
          <View className="min-h-11 justify-center px-4 py-3">
            <Text textRole="footnote" className="text-foreground-muted">
              {gt("Quiet day so far: nothing waiting, running, or finished.")}
            </Text>
          </View>
        </ListSection>
      ) : (
        nonEmptySections.map((section) => {
          const isFinished = section.id === "finished";
          const hasOverflow = isFinished && section.rows.length > FINISHED_PREVIEW_LIMIT;
          const visibleRows =
            hasOverflow && !showAllFinished
              ? section.rows.slice(0, FINISHED_PREVIEW_LIMIT)
              : section.rows;
          return (
            <ListSection key={section.id} title={`${section.title} (${section.rows.length})`}>
              {visibleRows.map((row, index) => {
                const project = projectOf(row);
                const detail = endOfDayRowDetail(row, messages);
                const description = [project, detail].filter((part) => part !== null).join(" · ");
                const threadId = row.threadId;
                return (
                  <View
                    key={row.key}
                    className={index > 0 ? "border-t border-border-subtle" : undefined}
                  >
                    {threadId !== null ? (
                      <ListRow
                        label={row.title}
                        description={description === "" ? undefined : description}
                        detail={whenOf(row) ?? undefined}
                        onPress={() => props.onOpenThread(row.environmentId, threadId)}
                      />
                    ) : (
                      <View className="bg-grouped-card">
                        <ListRowLayout
                          label={row.title}
                          description={description === "" ? undefined : description}
                          detail={whenOf(row) ?? undefined}
                        />
                      </View>
                    )}
                  </View>
                );
              })}
              {hasOverflow ? (
                <View className="border-t border-border-subtle">
                  <ListActionRow
                    icon={showAllFinished ? "chevron.up" : "chevron.down"}
                    label={
                      showAllFinished
                        ? gt("Show fewer")
                        : gt("Show all {count}", { count: section.rows.length })
                    }
                    onPress={() => setShowAllFinished((current) => !current)}
                  />
                </View>
              ) : null}
            </ListSection>
          );
        })
      )}
    </View>
  );
}
