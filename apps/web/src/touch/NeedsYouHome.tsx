import { toServerClock } from "@t3tools/client-runtime/clock";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { useRouter } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { ChevronRightIcon } from "lucide-react";

import { goToNextNeedsYou, useNeedsYouQueue, type NeedsYouEntry } from "../components/nextNeedsYou";
import { ProjectFavicon } from "../components/ProjectFavicon";
import { resolveNeedsYouReason } from "../components/Sidebar.logic";
import { StuckForLabel, useStuckThread } from "../components/StuckThread";
import { Button } from "../components/ui/button";
import { Empty, EmptyHeader, EmptyTitle } from "../components/ui/empty";
import { SidebarInset } from "../components/ui/sidebar";
import { WorkspacePageHeader } from "../components/WorkspacePageHeader";
import { useNowMinute } from "../hooks/useNowMinute";
import { workspaceAreaProps } from "../lib/workspaceFocus";
import { useProject, useQuietThreadShell } from "../state/entities";
import { minuteTickMs } from "../stuckThreads.logic";
import { buildThreadRouteParams } from "../threadRoutes";
import { formatRelativeElapsed } from "../timestampFormat";

/** The phone home screen: every thread waiting on the user, oldest first. */
export function NeedsYouHome() {
  const gt = useGT();
  const queue = useNeedsYouQueue();
  const title = gt("Needs you", { $context: "phone home screen title" });
  const contentArea = workspaceAreaProps("home", 1, title);
  return (
    <SidebarInset
      {...contentArea}
      role="main"
      className="h-dvh min-h-0 overflow-hidden overscroll-y-none"
    >
      <WorkspacePageHeader className="border-b border-border">
        <h1 className="flex min-w-0 flex-1 items-baseline gap-2 text-lg font-semibold">
          {title}
          {queue.length > 0 ? (
            <span className="font-normal text-muted-foreground tabular-nums text-sm">
              {queue.length}
            </span>
          ) : null}
        </h1>
        {queue.length > 0 ? (
          <Button size="sm-touch" variant="ghost-muted" onClick={goToNextNeedsYou}>
            {gt("Next", { $context: "button: open the oldest thread that needs you" })}
            <ChevronRightIcon aria-hidden />
          </Button>
        ) : null}
      </WorkspacePageHeader>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-y-contain">
        {queue.length === 0 ? (
          <Empty className="h-full">
            <EmptyHeader>
              <EmptyTitle>
                <T>Nothing needs you</T>
              </EmptyTitle>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="flex flex-col divide-y divide-border/70" aria-label={title}>
            {queue.map((entry) => (
              <NeedsYouHomeRow key={entry.key} entry={entry} />
            ))}
          </ul>
        )}
      </div>
    </SidebarInset>
  );
}

function NeedsYouHomeRow({ entry }: { readonly entry: NeedsYouEntry }) {
  const gt = useGT();
  const messages = useMessages();
  const router = useRouter();
  const shell = useQuietThreadShell(entry.ref);
  const project = useProject(shell ? scopeProjectRef(shell.environmentId, shell.projectId) : null);
  const stuck = useStuckThread(shell);
  const nowMinute = useNowMinute();
  if (shell === null) return null;
  const reason = resolveNeedsYouReason(shell);
  // Waits are dated on the host's clock, like the stuck-thread count.
  const now = toServerClock(entry.ref.environmentId, minuteTickMs(nowMinute));
  const age = formatRelativeElapsed(Math.max(0, now - entry.sinceMs), messages).value;
  const projectName =
    project === null ? null : project.isScratch ? gt("No project") : project.title;
  return (
    <li>
      <button
        type="button"
        data-needs-you-row={entry.key}
        className="flex min-h-16 w-full cursor-pointer items-center gap-3 px-(--workspace-gutter-start) py-3 text-start active:bg-accent/60"
        onClick={() =>
          void router.navigate({
            to: "/$environmentId/$threadId",
            params: buildThreadRouteParams(entry.ref),
          })
        }
      >
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="flex min-w-0 items-center gap-2">
            {project ? <ProjectFavicon project={project} className="size-4 shrink-0" /> : null}
            <span className="min-w-0 truncate text-base font-medium text-foreground">
              {shell.title}
            </span>
          </span>
          <span className="flex min-w-0 items-center gap-1.5 text-sm">
            {reason !== null || stuck !== null ? (
              <span className="min-w-0 truncate text-warning-foreground">
                {reason !== null ? (
                  messages(reason)
                ) : stuck !== null ? (
                  <StuckForLabel thread={shell} stuck={stuck} />
                ) : null}
              </span>
            ) : null}
            {projectName ? (
              <span className="min-w-0 shrink truncate text-muted-foreground">
                {reason !== null || stuck !== null ? "· " : null}
                {projectName}
              </span>
            ) : null}
          </span>
        </span>
        <span className="shrink-0 text-sm text-muted-foreground tabular-nums">{age}</span>
        {reason === null && stuck === null && entry.kind === "review" ? (
          <span className="size-2.5 shrink-0 rounded-full bg-destructive">
            <span className="sr-only">{gt("New reply")}</span>
          </span>
        ) : null}
        <ChevronRightIcon aria-hidden className="size-4 shrink-0 text-muted-foreground/60" />
      </button>
    </li>
  );
}
