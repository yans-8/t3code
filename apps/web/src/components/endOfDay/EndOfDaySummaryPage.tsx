import { useAtomValue } from "@effect/atom-react";
import { isShownUnderParent } from "@t3tools/client-runtime/state/threads";
import { EnvironmentId, ScheduledTaskId, ThreadId } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { AsyncResult } from "effect/reactivity";
import { msg, useGT, useMessages } from "gt-react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useState } from "react";

import { useClientSettings, usePrimarySettings } from "../../hooks/useSettings";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import type { MessageResolver } from "../../i18n/messages";
import { useDelegatedUnderParent, useProjects, useQuietThreadShells } from "../../state/entities";
import { environmentAtomList, environmentIdsKey } from "../../state/environmentAtomList";
import { useConnectedEnvironmentIds } from "../../state/environments";
import { serverEnvironment } from "../../state/server";
import {
  formatDayAwareTimestamp,
  formatRelativeTimeLabel,
  formatUpcomingTimestamp,
} from "../../timestampFormat";
import { AppRouteModal, AppRouteModalClose } from "../AppRouteModal";
import { Button } from "../ui/button";
import { ScrollArea } from "../ui/scroll-area";
import { WorkspacePageContainer } from "../WorkspacePageContainer";
import {
  buildEndOfDaySummary,
  dayStartAt,
  endOfDayMarkdown,
  endOfDayThreadOf,
  type EndOfDayReason,
  type EndOfDayRow,
} from "./endOfDaySummary.logic";

const scheduledTasksListAtom = environmentAtomList(
  "web-end-of-day-scheduled-tasks",
  (environmentId) => serverEnvironment.scheduledTasksLive({ environmentId, input: {} }),
);

function reasonLabel(reason: EndOfDayReason, resolve: MessageResolver): string | null {
  switch (reason.kind) {
    case "finished":
      return null;
    case "approval":
      return resolve(msg("Needs approval"));
    case "subagentApproval":
      return resolve(msg("A subagent needs approval"));
    case "input":
      return resolve(msg("Has a question for you"));
    case "subagentInput":
      return resolve(msg("A subagent has a question for you"));
    case "guest":
      return resolve(
        msg(
          "{count, plural, one {{count} guest message to review} other {{count} guest messages to review}}",
          { count: reason.count },
        ),
      );
    case "planReady":
      return resolve(msg("Plan ready for review"));
    case "failed":
      return resolve(msg("Run failed"));
    case "running":
      return resolve(msg("Running", { $context: "a thread's turn is in progress" }));
    case "waitingOnThread":
      return resolve(msg("Waiting on another thread"));
    case "backgroundWork":
      return resolve(msg("Waiting on background work"));
    case "usageLimit":
      return resolve(msg("Waiting for the usage limit to reset"));
    case "snoozed":
      return resolve(msg("Wakes from snooze"));
    case "scheduledTask":
      return resolve(msg("Scheduled task runs"));
  }
}

const UPCOMING_REASONS: ReadonlySet<EndOfDayReason["kind"]> = new Set([
  "usageLimit",
  "snoozed",
  "scheduledTask",
]);

/**
 * What each thread finished today, what waits on you or on something else, and what is queued
 * for tomorrow. Built from the thread shells the sidebar already holds; no model calls.
 */
