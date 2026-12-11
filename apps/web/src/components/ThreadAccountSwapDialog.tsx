import { useAtomValue } from "@effect/atom-react";
import { accountSwapDestinationModels } from "@t3tools/client-runtime/personal/model-presets";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type OrchestrationV2ThreadShell,
  type ThreadId,
} from "@t3tools/contracts";
import { T, useGT, plural, part } from "gt-react";
import { useId, useState, type ReactNode } from "react";
import { create } from "zustand";

import { useEnvironmentModelPresets, useEnvironmentSettings } from "../hooks/useSettings";
import { useArchivedThreadSnapshots } from "../lib/archivedThreadsState";
import { resolveModelPresetState } from "../modelPresets";
import { isProviderInstancePickerReady, providerInstanceEntriesFor } from "../providerInstances";
import { useProjects, useQuietThreadShells } from "../state/entities";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { providersIgnoringCheckedAtAtom } from "../state/server";
import { useEnvironmentScope } from "../state/session";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import {
  planThreadAccountSwap,
  readSwapHistory,
  writeSwapHistory,
  type SwapEntry,
} from "../threadAccountSwap";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./ui/dialog";

const ALL_ACCOUNTS = "*";
const useSwapDialog = create<{ open: boolean; environmentId?: EnvironmentId; from?: string }>(
  () => ({ open: false }),
);

export function openThreadAccountSwap(options?: { environmentId: EnvironmentId; from?: string }) {
  useSwapDialog.setState({ open: true, ...options }, true);
}

export function ThreadAccountSwapDialogHost() {
  const { open, environmentId: requestedEnvironment, from } = useSwapDialog();
  const primaryEnvironment = useAtomValue(primaryEnvironmentIdAtom);
  const environmentId = requestedEnvironment ?? primaryEnvironment;
  return open && environmentId ? (
    <ThreadAccountSwapDialog
      key={environmentId}
      environmentId={environmentId}
      initialFrom={from ?? ""}
    />
  ) : null;
}

function Filter(props: {
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 flex-col gap-1 text-sm">
      <label htmlFor={id}>{props.label}</label>
      <select
        id={id}
        className="w-full rounded-md border bg-background px-2 py-1.5"
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
      >
        {props.children}
      </select>
    </div>
  );
}

