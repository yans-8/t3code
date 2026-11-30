import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import { Plural, T, useGT, useMessages, Var } from "gt-react";
import { LightbulbIcon, ListChecksIcon, Undo2Icon } from "lucide-react";
import { useEffect, useState } from "react";
import { create } from "zustand";

import { useThreadActions } from "../../hooks/useThreadActions";
import { useNowMinute } from "../../hooks/useNowMinute";
import { useDelegatedUnderParent, useProjects, useQuietThreadShells } from "../../state/entities";
import { primaryServerSettingsAtom } from "../../state/server";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { formatRelativeTimeLabel } from "../../timestampFormat";
import { useUiStateStore } from "../../uiStateStore";
import { titleRegenerationToast } from "../threadTitleRegenerationToast";
import { filterSidebarV2VisibleThreads, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../ui/dialog";
import { Select, SelectItem, SelectPopup, SelectTrigger, SelectValue } from "../ui/select";
import { toastManager } from "../ui/toast";
import { TidyWorkReview } from "./TidyWorkReview";
import {
  DEFAULT_TIDY_IDLE_DAYS,
  isArchiveRecommendation,
  isRetitleCandidate,
  sortByRecentActivity,
  TIDY_IDLE_DAY_CHOICES,
  TIDY_RETITLE_BATCH_LIMIT,
  tidyLastActivityMs,
  type TidyIdleDays,
} from "./tidy.logic";

const useTidyDialog = create<{ open: boolean }>(() => ({ open: false }));

export function openTidyDialog() {
  useTidyDialog.setState({ open: true });
}

function closeTidyDialog() {
  useTidyDialog.setState({ open: false });
}

export function TidyDialogHost() {
  const open = useTidyDialog((state) => state.open);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a host remounted by a route change must not reopen a dialog the user left
  useEffect(() => () => closeTidyDialog(), []);
  return open ? <TidyDialog /> : null;
}

type DoneEntry = {
  readonly key: string;
  readonly environmentId: EnvironmentThreadShell["environmentId"];
  readonly threadId: EnvironmentThreadShell["id"];
  readonly title: string;
} & (
  | {
      readonly kind: "renamed";
      readonly status: "running" | "renamed" | "unchanged" | "failed" | "undone";
    }
  | { readonly kind: "archived"; readonly status: "archived" | "failed" | "undone" }
);

const threadKey = (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
  scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id));

function toggled(set: ReadonlySet<string>, key: string): ReadonlySet<string> {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
}