export function EndOfDaySummaryPage() {
  const gt = useGT();
  const messages = useMessages();
  const [nowMs] = useState(() => Date.now());
  const dayStartHour = useClientSettings((settings) => settings.dayStartHour);
  const timestampFormat = usePrimarySettings((settings) => settings.timestampFormat);
  const shells = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const projects = useProjects();
  const connectedIds = useConnectedEnvironmentIds();
  const taskQueries = useAtomValue(scheduledTasksListAtom(environmentIdsKey(connectedIds)));
  const { copyToClipboard, isCopied } = useCopyToClipboard();

  const projectTitles = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project.title]),
  );
  const scheduledTasks = connectedIds.flatMap((environmentId, index) => {
    const query = taskQueries[index];
    const data = query === undefined ? null : AsyncResult.getOrElse(query, () => null);
    return (data?.tasks ?? []).map((task) => ({ environmentId, task }));
  });
  const summary = buildEndOfDaySummary({
    threads: shells
      .filter(
        (shell) =>
          !isShownUnderParent(
            { environmentId: shell.environmentId, threadId: shell.id },
            shell.lineage,
            delegatedUnderParent,
          ),
      )
      .map(endOfDayThreadOf),
    scheduledTasks,
    nowMs,
    dayStartHour,
  });

  const whenLabel = (row: EndOfDayRow) => {
    if (row.at === null) return null;
    return UPCOMING_REASONS.has(row.reason.kind)
      ? formatUpcomingTimestamp(row.at, timestampFormat, nowMs, undefined, messages)
      : formatRelativeTimeLabel(row.at, nowMs, messages);
  };
  const detailOf = (row: EndOfDayRow) =>
    [reasonLabel(row.reason, messages), row.line].filter((part) => part !== null).join(" · ") ||
    null;
  const projectOf = (row: EndOfDayRow) =>
    projectTitles.get(`${row.environmentId}:${row.projectId}`) ?? null;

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
  const dayStartLabel = formatDayAwareTimestamp(
    new Date(dayStartAt(nowMs, dayStartHour)).toISOString(),
    timestampFormat,
    nowMs,
    undefined,
    messages,
  );
  const heading = gt("End-of-day summary");

  const copyMarkdown = () =>
    copyToClipboard(
      endOfDayMarkdown(
        heading,
        sections.map((section) => ({
          title: section.title,
          empty: section.empty,
          rows: section.rows.map((row) => ({
            title: row.title,
            project: projectOf(row),
            when: whenLabel(row),
            detail: detailOf(row),
          })),
        })),
      ),
      undefined,
    );

  return (
    <AppRouteModal label={heading}>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex min-h-12 shrink-0 items-center gap-2 border-b ps-5 pe-2">
          <h1 className="min-w-0 truncate text-sm font-medium">{heading}</h1>
          <span className="min-w-0 truncate text-xs text-muted-foreground">
            {gt("Since {time}", { time: dayStartLabel })}
          </span>
          <div className="ms-auto flex shrink-0 items-center gap-1">
            <Button size="compact" variant="ghost" onClick={copyMarkdown}>
              {isCopied ? <CheckIcon /> : <CopyIcon />}
              {isCopied ? gt("Copied") : gt("Copy as Markdown")}
            </Button>
            <AppRouteModalClose />
          </div>
        </header>
        <ScrollArea className="min-h-0 flex-1" observeContent>
          <WorkspacePageContainer width="readable" className="gap-5">
            <nav aria-label={gt("Jump to a summary section")} className="flex flex-wrap gap-2">
              {sections.map((section) => (
                <Button
                  key={section.id}
                  variant="outline"
                  size="xs"
                  disabled={section.rows.length === 0}
                  onClick={() => {
                    const target = document.getElementById(`eod-${section.id}`);
                    target?.scrollIntoView({ block: "start" });
                    target?.focus({ preventScroll: true });
                  }}
                >
                  {gt("{section} ({count})", {
                    section: section.title,
                    count: section.rows.length,
                  })}
                </Button>
              ))}
            </nav>
            {sections.map((section) =>
              section.rows.length === 0 ? (
                <p key={section.id} className="text-sm text-muted-foreground">
                  {gt("{section} (0): {empty}", { section: section.title, empty: section.empty })}
                </p>
              ) : (
                <section
                  key={section.id}
                  id={`eod-${section.id}`}
                  tabIndex={-1}
                  aria-label={section.title}
                  className="space-y-1"
                >
                  <h2 className="text-sm font-medium text-foreground">
                    {gt("{section} ({count})", {
                      section: section.title,
                      count: section.rows.length,
                    })}
                  </h2>
                  <ul className="-mx-2">
                    {section.rows.map((row) => (
                      <li key={row.key}>
                        <EndOfDayRowLink
                          row={row}
                          project={projectOf(row)}
                          when={whenLabel(row)}
                          detail={detailOf(row)}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              ),
            )}
          </WorkspacePageContainer>
        </ScrollArea>
      </div>
    </AppRouteModal>
  );
}

const ROW_CLASS =
  "flex min-w-0 flex-col gap-0.5 rounded-lg px-2 py-1.5 text-sm outline-none hover:bg-accent focus-visible:bg-accent";

function EndOfDayRowContent(props: {
  readonly row: EndOfDayRow;
  readonly project: string | null;
  readonly when: string | null;
}) {
  return (
    <span className="flex min-w-0 items-baseline gap-2">
      <span className="min-w-0 truncate font-medium text-foreground">{props.row.title}</span>
      {props.project === null ? null : (
        <span className="shrink-0 truncate text-xs text-muted-foreground">{props.project}</span>
      )}
      {props.when === null ? null : (
        <span className="ms-auto shrink-0 text-xs text-muted-foreground tabular-nums">
          {props.when}
        </span>
      )}
    </span>
  );
}

function EndOfDayRowLink(props: {
  readonly row: EndOfDayRow;
  readonly project: string | null;
  readonly when: string | null;
  readonly detail: string | null;
}) {
  const { row } = props;
  const content = (
    <>
      <EndOfDayRowContent row={row} project={props.project} when={props.when} />
      {props.detail === null ? null : (
        <span className="min-w-0 truncate text-xs text-muted-foreground">{props.detail}</span>
      )}
    </>
  );
  if (row.threadId !== null) {
    return (
      <Link
        to="/$environmentId/$threadId"
        params={{
          environmentId: EnvironmentId.make(row.environmentId),
          threadId: ThreadId.make(row.threadId),
        }}
        className={ROW_CLASS}
      >
        {content}
      </Link>
    );
  }
  return (
    <Link
      to="/settings/scheduled-tasks"
      search={{
        environmentId: EnvironmentId.make(row.environmentId),
        ...(row.scheduledTaskId === null
          ? {}
          : { taskId: ScheduledTaskId.make(row.scheduledTaskId) }),
      }}
      className={ROW_CLASS}
    >
      {content}
    </Link>
  );
}