function ThreadAccountSwapDialog({
  environmentId,
  initialFrom,
}: {
  environmentId: EnvironmentId;
  initialFrom: string;
}) {
  const gt = useGT();
  const settings = useEnvironmentSettings(environmentId);
  const providers = useAtomValue(providersIgnoringCheckedAtAtom(environmentId));
  const accounts = providerInstanceEntriesFor(providers, settings, null);
  const presets = useEnvironmentModelPresets(environmentId);
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  const shells = useQuietThreadShells();
  const writable = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const saveSelection = useOrchestrationCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });

  const [from, setFrom] = useState(initialFrom);
  const [to, setTo] = useState("");
  const [destinationModel, setDestinationModel] = useState("");
  const [project, setProject] = useState("");
  const [folder, setFolder] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [excluded, setExcluded] = useState<ReadonlySet<ThreadId>>(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    count: number;
    undo: boolean;
    failed: readonly SwapEntry[];
  } | null>(null);
  const [storageError, setStorageError] = useState(false);
  const historyKey = `t3:account-swap:last:${environmentId}`;
  const [history, setHistory] = useState(() => {
    try {
      return readSwapHistory(localStorage, historyKey);
    } catch {
      return null;
    }
  });
  const archived = useArchivedThreadSnapshots(includeArchived ? [environmentId] : []);
  const threads = new Map<ThreadId, OrchestrationV2ThreadShell>();
  for (const { snapshot } of archived.snapshots) {
    for (const thread of snapshot.threads) threads.set(thread.id, thread);
  }
  for (const thread of shells) {
    if (thread.environmentId === environmentId && (includeArchived || thread.archivedAt === null)) {
      threads.set(thread.id, thread.source);
    }
  }
  const projectLabels = new Map(projects.map(({ id, title }) => [id, title]));
  for (const { snapshot } of archived.snapshots) {
    for (const item of snapshot.projects) projectLabels.set(item.id, item.title);
  }
  const folders = settings.threadFolders;
  const scopedThreads = [...threads.values()];
  const folderIds = new Set(folders.map(({ id }) => id));
  const destination = accounts.find(({ instanceId }) => instanceId === to);
  const destinationModels = accountSwapDestinationModels(destination?.snapshot);
  const preview = accounts
    .filter(({ instanceId }) => from === ALL_ACCOUNTS || instanceId === from)
    .flatMap((source) =>
      planThreadAccountSwap({
        threads: scopedThreads,
        source,
        destination,
        destinationModel,
        accounts,
        presets,
        project,
        folder,
        folderIds,
      }),
    );
  const selected = preview.flatMap(({ id, title, before, after }) =>
    after && !excluded.has(id) ? [{ id, title, before, after }] : [],
  );

  const persist = (entries: readonly SwapEntry[]) => {
    try {
      writeSwapHistory(localStorage, historyKey, entries);
      setHistory(entries);
      setStorageError(false);
      return true;
    } catch {
      setStorageError(true);
      return false;
    }
  };

  const run = async (entries: readonly SwapEntry[], undo: boolean) => {
    if (!undo && !persist(entries)) return;
    setBusy(true);
    setResult(null);
    const failed: SwapEntry[] = [];
    for (const entry of entries) {
      try {
        const response = await saveSelection({
          environmentId,
          input: {
            threadId: entry.id,
            modelSelection: undo ? entry.before : entry.after,
            expectedModelSelection: undo ? entry.after : entry.before,
          },
        });
        if (response._tag !== "Success") failed.push(entry);
      } catch {
        failed.push(entry);
      }
    }
    if (undo) persist(failed);
    setResult({ count: entries.length - failed.length, undo, failed });
    setBusy(false);
    if (includeArchived) archived.refresh();
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) useSwapDialog.setState({ open });
      }}
    >
      <DialogPopup className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            <T>Swap thread accounts</T>
          </DialogTitle>
          <DialogDescription>
            <T>
              Preview the models each thread will use. Clear any threads that need to stay on their
              current account.
            </T>
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <fieldset disabled={busy} className="grid grid-cols-2 gap-3">
            <Filter
              label={<T>From account</T>}
              value={from}
              onChange={(value) => {
                setFrom(value);
                setExcluded(new Set());
                if (to === value) {
                  setTo("");
                  setDestinationModel("");
                }
              }}
            >
              <option value="">{gt`Choose an account`}</option>
              <option value={ALL_ACCOUNTS}>{gt`All`}</option>
              {accounts.map((account) => (
                <option key={account.instanceId} value={account.instanceId}>
                  {account.displayName}
                </option>
              ))}
            </Filter>
            <Filter
              label={<T>To account</T>}
              value={to}
              onChange={(value) => {
                setTo(value);
                setDestinationModel("");
                setExcluded(new Set());
              }}
            >
              <option value="">{gt`Choose an account`}</option>
              {accounts
                .filter(
                  (account) =>
                    account.instanceId !== from && isProviderInstancePickerReady(account),
                )
                .map((account) => (
                  <option key={account.instanceId} value={account.instanceId}>
                    {account.displayName}
                  </option>
                ))}
            </Filter>
            {destinationModels.length > 0 || destinationModel ? (
              <div className="col-span-2">
                <Filter
                  label={gt`To model`}
                  value={destinationModel}
                  onChange={setDestinationModel}
                >
                  <option value="">{gt`Automatic`}</option>
                  {destinationModel &&
                  !destinationModels.some(({ slug }) => slug === destinationModel) ? (
                    <option value={destinationModel} disabled>
                      {destinationModel}
                    </option>
                  ) : null}
                  {destinationModels.map(({ slug, name }) => (
                    <option key={slug} value={slug}>
                      {name}
                    </option>
                  ))}
                </Filter>
              </div>
            ) : null}
            <Filter label={<T>Project</T>} value={project} onChange={setProject}>
              <option value="">{gt`All projects`}</option>
              {[...projectLabels].map(([id, title]) => (
                <option key={id} value={id}>
                  {title}
                </option>
              ))}
            </Filter>
            <Filter label={<T>Folder</T>} value={folder} onChange={setFolder}>
              <option value="">{gt`All folders`}</option>
              {folders.map(({ id, name }) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </Filter>
            <label className="col-span-2 flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={includeArchived}
                onChange={(event) => setIncludeArchived(event.target.checked)}
              />
              <T>Include archived threads</T>
            </label>
          </fieldset>
          {includeArchived && archived.isLoading && (
            <p className="mt-3 text-sm">
              <T>Loading archived threads…</T>
            </p>
          )}
          {includeArchived && archived.error && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              {archived.error}
            </p>
          )}
          {from && preview.length === 0 && !archived.isLoading && (
            <p className="mt-3 text-sm text-muted-foreground">
              <T>No matching threads.</T>
            </p>
          )}
          {preview.length > 0 && (
            <ul className="mt-3 max-h-64 divide-y overflow-y-auto rounded-md border">
              {preview.map(({ id, title, before, after, reason }) => (
                <li key={id}>
                  <label className="flex items-start gap-2 px-3 py-2 text-sm">
                    <input
                      className="mt-1"
                      type="checkbox"
                      disabled={busy || after === null}
                      checked={after !== null && !excluded.has(id)}
                      onChange={(event) => {
                        const checked = event.target.checked;
                        setExcluded((previous) => {
                          const next = new Set(previous);
                          if (checked) next.delete(id);
                          else next.add(id);
                          return next;
                        });
                      }}
                    />
                    <span className="min-w-0">
                      <span className="block break-words">{title}</span>
                      <span className="block text-xs text-muted-foreground">
                        {after ? (
                          resolveModelPresetState({
                            preset: { id: "preview", name: title, modelSelection: after },
                            entries: accounts,
                          }).summary
                        ) : reason === "choose-destination" ? (
                          accounts.find(({ instanceId }) => instanceId === before.instanceId)
                            ?.displayName
                        ) : reason === "busy" ? (
                          <T>Work in progress</T>
                        ) : (
                          <T>No matching model selection</T>
                        )}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {(storageError || history === null) && (
            <p role="alert" className="mt-3 text-sm text-destructive">
              <T>Undo history is unavailable on this client.</T>
            </p>
          )}
          {result && (
            <div role="status" className="mt-3 text-sm">
              {result.undo
                ? gt`${plural({ count: result.count }, { one: part`Restored ${{ count: result.count }} thread.`, other: part`Restored ${{ count: result.count }} threads.` })}`
                : gt`${plural({ count: result.count }, { one: part`Switched ${{ count: result.count }} thread.`, other: part`Switched ${{ count: result.count }} threads.` })}`}
              {result.failed.length > 0 && (
                <div className="text-muted-foreground">
                  <T>Skipped threads that were busy, changed, or unavailable.</T>
                  <ul className="max-h-24 list-disc overflow-y-auto pl-5">
                    {result.failed.map(({ id, title }) => (
                      <li key={id}>{title}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          )}
        </DialogPanel>
        <DialogFooter>
          <Button
            variant="outline"
            disabled={!writable || busy || !history?.length}
            onClick={() => {
              if (history) void run(history, true);
            }}
          >
            <T>Undo last swap</T>
          </Button>
          <Button
            disabled={
              !writable ||
              busy ||
              history === null ||
              selected.length === 0 ||
              (includeArchived && (archived.isLoading || archived.error !== null))
            }
            onClick={() => void run(selected, false)}
          >
            {busy
              ? gt`Working…`
              : gt`${plural({ count: selected.length }, { one: part`Swap ${{ count: selected.length }} thread`, other: part`Swap ${{ count: selected.length }} threads` })}`}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
