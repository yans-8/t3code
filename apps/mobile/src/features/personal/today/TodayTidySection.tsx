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
import { useGT, useMessages } from "gt-react-native";
import { useMemo, useState } from "react";
import { View } from "react-native";

import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { SegmentedControl } from "../../../components/ui/SegmentedControl";
import { SelectionRow } from "../../../components/ui/SelectionRow";
import { relativeTime } from "../../../lib/time";
import { refreshArchivedThreadsForEnvironment } from "../../archive/useArchivedThreadSnapshots";
import { resolveThreadListV2Status } from "../../threads/threadListV2";
import {
  connectedEnvironmentIdsAtom,
  threadListEnvironmentsAtom,
} from "../../../state/presentation";
import { useEnvironmentsWithScope } from "../../../state/session";
import { threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { toggledKey } from "./today.logic";

const threadKey = (thread: Pick<EnvironmentThreadShell, "environmentId" | "id">) =>
  `${thread.environmentId}:${thread.id}`;

type TidyResult =
  | { readonly kind: "renamed"; readonly renamed: number; readonly failed: number }
  | {
      readonly kind: "archived";
      readonly threads: ReadonlyArray<EnvironmentThreadShell>;
      readonly failed: number;
      readonly undone: boolean;
    };

/**
 * Renames threads whose generated title fell behind the conversation (one title-model call each,
 * at most 20, only on tap) and suggests archiving finished threads idle for a while, which Yan
 * ticks himself.
 */
export function TodayTidySection(props: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly nowMs: number;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [open, setOpen] = useState(false);
  const [idleDays, setIdleDays] = useState<TidyIdleDays>(DEFAULT_TIDY_IDLE_DAYS);
  // Every rename candidate starts ticked; archive suggestions start unticked.
  const [retitleSkipped, setRetitleSkipped] = useState<ReadonlySet<string>>(() => new Set());
  const [archivePicked, setArchivePicked] = useState<ReadonlySet<string>>(() => new Set());
  const [handled, setHandled] = useState<ReadonlySet<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<TidyResult | null>(null);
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

  const { nowMs } = props;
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

  const retitleBatch = sortByRecentActivity(
    threads.filter(
      (thread) =>
        titleRegenerationEnvironmentIds.has(thread.environmentId) && isRetitleCandidate(thread),
    ),
  ).slice(0, TIDY_RETITLE_BATCH_LIMIT);
  const retitleSelected = retitleBatch.filter((thread) => !retitleSkipped.has(threadKey(thread)));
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

  const markHandled = (targets: ReadonlyArray<EnvironmentThreadShell>) =>
    setHandled((current) => new Set([...current, ...targets.map(threadKey)]));

  const runRetitle = async () => {
    const targets = retitleSelected;
    if (targets.length === 0) return;
    setBusy(true);
    markHandled(targets);
    const outcomes = await Promise.all(
      targets.map(async (thread) => {
        const outcome = await regenerateTitle({
          environmentId: thread.environmentId,
          input: { threadId: thread.id },
        });
        if (outcome._tag === "Success") return outcome.value?.status ?? "unchanged";
        return isAtomCommandInterrupted(outcome) ? "unchanged" : "failed";
      }),
    );
    setBusy(false);
    setResult({
      kind: "renamed",
      renamed: outcomes.filter((status) => status === "renamed").length,
      failed: outcomes.filter((status) => status === "failed").length,
    });
  };

  const runArchive = async () => {
    const targets = archiveSelected;
    if (targets.length === 0) return;
    setBusy(true);
    const archived: EnvironmentThreadShell[] = [];
    let failed = 0;
    for (const thread of targets) {
      const outcome = await archive({
        environmentId: thread.environmentId,
        input: { threadId: thread.id },
      });
      if (outcome._tag === "Success") archived.push(thread);
      else if (!isAtomCommandInterrupted(outcome)) failed += 1;
    }
    for (const environmentId of new Set(archived.map((thread) => thread.environmentId))) {
      refreshArchivedThreadsForEnvironment(environmentId);
    }
    markHandled(archived);
    setArchivePicked(new Set());
    setBusy(false);
    setResult({ kind: "archived", threads: archived, failed, undone: false });
  };

  const undoArchive = async () => {
    if (result?.kind !== "archived" || result.undone) return;
    setBusy(true);
    for (const thread of result.threads) {
      await unarchive({ environmentId: thread.environmentId, input: { threadId: thread.id } });
    }
    for (const environmentId of new Set(result.threads.map((thread) => thread.environmentId))) {
      refreshArchivedThreadsForEnvironment(environmentId);
    }
    const restored = new Set(result.threads.map(threadKey));
    setHandled((current) => new Set([...current].filter((key) => !restored.has(key))));
    setResult({ ...result, undone: true });
    setBusy(false);
  };

  const resultLine =
    result === null
      ? null
      : result.kind === "renamed"
        ? [
            gt("{count, plural, one {Renamed {count} thread} other {Renamed {count} threads}}", {
              count: result.renamed,
            }),
            result.failed > 0
              ? gt("{count, plural, one {{count} failed} other {{count} failed}}", {
                  count: result.failed,
                })
              : null,
          ]
            .filter((part) => part !== null)
            .join(" · ")
        : result.undone
          ? gt("Archive undone")
          : [
              gt(
                "{count, plural, one {Archived {count} thread} other {Archived {count} threads}}",
                { count: result.threads.length },
              ),
              result.failed > 0
                ? gt("{count, plural, one {{count} failed} other {{count} failed}}", {
                    count: result.failed,
                  })
                : null,
            ]
              .filter((part) => part !== null)
              .join(" · ");

  const summary = gt("{renames} to rename · {archives} to archive", {
    renames: retitleBatch.length,
    archives: suggestions.length,
  });

  return (
    <View className="gap-5">
      <ListSection title={gt("Tidy threads")}>
        <ListRow
          icon="paintbrush"
          label={open ? gt("Hide suggestions") : gt("Review suggestions")}
          description={summary}
          onPress={() => setOpen((current) => !current)}
        />
        {resultLine !== null ? (
          <View className="flex-row items-center justify-between gap-3 border-t border-border-subtle px-4">
            <Text textRole="footnote" className="min-h-11 flex-1 py-3 text-foreground-muted">
              {resultLine}
            </Text>
            {result?.kind === "archived" && !result.undone && result.threads.length > 0 ? (
              <Button
                label={gt("Undo")}
                tone="text"
                disabled={busy}
                onPress={() => void undoArchive()}
              />
            ) : null}
          </View>
        ) : null}
      </ListSection>
      {open ? (
        <>
          <ListSection
            title={gt("Rename ({count})", { count: retitleBatch.length })}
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
                  <SelectionRow
                    key={threadKey(thread)}
                    role="checkbox"
                    title={thread.title}
                    subtitle={subtitleOf(thread)}
                    selected={!retitleSkipped.has(threadKey(thread))}
                    disabled={busy}
                    onPress={() =>
                      setRetitleSkipped((current) => toggledKey(current, threadKey(thread)))
                    }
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
            footer={gt("Finished, seen, and idle. Pinned and snoozed threads are never suggested.")}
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
                  <SelectionRow
                    key={threadKey(thread)}
                    role="checkbox"
                    title={thread.title}
                    subtitle={subtitleOf(thread)}
                    selected={archivePicked.has(threadKey(thread))}
                    disabled={busy}
                    onPress={() =>
                      setArchivePicked((current) => toggledKey(current, threadKey(thread)))
                    }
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
}
