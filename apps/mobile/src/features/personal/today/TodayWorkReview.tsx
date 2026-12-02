import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  AuthOrchestrationOperateScope,
  type ModelSelection,
  type ServerConfig,
} from "@t3tools/contracts";
import { modelAccountRecommendationCapacity } from "@t3tools/shared/usageLimits";
import * as Option from "effect/Option";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { TextInput, View } from "react-native";
import { Button } from "../../../components/ui/Button";
import { ListSection } from "../../../components/ui/ListSection";
import { ListRow } from "../../../components/ui/ListRow";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { AppText } from "../../../components/ui/AppText";
import { SelectionRow } from "../../../components/ui/SelectionRow";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentServerConfigsAtom } from "../../../state/server";
import {
  environmentThreadShells,
  threadEnvironment,
  useEnvironmentThread,
} from "../../../state/threads";
import { readEnvironmentScope } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
import { refreshArchivedThreadsForEnvironment } from "../../archive/useArchivedThreadSnapshots";
import { resolveRecommendedModelPresets } from "../presets/recommendedModelPresets";
import { modelSelectionsEqual } from "@t3tools/shared/model";
import { modelPresetOptionLabels } from "@t3tools/client-runtime/personal/model-presets";
import { assessTidyWork, canReviewTidyWork, tidyWorkBlocker } from "./tidyWork";
import { toggledKey } from "./today.logic";

const keyOf = (thread: EnvironmentThreadShell) => JSON.stringify([thread.environmentId, thread.id]);
type Action = { kind: "archive" } | { kind: "switch"; workKind: string; selection: ModelSelection };
type Change = { thread: EnvironmentThreadShell; action: Action; label: string };

function switchTarget(
  config: ServerConfig | undefined,
  thread: EnvironmentThreadShell,
  kind: string,
  now: number,
) {
  if (!config || thread.providerInstanceId !== "codex_codex_sonam") return;
  const providers = config.providers.filter((provider) => {
    if (
      provider.instanceId !== "codex" &&
      (provider.instanceId !== "claudeAgent" || kind === "operations")
    )
      return false;
    const age = now - Date.parse(provider.usageLimits?.checkedAt ?? "");
    return age >= 0 && age <= 30 * 60_000 && !provider.usageLimits?.unavailable;
  });
  const mode = kind === "deep build" ? "deep" : kind === "quick" ? "quick" : "work";
  const target = resolveRecommendedModelPresets(
    { ...config, providers },
    thread.projectId,
    null,
    now,
  ).find((preset) => preset.mode === mode);
  if (!target) return;
  const { provider, selection } = target;
  const hasReset = provider.usageLimits?.windows.some(
    (window) =>
      (provider.driver !== "codex" || window.kind === "weekly") &&
      (!window.modelIds || window.modelIds.includes(selection.model)) &&
      (!window.providerIds || window.providerIds.includes(selection.model.split("/")[0] ?? "")) &&
      Date.parse(window.resetsAt ?? "") > now,
  );
  const capacity = modelAccountRecommendationCapacity(provider, selection.model, now);
  if (!hasReset || capacity?.spendable == null || capacity.spendable < 0) return;
  const model = provider.models.find((entry) => entry.slug === selection.model);
  const label = [
    provider.displayName ?? provider.instanceId,
    model?.name ?? selection.model,
    ...modelPresetOptionLabels(selection, model?.capabilities?.optionDescriptors ?? []),
  ].join(" · ");
  return { selection, label };
}

