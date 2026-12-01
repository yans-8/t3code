import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { AuthOrchestrationOperateScope, type ModelSelection } from "@t3tools/contracts";
import { Link } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { useState } from "react";

import { useEnvironmentSettings } from "../../hooks/useSettings";
import { useThreadActions } from "../../hooks/useThreadActions";
import { modelPresetMode, modelPresetSlots } from "../../modelPresets";
import { providerInstanceEntriesFor, type ProviderInstanceEntry } from "../../providerInstances";
import { readThreadShell, useThreadError, useThreadProjection } from "../../state/entities";
import { useEnvironmentProviders } from "../../state/environments";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useOrchestrationCommand } from "../../state/use-orchestration-command";
import { buildThreadRouteParams } from "../../threadRoutes";
import { Button } from "../ui/button";
import { Checkbox } from "../ui/checkbox";
import { DialogFooter, DialogPanel } from "../ui/dialog";
import { Input } from "../ui/input";
import { recommendModelPreset } from "../usage/recommendModelPreset";
import { SONAM_CODEX_ACCOUNT } from "../usage/usageLimitVisibility";
import { assessTidyWork, canReviewTidyWork, tidyWorkBlocker } from "./tidyWork";

const PAGE_SIZE = 10;

type Action = { kind: "archive" } | { kind: "switch"; selection: ModelSelection; label: string };
type Selection = { thread: EnvironmentThreadShell; action: Action };

const refOf = (thread: EnvironmentThreadShell) => scopeThreadRef(thread.environmentId, thread.id);
const keyOf = (thread: EnvironmentThreadShell) => scopedThreadKey(refOf(thread));

function catalogPresets(entries: readonly ProviderInstanceEntry[], mode: string) {
  return entries.flatMap((entry) => {
    const codex = entry.driverKind === "codex";
    const deep = mode === "deep build";
    const family = codex ? (deep ? "astra" : "sol") : deep || mode === "build" ? "opus" : "sonnet";
    const model = entry.models.find(
      (candidate) => !candidate.isLegacy && !candidate.isCustom && candidate.slug.includes(family),
    );
    if (!model) return [];
    const id = codex ? "reasoningEffort" : "effort";
    const value = deep ? "high" : mode === "quick" && codex ? "low" : "medium";
    const effort = model.capabilities?.optionDescriptors?.find(
      (descriptor) => descriptor.id === id,
    );
    return [
      {
        id: entry.instanceId,
        name: mode,
        modelSelection: {
          instanceId: entry.instanceId,
          model: model.slug,
          ...(effort?.type === "select" && effort.options.some((option) => option.id === value)
            ? { options: [{ id, value }] }
            : {}),
        },
      },
    ];
  });
}

