import { Link } from "@tanstack/react-router";
import {
  isForkableRunStatus,
  isListedThreadLineage,
  type EnvironmentId,
  type ServerProvider,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { msg, T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { modelPresetMode, modelPresetSlots } from "../../modelPresets";
import { providerInstanceEntriesFor } from "../../providerInstances";
import { useProjects, useThreadShells } from "../../state/entities";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import {
  Dialog,
  DialogDescription,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "../ui/dialog";
import { recommendModelPreset } from "./recommendModelPreset";
import { SONAM_CODEX_ACCOUNT } from "./usageLimitVisibility";

function holdReason(thread: EnvironmentThreadShell, now: number) {
  if (thread.hasPendingApprovals || thread.hasPendingUserInput || thread.pendingGuestMessageCount) {
    return msg("Decision pending in source thread");
  }
  if (
    thread.pendingBackgroundTasks.length ||
    thread.pendingSubagentRequest ||
    thread.blockedOnThreadWait ||
    (thread.latestRun &&
      thread.latestRun.status !== "rolled_back" &&
      (!isForkableRunStatus(thread.latestRun.status) || thread.latestRun.status === "waiting"))
  ) {
    return msg("Work still running");
  }
  if (thread.snoozedUntil && Date.parse(thread.snoozedUntil) > now) return msg("Snoozed");
  if (
    thread.source.tags?.some((tag) => tag === "session-coordinator" || tag.startsWith("session:"))
  ) {
    return msg("Review with its Atlas session");
  }
  return null;
}

export function UsageAccountMovePreview({
  environmentId,
  environmentLabel,
  providers,
  now,
}: {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly providers: readonly ServerProvider[];
  readonly now: number;
}) {
  const [open, setOpen] = useState(false);
  const gt = useGT();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger render={<Button variant="outline" size="sm" />}>
          <T>Preview moves from Sonam</T>
        </DialogTrigger>
        <DialogPopup className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              <T>Move preview · Sonam’s Codex</T>
            </DialogTitle>
            <DialogDescription>
              {gt(
                "Open threads on {machine}. Review the work and proposed accounts before approving any moves.",
                {
                  machine: environmentLabel,
                },
              )}
            </DialogDescription>
          </DialogHeader>
          {open ? (
            <DialogPanel>
              <MovePreviewRows
                environmentId={environmentId}
                providers={providers}
                now={now}
                onNavigate={() => setOpen(false)}
              />
            </DialogPanel>
          ) : null}
        </DialogPopup>
      </Dialog>
    </div>
  );
}

function MovePreviewRows({
  environmentId,
  providers,
  now,
  onNavigate,
}: {
  readonly environmentId: EnvironmentId;
  readonly providers: readonly ServerProvider[];
  readonly now: number;
  readonly onNavigate: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const projects = useProjects();
  const settings = useEnvironmentSettings(environmentId);
  const threads = useThreadShells()
    .filter(
      (thread) =>
        thread.environmentId === environmentId &&
        thread.providerInstanceId === SONAM_CODEX_ACCOUNT &&
        thread.archivedAt === null &&
        thread.deletedAt === null &&
        thread.settledOverride !== "settled" &&
        isListedThreadLineage(thread.lineage) &&
        thread.delegatedFrom === null &&
        thread.workflowRun === null,
    )
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  if (!threads.length) {
    return (
      <p className="text-sm text-muted-foreground">
        <T>No open threads on this account.</T>
      </p>
    );
  }
  const byProject = new Map(
    [...new Set(threads.map((thread) => thread.projectId))].map((projectId) => {
      const entries = providerInstanceEntriesFor(providers, settings, projectId).filter(
        (entry) => entry.instanceId === "codex" || entry.instanceId === "claudeAgent",
      );
      return [projectId, { entries, slots: modelPresetSlots(settings.modelPresets, entries) }];
    }),
  );
  return (
    <ul className="divide-y divide-border">
      {threads.map((thread) => {
        const project = projects.find(
          (candidate) =>
            candidate.environmentId === environmentId && candidate.id === thread.projectId,
        );
        const isSession = thread.source.tags?.some(
          (tag) => tag === "session-coordinator" || tag.startsWith("session:"),
        );
        const model = thread.modelSelection.model;
        const mode = model.includes("-astra")
          ? "deep build"
          : /-(luna|terra)/.test(model)
            ? "quick"
            : "build";
        const { entries, slots } = byProject.get(thread.projectId)!;
        const slot = slots.find(({ name }) => modelPresetMode(name) === mode);
        const recommendation = slot
          ? recommendModelPreset(
              slot,
              isSession ? entries.filter(({ instanceId }) => instanceId === "codex") : entries,
              now,
              undefined,
              m,
            )
          : undefined;
        const hold = holdReason(thread, now);
        return (
          <li key={thread.id} className="grid gap-1 py-3 text-sm sm:grid-cols-2 sm:gap-4">
            <div className="min-w-0">
              <Link
                to="/$environmentId/$threadId"
                params={buildThreadRouteParams({ environmentId, threadId: thread.id })}
                onClick={onNavigate}
                className="font-medium break-words hover:underline focus-visible:underline"
              >
                {thread.title}
              </Link>
              {project ? <p className="text-xs text-muted-foreground">{project.title}</p> : null}
            </div>
            <div className="min-w-0">
              <p className="break-words">
                {recommendation?.state.summary ?? gt("No preset destination available")}
              </p>
              <p className="text-xs text-muted-foreground">
                {hold
                  ? m(hold)
                  : !recommendation
                    ? gt("Check model presets before moving")
                    : recommendation.spare === null
                      ? gt("Capacity unverified · review before moving")
                      : recommendation.spare < 0
                        ? gt("Capacity tight · review before moving")
                        : gt("Review whether to resume")}
              </p>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