function WorkRow(props: {
  thread: EnvironmentThreadShell;
  now: number;
  selected: Change | undefined;
  result: string | undefined;
  busy: boolean;
  onPick: (change: Change | null) => void;
  onOpen: () => void;
}) {
  const gt = useGT();
  const m = useMessages();
  const { thread } = props;
  const state = useEnvironmentThread(thread.environmentId, thread.id);
  const config = useAtomValue(environmentServerConfigsAtom).get(thread.environmentId);
  const projection = Option.getOrNull(state.data);
  const review = assessTidyWork(thread, projection?.messages ?? []);
  const blocker = tidyWorkBlocker(thread, props.now);
  let action: Action | undefined;
  let label = gt("Review before making changes");
  if (blocker) label = m(blocker);
  else if (Option.isSome(state.error)) label = gt("Could not read conversation");
  else if (state.status !== "live") label = gt("Reading conversation…");
  else if (review?.status === "waiting") label = gt("Waiting on a dependency");
  else if (review?.status === "save") label = gt("Save the outcome before archiving");
  else if (review?.status === "done") {
    label = gt("Archive completed work");
    action = { kind: "archive" };
  } else if (
    review?.status === "open" &&
    review.kind &&
    thread.providerInstanceId === "codex_codex_sonam"
  ) {
    const target = switchTarget(config, thread, review.kind, props.now);
    if (target) {
      label = gt("Switch to {selection}", {
        selection: target.label,
      });
      action = { kind: "switch", workKind: review.kind, selection: target.selection };
    } else label = gt("Review available accounts and presets");
  }
  const change = action && { thread, action, label };
  return (
    <View>
      <ListRow
        label={thread.title}
        description={review ? m(review.work) + " · " + review.evidence : undefined}
        onPress={props.onOpen}
      />
      {props.result || (!change && !props.selected) ? (
        <AppText className="px-4 pb-3 text-foreground-muted">{props.result ?? label}</AppText>
      ) : (
        <SelectionRow
          title={props.selected?.label ?? label}
          role="checkbox"
          selected={!!props.selected}
          disabled={props.busy || !!props.result || (!props.selected && !change)}
          onPress={() => props.onPick(props.selected ? null : (change ?? null))}
        />
      )}
    </View>
  );
}