export function TidyWorkReview({
  threads,
  describeThread,
  onNavigate,
  onPreviewChange,
}: {
  threads: readonly EnvironmentThreadShell[];
  describeThread: (thread: EnvironmentThreadShell) => string;
  onNavigate: () => void;
  onPreviewChange: (preview: boolean) => void;
}) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");
  const [pickerPage, setPickerPage] = useState(0);
  const [reviewPage, setReviewPage] = useState(0);
  const [batch, setBatch] = useState<readonly EnvironmentThreadShell[] | null>(null);
  const gt = useGT();
  const providers = useEnvironmentProviders();
  const candidates = threads
    .filter(canReviewTidyWork)
    .toSorted(
      (a, b) =>
        Number(b.providerInstanceId === SONAM_CODEX_ACCOUNT) -
          Number(a.providerInstanceId === SONAM_CODEX_ACCOUNT) ||
        b.updatedAt.localeCompare(a.updatedAt),
    );
  const selectedThreads = candidates.filter((thread) => picked.has(keyOf(thread)));

  if (batch !== null) {
    return (
      <WorkReviewPage
        threads={batch.slice(reviewPage * PAGE_SIZE, (reviewPage + 1) * PAGE_SIZE)}
        onNavigate={onNavigate}
        pageLabel={gt("{first}–{last} of {total} selected threads", {
          first: reviewPage * PAGE_SIZE + 1,
          last: Math.min(batch.length, (reviewPage + 1) * PAGE_SIZE),
          total: batch.length,
        })}
        previous={reviewPage > 0 ? () => setReviewPage(reviewPage - 1) : undefined}
        next={
          (reviewPage + 1) * PAGE_SIZE < batch.length
            ? () => setReviewPage(reviewPage + 1)
            : undefined
        }
        close={() => {
          setBatch(null);
          onPreviewChange(false);
        }}
      />
    );
  }

  const search = query.trim().toLowerCase();
  const filtered = candidates.flatMap((thread) => {
    const account = providers
      .get(thread.environmentId)
      ?.find(({ instanceId }) => instanceId === thread.providerInstanceId)?.displayName;
    const detail = [account, describeThread(thread)].filter(Boolean).join(" · ");
    return `${thread.title} ${detail}`.toLowerCase().includes(search) ? [{ thread, detail }] : [];
  });
  const perPage = 24;
  return (
    <>
      <DialogPanel>
        <Input
          aria-label={gt("Search threads")}
          placeholder={gt("Search by thread, project, or account")}
          value={query}
          onChange={(event) => {
            setQuery(event.currentTarget.value);
            setPickerPage(0);
          }}
        />
        {filtered.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {search ? gt("No threads match your search.") : gt("No open threads to review.")}
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-lg border border-border">
            {filtered
              .slice(pickerPage * perPage, (pickerPage + 1) * perPage)
              .map(({ thread, detail }) => {
                const key = keyOf(thread);
                return (
                  <li key={key}>
                    <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-accent/60">
                      <Checkbox
                        checked={picked.has(key)}
                        aria-label={gt("Choose {title}", { title: thread.title })}
                        onCheckedChange={(checked) =>
                          setPicked((previous) => {
                            const next = new Set(previous);
                            if (checked) next.add(key);
                            else next.delete(key);
                            return next;
                          })
                        }
                      />
                      <span className="min-w-0">
                        <span className="block break-words text-sm font-medium">
                          {thread.title}
                        </span>
                        {detail ? (
                          <span className="block break-words text-xs text-muted-foreground">
                            {detail}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  </li>
                );
              })}
          </ul>
        )}
      </DialogPanel>
      <DialogFooter className="items-center">
        <span className="me-auto text-sm text-muted-foreground" aria-live="polite">
          {gt("{count} selected", { count: selectedThreads.length })}
        </span>
        {filtered.length > perPage ? (
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={pickerPage === 0}
              onClick={() => setPickerPage(pickerPage - 1)}
            >
              <T>Previous</T>
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={(pickerPage + 1) * perPage >= filtered.length}
              onClick={() => setPickerPage(pickerPage + 1)}
            >
              <T>Next</T>
            </Button>
          </>
        ) : null}
        <Button
          disabled={selectedThreads.length === 0}
          onClick={() => {
            setBatch(selectedThreads);
            setReviewPage(0);
            onPreviewChange(true);
          }}
        >
          <T>Preview selected threads</T>
        </Button>
      </DialogFooter>
    </>
  );
}

function WorkReviewPage(props: {
  threads: readonly EnvironmentThreadShell[];
  onNavigate: () => void;
  pageLabel: string;
  previous: (() => void) | undefined;
  next: (() => void) | undefined;
  close: () => void;
}) {
  const gt = useGT();
  const { archiveThread } = useThreadActions();
  const switchAccount = useOrchestrationCommand(threadEnvironment.setModelSelection);
  const [now] = useState(Date.now);
  const [selected, setSelected] = useState<ReadonlyMap<string, Selection>>(new Map());
  const [results, setResults] = useState<ReadonlyMap<string, string>>(new Map());
  const [applying, setApplying] = useState(false);

  const apply = async () => {
    setApplying(true);
    for (const entry of selected) {
      const [key, { thread, action }] = entry;
      const ref = refOf(thread);
      const current = readThreadShell(ref);
      let status = gt("Thread changed. Open a new preview.");
      if (
        current?.updatedAt === thread.updatedAt &&
        current.providerInstanceId === thread.providerInstanceId &&
        current.latestRun?.runId === thread.latestRun?.runId &&
        !tidyWorkBlocker(current, Date.now())
      ) {
        try {
          const result =
            action.kind === "archive"
              ? await archiveThread(ref, { navigate: false })
              : await switchAccount({
                  environmentId: ref.environmentId,
                  input: { threadId: ref.threadId, modelSelection: action.selection },
                });
          status =
            result._tag === "Success"
              ? action.kind === "archive"
                ? gt("Archived")
                : gt("Account switched")
              : gt("Could not apply this change");
        } catch {
          status = gt("Could not apply this change");
        }
      }
      setResults((previous) => new Map(previous).set(key, status));
    }
    setSelected(new Map());
    setApplying(false);
  };

  return (
    <>
      <DialogPanel>
        <ul className="divide-y divide-border">
          {props.threads.map((thread) => {
            const key = keyOf(thread);
            return (
              <WorkReviewRow
                key={key}
                thread={thread}
                now={now}
                selected={selected.get(key)}
                result={results.get(key)}
                applying={applying}
                onNavigate={props.onNavigate}
                select={(selection) => {
                  setSelected((previous) => {
                    const next = new Map(previous);
                    if (selection) next.set(key, selection);
                    else next.delete(key);
                    return next;
                  });
                }}
              />
            );
          })}
        </ul>
      </DialogPanel>
      <DialogFooter className="items-center">
        <span className="me-auto text-xs text-muted-foreground">{props.pageLabel}</span>
        <Button
          size="xs"
          variant="ghost"
          disabled={applying || !props.previous}
          onClick={props.previous}
        >
          <T>Previous</T>
        </Button>
        <Button size="xs" variant="ghost" disabled={applying || !props.next} onClick={props.next}>
          <T>Next</T>
        </Button>
        <Button size="xs" variant="ghost" disabled={applying} onClick={props.close}>
          <T>Back to selection</T>
        </Button>
        <Button size="sm" disabled={applying || selected.size === 0} onClick={() => void apply()}>
          {applying ? gt("Applying…") : gt("Approve {count} selected", { count: selected.size })}
        </Button>
      </DialogFooter>
    </>
  );
}