function TidyDialog() {
  const gt = useGT();
  const messages = useMessages();
  const shells = useQuietThreadShells();
  const delegatedUnderParent = useDelegatedUnderParent();
  const projects = useProjects();
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const nowMinute = useNowMinute();
  const titleModel = useAtomValue(primaryServerSettingsAtom).textGenerationModelSelection.model;
  const { archiveThread, unarchiveThread } = useThreadActions();
  const regenerateTitle = useOrchestrationCommand(threadEnvironment.regenerateTitle, {
    reportFailure: false,
  });
  const updateMetadata = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });
  const [mode, setMode] = useState<"work" | "rename" | "archive">("work");
  const [previewing, setPreviewing] = useState(false);
  const [idleDays, setIdleDays] = useState<TidyIdleDays>(DEFAULT_TIDY_IDLE_DAYS);
  const [retitlePicked, setRetitlePicked] = useState<ReadonlySet<string>>(() => new Set());
  // Suggestions start unticked: archiving happens only for rows the user picks.
  const [archivePicked, setArchivePicked] = useState<ReadonlySet<string>>(() => new Set());
  const [done, setDone] = useState<readonly DoneEntry[]>([]);
  const [busy, setBusy] = useState(false);

  const nowMs = Date.parse(`${nowMinute}Z`);
  const threads = filterSidebarV2VisibleThreads(shells, null, delegatedUnderParent);
  const byKey = new Map(threads.map((thread) => [threadKey(thread), thread] as const));
  const projectTitle = new Map(
    projects.map((project) => [`${project.environmentId}:${project.id}`, project.title] as const),
  );
  const doneKeys = new Set(done.map((entry) => entry.key));

  const allRetitle = sortByRecentActivity(
    threads.filter((thread) => isRetitleCandidate(thread) && !doneKeys.has(threadKey(thread))),
  );
  const retitleBatch = allRetitle.slice(0, TIDY_RETITLE_BATCH_LIMIT);
  const retitleSelected = retitleBatch.filter((thread) => retitlePicked.has(threadKey(thread)));

  const suggestions = sortByRecentActivity(
    threads.filter(
      (thread) =>
        !doneKeys.has(threadKey(thread)) &&
        isArchiveRecommendation(thread, {
          nowMs,
          idleDays,
          lastVisitedAt: resolveThreadLastVisitedAt(
            thread.lastVisitedAt,
            localLastVisitedAtById[threadKey(thread)],
          ),
        }),
    ),
  );
  const archiveSelected = suggestions.filter((thread) => archivePicked.has(threadKey(thread)));
  const allSuggestionsPicked =
    suggestions.length > 0 && archiveSelected.length === suggestions.length;

  const record = (entries: readonly DoneEntry[]) =>
    setDone((current) => [
      ...entries,
      ...current.filter((entry) => !entries.some((next) => next.key === entry.key)),
    ]);
  const patch = (key: string, status: DoneEntry["status"]) =>
    setDone((current) =>
      current.map((entry) => (entry.key === key ? ({ ...entry, status } as DoneEntry) : entry)),
    );

  const runRetitle = async (targets: readonly EnvironmentThreadShell[] = retitleSelected) => {
    if (targets.length === 0) return;
    setBusy(true);
    record(
      targets.map((thread) => ({
        key: threadKey(thread),
        environmentId: thread.environmentId,
        threadId: thread.id,
        title: thread.title,
        kind: "renamed",
        status: "running",
      })),
    );
    const results = await Promise.all(
      targets.map(async (thread) => {
        const result = await regenerateTitle({
          environmentId: thread.environmentId,
          input: { threadId: thread.id },
        });
        patch(
          threadKey(thread),
          result._tag === "Success"
            ? (result.value?.status ?? "unchanged")
            : isAtomCommandInterrupted(result)
              ? "unchanged"
              : "failed",
        );
        return result;
      }),
    );
    setBusy(false);
    const toast = titleRegenerationToast(results);
    if (toast) toastManager.add(toast);
  };

  const runArchive = async (targets: readonly EnvironmentThreadShell[] = archiveSelected) => {
    if (targets.length === 0) return;
    setBusy(true);
    for (const thread of targets) {
      const result = await archiveThread(scopeThreadRef(thread.environmentId, thread.id));
      record([
        {
          key: threadKey(thread),
          environmentId: thread.environmentId,
          threadId: thread.id,
          title: thread.title,
          kind: "archived",
          status: result._tag === "Success" ? "archived" : "failed",
        },
      ]);
    }
    setArchivePicked(new Set());
    setBusy(false);
  };

  const undo = async (entry: DoneEntry) => {
    const result =
      entry.kind === "renamed"
        ? await updateMetadata({
            environmentId: entry.environmentId,
            input: { threadId: entry.threadId, title: entry.title },
          })
        : await unarchiveThread(scopeThreadRef(entry.environmentId, entry.threadId));
    if (result._tag === "Success") patch(entry.key, "undone");
  };

  const undoable = done.filter(
    (entry) => entry.status === "renamed" || entry.status === "archived",
  );

  const describe = (thread: EnvironmentThreadShell) => {
    const project = projectTitle.get(`${thread.environmentId}:${thread.projectId}`);
    const lastActivity = tidyLastActivityMs(thread);
    const when =
      lastActivity === null
        ? null
        : formatRelativeTimeLabel(new Date(lastActivity).toISOString(), nowMs, messages);
    return [project, when].filter(Boolean).join(" · ");
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeTidyDialog();
      }}
    >
      <DialogPopup className="sm:max-w-5xl">
        <DialogHeader>
          <DialogTitle>
            {previewing ? gt("Review proposed changes") : gt("Tidy threads")}
          </DialogTitle>
          <DialogDescription>
            {previewing
              ? gt(
                  "Check the changes you want to apply. Switches and archives happen after approval.",
                )
              : mode === "work"
                ? gt("Choose the threads you want Tidy to review.")
                : mode === "rename"
                  ? gt("Choose threads that need a title based on their conversation.")
                  : gt("Review finished threads that have been idle.")}
          </DialogDescription>
          {!previewing ? (
            <div role="group" aria-label={gt("Tidy actions")} className="flex flex-wrap gap-2">
              <Button
                size="sm"
                variant={mode === "work" ? "secondary" : "ghost"}
                aria-pressed={mode === "work"}
                disabled={busy}
                onClick={() => setMode("work")}
              >
                <T>Review work</T>
              </Button>
              <Button
                size="sm"
                variant={mode === "rename" ? "secondary" : "ghost"}
                aria-pressed={mode === "rename"}
                disabled={busy}
                onClick={() => setMode("rename")}
              >
                <T>Rename</T>
              </Button>
              <Button
                size="sm"
                variant={mode === "archive" ? "secondary" : "ghost"}
                aria-pressed={mode === "archive"}
                disabled={busy}
                onClick={() => setMode("archive")}
              >
                <T>Archive idle threads</T>
              </Button>
            </div>
          ) : null}
        </DialogHeader>
        {mode === "work" ? (
          <TidyWorkReview
            threads={threads}
            describeThread={describe}
            onNavigate={closeTidyDialog}
            onPreviewChange={setPreviewing}
          />
        ) : (
          <>
            <DialogPanel>
              {mode === "rename" ? (
                <section aria-labelledby="tidy-retitle" className="flex flex-col gap-2">
                  <h3 id="tidy-retitle" className="text-sm font-medium">
                    <T>Rename</T>
                  </h3>
                  {allRetitle.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      <T>
                        Every thread you have not named has a title from its whole conversation.
                      </T>
                    </p>
                  ) : (
                    <>
                      <p className="text-sm text-muted-foreground">
                        <T>
                          These titles came from each thread&apos;s first message and were never
                          chosen by you. Threads you renamed are left alone.
                        </T>
                      </p>
                      <label className="flex cursor-pointer items-center gap-3 px-3 text-sm">
                        <Checkbox
                          checked={retitleSelected.length === retitleBatch.length}
                          indeterminate={
                            retitleSelected.length > 0 &&
                            retitleSelected.length < retitleBatch.length
                          }
                          disabled={busy}
                          onCheckedChange={(checked) =>
                            setRetitlePicked(
                              checked ? new Set(retitleBatch.map(threadKey)) : new Set(),
                            )
                          }
                        />
                        <T>Select all</T>
                      </label>
                      <ul className="flex flex-col rounded-lg border">
                        {retitleBatch.map((thread) => {
                          const key = threadKey(thread);
                          return (
                            <li key={key} className="border-b last:border-b-0">
                              <label className="flex cursor-pointer items-center gap-3 px-3 py-2">
                                <Checkbox
                                  checked={retitlePicked.has(key)}
                                  onCheckedChange={() =>
                                    setRetitlePicked((current) => toggled(current, key))
                                  }
                                />
                                <span className="flex min-w-0 flex-1 flex-col">
                                  <span className="truncate text-sm">{thread.title}</span>
                                  <span className="truncate text-xs text-muted-foreground">
                                    {describe(thread)}
                                  </span>
                                </span>
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                      <p className="text-xs text-muted-foreground">
                        {allRetitle.length > retitleBatch.length ? (
                          <T>
                            Showing the <Var>{retitleBatch.length}</Var> most recent of{" "}
                            <Var>{allRetitle.length}</Var>. Run Tidy again for the next batch.{" "}
                          </T>
                        ) : null}
                        <T>
                          Each rename asks the title model (<Var>{titleModel}</Var>) once:{" "}
                          <Plural
                            n={retitleSelected.length}
                            one={<>1 call.</>}
                            other={
                              <>
                                <Var>{retitleSelected.length}</Var> calls.
                              </>
                            }
                          />
                        </T>
                      </p>
                      <div>
                        <Button
                          size="sm"
                          disabled={busy || retitleSelected.length === 0}
                          onClick={() => void runRetitle()}
                        >
                          {gt(
                            "{count, plural, =1 {Rename 1 thread} other {Rename {count} threads}}",
                            {
                              count: retitleSelected.length,
                            },
                          )}
                        </Button>
                      </div>
                    </>
                  )}
                </section>
              ) : (
                <section
                  aria-labelledby="tidy-archive"
                  className="flex flex-col gap-2 rounded-lg border border-dashed bg-muted/40 p-3"
                >
                  <div className="flex items-center gap-2">
                    <LightbulbIcon aria-hidden className="size-4 text-muted-foreground" />
                    <h3 id="tidy-archive" className="flex-1 text-sm font-medium">
                      <T>Suggested to archive</T>
                    </h3>
                    <Badge variant="info">
                      <T context="badge on recommendations that are not applied yet">Suggestion</T>
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                    <T>Finished, seen, and idle for at least</T>
                    <div className="w-36">
                      <Select
                        value={String(idleDays)}
                        items={Object.fromEntries(
                          TIDY_IDLE_DAY_CHOICES.map((days) => [
                            String(days),
                            gt("{count, plural, =1 {1 day} other {{count} days}}", { count: days }),
                          ]),
                        )}
                        onValueChange={(value) => {
                          const days = TIDY_IDLE_DAY_CHOICES.find(
                            (choice) => String(choice) === value,
                          );
                          if (days !== undefined) setIdleDays(days);
                        }}
                      >
                        <SelectTrigger size="sm" aria-label={gt("Idle for")}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectPopup>
                          {TIDY_IDLE_DAY_CHOICES.map((days) => (
                            <SelectItem key={days} value={String(days)}>
                              {gt("{count, plural, =1 {1 day} other {{count} days}}", {
                                count: days,
                              })}
                            </SelectItem>
                          ))}
                        </SelectPopup>
                      </Select>
                    </div>
                  </div>
                  {suggestions.length === 0 ? (
                    <p className="text-sm text-muted-foreground">
                      <T>No threads look finished right now.</T>
                    </p>
                  ) : (
                    <>
                      <p className="text-xs text-muted-foreground">
                        <T>
                          Nothing is archived until you tick a thread and confirm. Pinned and
                          snoozed threads are never suggested.
                        </T>
                      </p>
                      <label className="flex cursor-pointer items-center gap-3 px-3 text-sm">
                        <Checkbox
                          checked={allSuggestionsPicked}
                          indeterminate={!allSuggestionsPicked && archiveSelected.length > 0}
                          onCheckedChange={() =>
                            setArchivePicked(
                              allSuggestionsPicked
                                ? new Set()
                                : new Set(suggestions.map((thread) => threadKey(thread))),
                            )
                          }
                        />
                        <T>Select all</T>
                      </label>
                      <ul className="flex flex-col rounded-lg border border-dashed bg-background/60">
                        {suggestions.map((thread) => {
                          const key = threadKey(thread);
                          return (
                            <li key={key} className="border-b border-dashed last:border-b-0">
                              <label className="flex cursor-pointer items-center gap-3 px-3 py-2">
                                <Checkbox
                                  checked={archivePicked.has(key)}
                                  onCheckedChange={() =>
                                    setArchivePicked((current) => toggled(current, key))
                                  }
                                />
                                <span className="flex min-w-0 flex-1 flex-col">
                                  <span className="truncate text-sm">{thread.title}</span>
                                  <span className="truncate text-xs text-muted-foreground">
                                    {describe(thread)} · {gt("Finished and reviewed")}
                                  </span>
                                </span>
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                      <div>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy || archiveSelected.length === 0}
                          onClick={() => void runArchive()}
                        >
                          {gt(
                            "{count, plural, =1 {Archive 1 selected} other {Archive {count} selected}}",
                            { count: archiveSelected.length },
                          )}
                        </Button>
                      </div>
                    </>
                  )}
                </section>
              )}

              {done.length > 0 ? (
                <section aria-labelledby="tidy-done" className="flex flex-col gap-2">
                  <div className="flex items-center gap-2">
                    <ListChecksIcon aria-hidden className="size-4 text-muted-foreground" />
                    <h3 id="tidy-done" className="flex-1 text-sm font-medium">
                      <T>Tidy results</T>
                    </h3>
                    {undoable.length > 1 ? (
                      <Button
                        size="compact"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => {
                          for (const entry of undoable) void undo(entry);
                        }}
                      >
                        <Undo2Icon aria-hidden />
                        <T>Undo all</T>
                      </Button>
                    ) : null}
                  </div>
                  <ul className="flex flex-col rounded-lg border">
                    {done.map((entry) => {
                      const current = byKey.get(entry.key);
                      return (
                        <li
                          key={entry.key}
                          className="flex items-center gap-3 border-b px-3 py-2 last:border-b-0"
                        >
                          <span className="flex min-w-0 flex-1 flex-col">
                            {entry.kind === "renamed" && entry.status === "renamed" ? (
                              <>
                                <span className="truncate text-sm">
                                  {current?.title ?? entry.title}
                                </span>
                                <span className="truncate text-xs text-muted-foreground line-through">
                                  {entry.title}
                                </span>
                              </>
                            ) : (
                              <span className="truncate text-sm">{entry.title}</span>
                            )}
                            <span className="text-xs text-muted-foreground">
                              {entry.status === "running" ? (
                                <T>Renaming…</T>
                              ) : entry.status === "renamed" ? (
                                <T>Renamed</T>
                              ) : entry.status === "unchanged" ? (
                                <T>Title kept: it already fits</T>
                              ) : entry.status === "failed" ? (
                                entry.kind === "renamed" ? (
                                  <T>Rename failed</T>
                                ) : (
                                  <T>Archive failed</T>
                                )
                              ) : entry.status === "archived" ? (
                                <T>Archived</T>
                              ) : (
                                <T>Undone</T>
                              )}
                            </span>
                          </span>
                          {entry.status === "failed" && current !== undefined ? (
                            <Button
                              size="compact"
                              variant="outline"
                              disabled={busy}
                              onClick={() =>
                                void (entry.kind === "renamed"
                                  ? runRetitle([current])
                                  : runArchive([current]))
                              }
                            >
                              <T>Retry</T>
                            </Button>
                          ) : entry.status === "renamed" || entry.status === "archived" ? (
                            <Button
                              size="compact"
                              variant="outline"
                              onClick={() => void undo(entry)}
                            >
                              <T>Undo</T>
                            </Button>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ) : null}
            </DialogPanel>
            <DialogFooter>
              <Button variant="outline" onClick={closeTidyDialog}>
                <T>Close</T>
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogPopup>
    </Dialog>
  );
}