export function useTodayWorkReview(props: {
  active: boolean;
  threads: readonly EnvironmentThreadShell[];
  busy: boolean;
  setBusy: (busy: boolean) => void;
  describe: (thread: EnvironmentThreadShell) => string;
  onOpen: (thread: EnvironmentThreadShell) => void;
}) {
  const gt = useGT();
  const configs = useAtomValue(environmentServerConfigsAtom);
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [batch, setBatch] = useState<readonly EnvironmentThreadShell[] | null>(null);
  const [selected, setSelected] = useState<ReadonlyMap<string, Change>>(new Map());
  const [results, setResults] = useState<ReadonlyMap<string, string>>(new Map());
  const { busy, setBusy } = props;
  const [now, setNow] = useState(Date.now);
  const archive = useAtomCommand(threadEnvironment.archive, { reportFailure: false });
  const switchAccount = useAtomCommand(threadEnvironment.setModelSelection, {
    reportFailure: false,
  });
  const candidates = (props.active ? props.threads : [])
    .filter(canReviewTidyWork)
    .sort(
      (a, b) =>
        Number(b.providerInstanceId === "codex_codex_sonam") -
          Number(a.providerInstanceId === "codex_codex_sonam") ||
        b.updatedAt.localeCompare(a.updatedAt),
    );
  const describe = (t: EnvironmentThreadShell) =>
    [
      props.describe(t),
      configs.get(t.environmentId)?.providers.find((p) => p.instanceId === t.providerInstanceId)
        ?.displayName,
    ]
      .filter(Boolean)
      .join(" · ");
  const filtered =
    batch ??
    candidates.filter((t) =>
      (t.title + " " + describe(t)).toLowerCase().includes(query.trim().toLowerCase()),
    );
  const chosen = candidates.filter((t) => picked.has(keyOf(t)));
  const size = batch ? 10 : 24;
  const current = Math.min(page, Math.max(0, Math.ceil(filtered.length / size) - 1));
  const applySelection = async () => {
    for (const entry of selected) {
      const [key, { thread, action }] = entry;
      const ref = { environmentId: thread.environmentId, threadId: thread.id };
      const live = appAtomRegistry.get(environmentThreadShells.threadShellAtom(ref));
      let status = gt("Thread changed. Open a new preview.");
      if (
        live &&
        readEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope) &&
        live.updatedAt === thread.updatedAt &&
        live.providerInstanceId === thread.providerInstanceId &&
        live.latestRun?.runId === thread.latestRun?.runId &&
        !tidyWorkBlocker(live, Date.now())
      ) {
        const applyAction = async () => {
          if (action.kind === "switch") {
            const target = switchTarget(
              appAtomRegistry.get(environmentServerConfigsAtom).get(thread.environmentId),
              live,
              action.workKind,
              Date.now(),
            );
            if (!target || !modelSelectionsEqual(target.selection, action.selection)) {
              return gt("Account availability changed. Open a new preview.");
            }
          }
          const result =
            action.kind === "archive"
              ? await archive({
                  environmentId: ref.environmentId,
                  input: { threadId: ref.threadId },
                })
              : await switchAccount({
                  environmentId: ref.environmentId,
                  input: { threadId: ref.threadId, modelSelection: action.selection },
                });
          if (result._tag !== "Success") return gt("Could not apply this change");
          if (action.kind === "archive") {
            refreshArchivedThreadsForEnvironment(ref.environmentId);
            return gt("Archived");
          }
          return gt("Account switched");
        };
        status = await applyAction().catch(() => gt("Could not apply this change"));
      }
      setResults((prev) => new Map(prev).set(key, status));
    }
  };
  const apply = () => {
    if (busy) return;
    setBusy(true);
    return applySelection().finally(() => {
      setSelected(new Map());
      setBusy(false);
    });
  };
  const reset = () => {
    setQuery("");
    setPage(0);
    setPicked(new Set());
    setBatch(null);
    setSelected(new Map());
    setResults(new Map());
  };
  if (!props.active) return { content: null, footer: null, reset };

  const footer = batch ? (
    <Button
      label={gt("Approve {count} selected", { count: selected.size })}
      tone="primary"
      fullWidth
      loading={busy}
      disabled={!selected.size}
      onPress={() => void apply()}
    />
  ) : null;
  const content = (
    <ListSection title={batch ? gt("Preview selected threads") : gt("Select threads")}>
      {!batch && (
        <TextInput
          accessibilityLabel={gt("Search threads")}
          placeholder={gt("Search by thread, project, or account")}
          className="p-4 text-foreground"
          value={query}
          onChangeText={(v) => {
            setQuery(v);
            setPage(0);
          }}
        />
      )}
      {!filtered.length && <AppText className="p-4">{gt("No matching threads")}</AppText>}
      {filtered.slice(current * size, (current + 1) * size).map((t) => {
        const key = keyOf(t);
        return batch ? (
          <WorkRow
            key={key}
            thread={t}
            now={now}
            selected={selected.get(key)}
            result={results.get(key)}
            busy={busy}
            onOpen={() => props.onOpen(t)}
            onPick={(change) =>
              setSelected((prev) => {
                const next = new Map(prev);
                if (change) next.set(key, change);
                else next.delete(key);
                return next;
              })
            }
          />
        ) : (
          <SelectionRow
            key={key}
            role="checkbox"
            title={t.title}
            subtitle={describe(t)}
            selected={picked.has(key)}
            onPress={() => setPicked((prev) => toggledKey(prev, key))}
          />
        );
      })}
      {filtered.length > size && (
        <>
          <ListActionRow
            label={gt("Previous")}
            disabled={busy || current === 0}
            onPress={() => setPage(current - 1)}
          />
          <ListActionRow
            label={gt("Next")}
            disabled={busy || (current + 1) * size >= filtered.length}
            onPress={() => setPage(current + 1)}
          />
        </>
      )}
      {batch ? (
        <ListActionRow
          label={gt("Back to selection")}
          disabled={busy}
          onPress={() => {
            setBatch(null);
            setPage(0);
            setSelected(new Map());
            setResults(new Map());
          }}
        />
      ) : (
        <ListActionRow
          label={gt("Preview selected threads ({count})", { count: chosen.length })}
          disabled={!chosen.length}
          onPress={() => {
            setBatch(chosen);
            setPage(0);
            setNow(Date.now());
          }}
        />
      )}
    </ListSection>
  );
  return { content, footer, reset };
}