function WorkReviewRow(props: {
  thread: EnvironmentThreadShell;
  now: number;
  selected: Selection | undefined;
  result: string | undefined;
  applying: boolean;
  onNavigate: () => void;
  select: (selection: Selection | null) => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { thread } = props;
  const ref = refOf(thread);
  const projection = useThreadProjection(ref)?.projection;
  const loadError = useThreadError(ref);
  const settings = useEnvironmentSettings(ref.environmentId);
  const providers = useEnvironmentProviders().get(ref.environmentId) ?? [];
  const writable = useEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope);
  const review = assessTidyWork(thread, projection?.messages ?? []);
  const blocker = tidyWorkBlocker(thread, props.now);
  let action: Action | undefined;
  let recommendation = loadError
    ? gt("Could not read conversation")
    : !projection
      ? gt("Reading conversation…")
      : gt("Review before making changes");
  if (blocker) recommendation = m(blocker);
  else if (review?.status === "waiting") recommendation = gt("Waiting on a dependency");
  else if (review?.status === "save") recommendation = gt("Save the outcome before archiving");
  else if (review?.status === "done") {
    action = { kind: "archive" };
    recommendation = gt("Archive completed work");
  } else if (
    review?.status === "open" &&
    review.kind &&
    thread.providerInstanceId === SONAM_CODEX_ACCOUNT
  ) {
    const entries = providerInstanceEntriesFor(providers, settings, thread.projectId).filter(
      ({ instanceId }) =>
        instanceId === "codex" || (instanceId === "claudeAgent" && review.kind !== "operations"),
    );
    const mode = review.kind === "operations" ? "build" : review.kind;
    const slot =
      modelPresetSlots(settings.modelPresets, entries).find(
        ({ name }) => modelPresetMode(name) === mode,
      ) ?? modelPresetSlots(catalogPresets(entries, mode), entries)[0];
    const target = slot ? recommendModelPreset(slot, entries, props.now, undefined, m) : undefined;
    if (target && (target.spare === null || target.spare >= 0)) {
      action = {
        kind: "switch",
        selection: target.preset.modelSelection,
        label: target.state.summary,
      };
      recommendation = gt("Switch to {selection}", { selection: action.label });
    } else {
      recommendation = gt("Review available accounts and presets");
    }
  }

  // Keep the approved destination visible if the provider catalog changes after selection.
  const displayed = props.selected?.action ?? action;
  const label =
    displayed?.kind === "switch"
      ? gt("Switch to {selection}", { selection: displayed.label })
      : displayed?.kind === "archive"
        ? gt("Archive completed work")
        : recommendation;
  return (
    <li className="grid gap-3 py-4 text-sm sm:grid-cols-[minmax(0,1fr)_minmax(14rem,0.65fr)] sm:gap-6">
      <div className="min-w-0">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium break-words">{thread.title}</span>
          <Link
            to="/$environmentId/$threadId"
            params={buildThreadRouteParams(ref)}
            className="text-xs text-muted-foreground underline-offset-4 hover:underline focus-visible:underline"
            onClick={props.onNavigate}
          >
            <T>Open thread</T>
          </Link>
        </div>
        {review ? (
          <p className="mt-1 text-xs break-words text-muted-foreground">
            {m(review.work)} · {review.evidence}
          </p>
        ) : null}
      </div>
      {displayed && !props.result ? (
        <label className="flex items-start gap-2 rounded-md border border-border px-3 py-2">
          <Checkbox
            className="mt-0.5"
            checked={props.selected !== undefined}
            disabled={props.applying || !writable}
            aria-label={gt("Select change for {title}", { title: thread.title })}
            onCheckedChange={(checked) =>
              props.select(checked && action ? { thread, action } : null)
            }
          />
          <span>{label}</span>
        </label>
      ) : (
        <p className="px-3 py-2 text-muted-foreground">{props.result ?? label}</p>
      )}
    </li>
  );
}
