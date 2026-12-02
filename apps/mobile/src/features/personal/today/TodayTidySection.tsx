import { useAtomValue } from "@effect/atom-react";
import {
  DEFAULT_TIDY_IDLE_DAYS,
  isArchiveRecommendation,
  isRetitleCandidate,
  sortByRecentActivity,
  TIDY_IDLE_DAY_CHOICES,
  TIDY_RETITLE_BATCH_LIMIT,
  tidyLastActivityMs,
  type TidyIdleDays,
} from "@t3tools/client-runtime/personal/tidy";
import { isAtomCommandInterrupted } from "@t3tools/client-runtime/state/runtime";
import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import * as Haptics from "../../../lib/appHaptics";
import { useGT, useMessages } from "gt-react-native";
import { type ReactNode, useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { SegmentedControl } from "../../../components/ui/SegmentedControl";
import { SelectionRow } from "../../../components/ui/SelectionRow";
import { relativeTime } from "../../../lib/time";
import {
  connectedEnvironmentIdsAtom,
  threadListEnvironmentsAtom,
} from "../../../state/presentation";
import { useEnvironmentsWithScope } from "../../../state/session";
import { threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { refreshArchivedThreadsForEnvironment } from "../../archive/useArchivedThreadSnapshots";
import { resolveThreadListV2Status } from "../../threads/threadListV2";
import { runWithConcurrency, toggledKey, type TodayToast } from "./today.logic";

import { useTodayWorkReview } from "./TodayWorkReview";

const BATCH_CONCURRENCY = 5;

const threadKey = (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
  `${thread.environmentId}:${thread.id}`;

function TidySelectableRow(props: {
  readonly title: string;
  readonly subtitle: string;
  readonly selected: boolean;
  readonly disabled: boolean;
  readonly isLast?: boolean;
  readonly onToggle: () => void;
  readonly onOpen: () => void;
}) {
  const gt = useGT();
  return (
    <View className="flex-row items-center bg-grouped-card">
      <View className="min-w-0 flex-1">
        <SelectionRow
          role="checkbox"
          title={props.title}
          subtitle={props.subtitle}
          selected={props.selected}
          disabled={props.disabled}
          isLast={props.isLast}
          onPress={props.onToggle}
        />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Open {title}", { title: props.title })}
        disabled={props.disabled}
        onPress={props.onOpen}
        hitSlop={4}
        className="size-11 items-center justify-center pe-2 active:opacity-60"
      >
        <SymbolView
          name="arrow.up.right"
          size={15}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </Pressable>
    </View>
  );
}

/**
 * Renames threads whose generated title fell behind the conversation (one title-model call each,
 * at most 20, only on tap) and suggests archiving finished threads idle for a while, which Yan
 * ticks himself.
 */
export function TodayTidySection(props: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly nowMs: number;
  readonly onOpenThread: (environmentId: string, threadId: string) => void;
  readonly onToast: (toast: TodayToast) => void;
  readonly renderLayout?: (content: ReactNode, footer: ReactNode) => ReactNode;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [reviewedRetitleKeys, setReviewedRetitleKeys] = useState<ReadonlySet<string> | null>(null);
  const [reviewWork, setReviewWork] = useState(false);
  const open = reviewedRetitleKeys !== null;
  const [idleDays, setIdleDays] = useState<TidyIdleDays>(DEFAULT_TIDY_IDLE_DAYS);
  const [retitlePicked, setRetitlePicked] = useState<ReadonlySet<string>>(() => new Set());
  const [archivePicked, setArchivePicked] = useState<ReadonlySet<string>>(() => new Set());
  const [handled, setHandled] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const { titleRegenerationEnvironmentIds } = useAtomValue(threadListEnvironmentsAtom);
  const connectedIds = useAtomValue(connectedEnvironmentIdsAtom);
  const scopedEnvironments = useMemo(
    () => connectedIds.map((environmentId) => ({ environmentId })),
    [connectedIds],
  );
  const operable = useEnvironmentsWithScope(scopedEnvironments, AuthOrchestrationOperateScope);
  const regenerateTitle = useAtomCommand(threadEnvironment.regenerateTitle, {
    reportFailure: false,
  });
  const archive = useAtomCommand(threadEnvironment.archive, { reportFailure: false });
  const unarchive = useAtomCommand(threadEnvironment.unarchive, { reportFailure: false });

  // Destructured so the compiler keys memoization on these, not on every new props object.
  const { nowMs, onOpenThread, onToast } = props;
  const threads = props.threads.filter(
    (thread) => operable.has(thread.environmentId) && !handled.has(threadKey(thread)),
  );
  const projectTitles = new Map(
    props.projects.map((project) => [`${project.environmentId}:${project.id}`, project.title]),
  );
  const subtitleOf = (thread: EnvironmentThreadShell) => {
    const lastMs = tidyLastActivityMs(thread);
    return [
      projectTitles.get(`${thread.environmentId}:${thread.projectId}`) ?? null,
      lastMs === null ? null : relativeTime(new Date(lastMs).toISOString(), nowMs, messages),
    ]
      .filter((part) => part !== null)
      .join(" · ");
  };

  const workReview = useTodayWorkReview({
    active: reviewWork,
    threads,
    busy,
    setBusy,
    describe: subtitleOf,
    onOpen: (thread) => onOpenThread(thread.environmentId, thread.id),
  });

  const retitleCandidates = sortByRecentActivity(
    threads.filter(
      (thread) =>
        titleRegenerationEnvironmentIds.has(thread.environmentId) && isRetitleCandidate(thread),
    ),
  );
  const retitleCandidatesByKey = new Map(
    retitleCandidates.map((thread) => [threadKey(thread), thread]),
  );
  // Keep the reviewed rows ahead of newer arrivals as the live list changes.
  const retitleBatch = (
    reviewedRetitleKeys === null
      ? retitleCandidates
      : [
          ...[...reviewedRetitleKeys]
            .map((key) => retitleCandidatesByKey.get(key))
            .filter((thread) => thread !== undefined),
          ...retitleCandidates.filter((thread) => !reviewedRetitleKeys.has(threadKey(thread))),
        ]
  ).slice(0, TIDY_RETITLE_BATCH_LIMIT);
  const retitleSelected = retitleBatch.filter((thread) => retitlePicked.has(threadKey(thread)));
  const suggestions = sortByRecentActivity(
    threads.filter((thread) =>
      isArchiveRecommendation(thread, {
        nowMs,
        idleDays,
        lastVisitedAt: thread.lastVisitedAt ?? undefined,
        ready: resolveThreadListV2Status(thread) === "ready",
      }),
    ),
  );
  const archiveSelected = suggestions.filter((thread) => archivePicked.has(threadKey(thread)));

  const markHandled = (targets: ReadonlyArray<EnvironmentThreadShell>) => {
    if (targets.length === 0) return;
    setHandled((current) => new Set([...current, ...targets.map(threadKey)]));
  };

  const runRetitle = async () => {
    const targets = retitleSelected;
    if (targets.length === 0 || busy) return;
    setBusy(true);
    const results = await runWithConcurrency(targets, BATCH_CONCURRENCY, async (thread) => {
      const outcome = await regenerateTitle({
        environmentId: thread.environmentId,
        input: { threadId: thread.id },
      });
      if (outcome._tag === "Success") {
        return { thread, status: outcome.value?.status ?? ("unchanged" as const) };
      }
      return {
        thread,
        status: isAtomCommandInterrupted(outcome) ? ("interrupted" as const) : ("failed" as const),
      };
    });
    const succeeded = results
      .filter((entry) => entry.status === "renamed" || entry.status === "unchanged")
      .map((entry) => entry.thread);
    const renamed = results.filter((entry) => entry.status === "renamed").length;
    const failed = results.filter((entry) => entry.status === "failed").length;
    markHandled(succeeded);
    setBusy(false);
    if (renamed > 0) void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    const message = [
      gt("{count, plural, one {Renamed {count} thread} other {Renamed {count} threads}}", {
        count: renamed,
      }),
      failed > 0
        ? gt("{count, plural, one {{count} failed} other {{count} failed}}", { count: failed })
        : null,
    ]
      .filter((part) => part !== null)
      .join(" · ");
    onToast({ message, tone: failed > 0 && renamed === 0 ? "danger" : "default" });
  };

  const undoArchive = async (archivedThreads: ReadonlyArray<EnvironmentThreadShell>) => {
    if (archivedThreads.length === 0 || busy) return;
    setBusy(true);
    const outcomes = await runWithConcurrency(
      archivedThreads,
      BATCH_CONCURRENCY,
      async (thread) => {
        const outcome = await unarchive({
          environmentId: thread.environmentId,
          input: { threadId: thread.id },
        });
        return { thread, ok: outcome._tag === "Success" };
      },
    );
    const restored = outcomes.filter((entry) => entry.ok).map((entry) => entry.thread);
    const failed = outcomes.length - restored.length;
    for (const environmentId of new Set(restored.map((thread) => thread.environmentId))) {
      refreshArchivedThreadsForEnvironment(environmentId);
    }
    if (restored.length > 0) {
      const restoredKeys = new Set(restored.map(threadKey));
      setHandled((current) => new Set([...current].filter((key) => !restoredKeys.has(key))));
    }
    setBusy(false);
    if (failed === 0) {
      onToast({ message: gt("Archive undone"), tone: "success" });
    } else if (restored.length > 0) {
      onToast({
        message: gt("Restored {restored} · {failed} failed", {
          restored: restored.length,
          failed,
        }),
        tone: "danger",
      });
    } else {
      onToast({ message: gt("Could not undo archive"), tone: "danger" });
    }
  };

  const runArchive = async () => {
    const targets = archiveSelected;
    if (targets.length === 0 || busy) return;
    setBusy(true);
    const outcomes = await runWithConcurrency(targets, BATCH_CONCURRENCY, async (thread) => {
      const outcome = await archive({
        environmentId: thread.environmentId,
        input: { threadId: thread.id },
      });
      if (outcome._tag === "Success") return { thread, status: "archived" as const };
      return {
        thread,
        status: isAtomCommandInterrupted(outcome) ? ("interrupted" as const) : ("failed" as const),
      };
    });
    const archived = outcomes
      .filter((entry) => entry.status === "archived")
      .map((entry) => entry.thread);
    const failed = outcomes.filter((entry) => entry.status === "failed").length;
    for (const environmentId of new Set(archived.map((thread) => thread.environmentId))) {
      refreshArchivedThreadsForEnvironment(environmentId);
    }
    markHandled(archived);
    setArchivePicked(new Set());
    setBusy(false);
    if (archived.length > 0) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }
    const message = [
      gt("{count, plural, one {Archived {count} thread} other {Archived {count} threads}}", {
        count: archived.length,
      }),
      failed > 0
        ? gt("{count, plural, one {{count} failed} other {{count} failed}}", { count: failed })
        : null,
    ]
      .filter((part) => part !== null)
      .join(" · ");
    onToast({
      message,
      tone: failed > 0 && archived.length === 0 ? "danger" : "default",
      ...(archived.length > 0
        ? {
            action: {
              label: gt("Undo"),
              onPress: () => {
                void undoArchive(archived);
              },
            },
          }
        : {}),
    });
  };

  const allRetitleSelected =
    retitleBatch.length > 0 && retitleSelected.length === retitleBatch.length;
  const allArchiveSelected =
    suggestions.length > 0 && archiveSelected.length === suggestions.length;

  const summary = gt("{renames} to rename · {archives} to archive", {
    renames: retitleBatch.length,
    archives: suggestions.length,
  });

  const content =
    !open && !reviewWork && threads.length === 0 ? null : (
      <View className="gap-5">
        <ListSection title={gt("Tidy threads")}>
          <ListRow
            icon="checkmark.circle"
            label={reviewWork ? gt("Close work review") : gt("Review selected threads")}
            disabled={busy}
            onPress={() => {
              setReviewedRetitleKeys(null);
              if (reviewWork) workReview.reset();
              setReviewWork(!reviewWork);
            }}
          />
          <ListRow
            icon="paintbrush"
            label={open ? gt("Hide suggestions") : gt("Review suggestions")}
            description={summary}
            disabled={busy}
            onPress={() => {
              if (reviewWork) workReview.reset();
              setReviewWork(false);
              if (open) {
                setReviewedRetitleKeys(null);
              } else {
                const keys = new Set(retitleBatch.map(threadKey));
                setReviewedRetitleKeys(keys);
                setRetitlePicked(keys);
              }
            }}
          />
        </ListSection>
        {workReview.content}
        {open && !reviewWork ? (
          <>
            <ListSection
              title={gt("Rename ({count})", { count: retitleBatch.length })}
              trailing={
                retitleBatch.length > 0 ? (
                  <Button
                    tone="text"
                    size="compact"
                    disabled={busy}
                    label={allRetitleSelected ? gt("Clear") : gt("Select all")}
                    onPress={() => {
                      if (allRetitleSelected) {
                        setRetitlePicked(new Set());
                      } else {
                        const keys = retitleBatch.map(threadKey);
                        setReviewedRetitleKeys((current) => new Set([...(current ?? []), ...keys]));
                        setRetitlePicked(new Set(keys));
                      }
                    }}
                  />
                ) : undefined
              }
              footer={gt(
                "Titles T3 generated before the conversation moved on. Each rename is one title-model call.",
              )}
            >
              {retitleBatch.length === 0 ? (
                <View className="min-h-11 justify-center px-4 py-3">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {gt("Every title is current")}
                  </Text>
                </View>
              ) : (
                <>
                  {retitleBatch.map((thread) => (
                    <TidySelectableRow
                      key={threadKey(thread)}
                      title={thread.title}
                      subtitle={subtitleOf(thread)}
                      selected={retitlePicked.has(threadKey(thread))}
                      disabled={busy}
                      onToggle={() => {
                        const key = threadKey(thread);
                        setReviewedRetitleKeys((current) =>
                          current?.has(key) ? current : new Set([...(current ?? []), key]),
                        );
                        setRetitlePicked((current) => toggledKey(current, key));
                      }}
                      onOpen={() => onOpenThread(thread.environmentId, thread.id)}
                    />
                  ))}
                  <ListActionRow
                    icon="square.and.pencil"
                    label={gt(
                      "{count, plural, one {Rename {count} thread} other {Rename {count} threads}}",
                      { count: retitleSelected.length },
                    )}
                    loading={busy}
                    disabled={retitleSelected.length === 0}
                    onPress={() => void runRetitle()}
                  />
                </>
              )}
            </ListSection>
            <View className="gap-2">
              <Text textRole="footnote" className="px-2 font-t3-medium text-foreground-muted">
                {gt("Suggest archiving threads idle for")}
              </Text>
              <SegmentedControl
                options={TIDY_IDLE_DAY_CHOICES.map((days) => ({
                  value: days,
                  label: gt("{days} days", { days }),
                }))}
                selected={idleDays}
                onSelect={setIdleDays}
              />
            </View>
            <ListSection
              title={gt("Archive ({count})", { count: suggestions.length })}
              trailing={
                suggestions.length > 0 ? (
                  <Button
                    tone="text"
                    size="compact"
                    disabled={busy}
                    label={allArchiveSelected ? gt("Clear") : gt("Select all")}
                    onPress={() => {
                      if (allArchiveSelected) {
                        setArchivePicked(new Set());
                      } else {
                        setArchivePicked(new Set(suggestions.map(threadKey)));
                      }
                    }}
                  />
                ) : undefined
              }
              footer={gt(
                "Finished, seen, and idle. Pinned and snoozed threads are never suggested.",
              )}
            >
              {suggestions.length === 0 ? (
                <View className="min-h-11 justify-center px-4 py-3">
                  <Text textRole="footnote" className="text-foreground-muted">
                    {gt("Nothing to archive")}
                  </Text>
                </View>
              ) : (
                <>
                  {suggestions.map((thread) => (
                    <TidySelectableRow
                      key={threadKey(thread)}
                      title={thread.title}
                      subtitle={subtitleOf(thread)}
                      selected={archivePicked.has(threadKey(thread))}
                      disabled={busy}
                      onToggle={() =>
                        setArchivePicked((current) => toggledKey(current, threadKey(thread)))
                      }
                      onOpen={() => onOpenThread(thread.environmentId, thread.id)}
                    />
                  ))}
                  <ListActionRow
                    icon="archivebox"
                    label={gt(
                      "{count, plural, one {Archive {count} thread} other {Archive {count} threads}}",
                      { count: archiveSelected.length },
                    )}
                    loading={busy}
                    disabled={archiveSelected.length === 0}
                    onPress={() => void runArchive()}
                  />
                </>
              )}
            </ListSection>
          </>
        ) : null}
      </View>
    );
  return props.renderLayout ? (
    props.renderLayout(content, workReview.footer)
  ) : (
    <>
      {content}
      {workReview.footer}
    </>
  );
}
