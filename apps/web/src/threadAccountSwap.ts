import {
  ModelSelection,
  ThreadId,
  type ModelPreset,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import { threadFolderIdOf } from "@t3tools/client-runtime/state/thread-folders";
import { isReasoningControl } from "@t3tools/client-runtime/model-traits";
import { getProviderOptionCurrentValue, getProviderOptionStatedValue } from "@t3tools/shared/model";
import * as Schema from "effect/Schema";

import { modelPresetMode, resolveModelPresetState } from "./modelPresets";
import type { ProviderInstanceEntry } from "./providerInstances";

const SwapEntry = Schema.Struct({
  id: ThreadId,
  title: Schema.String,
  before: ModelSelection,
  after: ModelSelection,
});
export type SwapEntry = typeof SwapEntry.Type;
const SwapHistory = Schema.fromJsonString(Schema.Array(SwapEntry));
const decodeSwapHistory = Schema.decodeSync(SwapHistory);
const encodeSwapHistory = Schema.encodeSync(SwapHistory);

export function readSwapHistory(storage: Storage, key: string): readonly SwapEntry[] {
  const value = storage.getItem(key);
  return value === null ? [] : decodeSwapHistory(value);
}

export function writeSwapHistory(storage: Storage, key: string, entries: readonly SwapEntry[]) {
  storage.setItem(key, encodeSwapHistory(entries));
}

export function planThreadAccountSwap(input: {
  threads: readonly OrchestrationV2ThreadShell[];
  source: ProviderInstanceEntry;
  destination: ProviderInstanceEntry | undefined;
  accounts: readonly ProviderInstanceEntry[];
  presets: readonly ModelPreset[];
  project: string;
  folder: string;
  folderIds: ReadonlySet<string>;
}) {
  const { source, destination, accounts, presets } = input;
  if (source.instanceId === destination?.instanceId) return [];
  const tierMatches = (before: ModelSelection, preset: ModelSelection) => {
    if (before.model !== preset.model) return false;
    const reasoning =
      source.models
        .find(({ slug }) => slug === before.model)
        ?.capabilities?.optionDescriptors?.filter(isReasoningControl) ?? [];
    const value = (descriptor: (typeof reasoning)[number], selection: ModelSelection) =>
      getProviderOptionStatedValue(descriptor.id, selection) ??
      getProviderOptionCurrentValue(descriptor, selection);
    return reasoning.every((descriptor) => value(descriptor, before) === value(descriptor, preset));
  };
  const providerPresets = (account: ProviderInstanceEntry) =>
    presets.filter(({ modelSelection }) =>
      accounts.some(
        (entry) =>
          entry.instanceId === modelSelection.instanceId && entry.driverKind === account.driverKind,
      ),
    );
  const sourcePresets = providerPresets(source);
  const targetPresets = destination ? providerPresets(destination) : [];

  return input.threads.flatMap<
    | (SwapEntry & { reason: null })
    | (Omit<SwapEntry, "after"> & {
        after: null;
        reason: "busy" | "unmatched" | "choose-destination";
      })
  >((thread) => {
    const before = thread.modelSelection;
    if (
      before.instanceId !== source.instanceId ||
      thread.deletedAt !== null ||
      (input.project && thread.projectId !== input.project) ||
      (input.folder && threadFolderIdOf(thread.tags, input.folderIds) !== input.folder)
    )
      return [];

    const { id, title } = thread;
    if (
      thread.activeRunId !== null ||
      thread.pendingRuntimeRequest !== null ||
      (thread.pendingBackgroundTasks?.length ?? 0) > 0 ||
      ["preparing", "queued", "starting", "running", "waiting"].includes(thread.status)
    )
      return [{ id, title, before, after: null, reason: "busy" as const }];

    if (!destination) return [{ id, title, before, after: null, reason: "choose-destination" }];

    let after: ModelSelection | undefined;
    if (source.driverKind === destination.driverKind) {
      after = { ...before, instanceId: destination.instanceId };
    } else {
      const modes = new Set(
        sourcePresets
          .filter(({ modelSelection }) => tierMatches(before, modelSelection))
          .map(({ name }) => modelPresetMode(name))
          .filter((mode) => mode !== null),
      );
      if (modes.size === 1) {
        const options = targetPresets.filter(({ name }) => {
          const mode = modelPresetMode(name);
          return mode !== null && modes.has(mode);
        });
        const preferred = options.filter(
          ({ modelSelection }) => modelSelection.instanceId === destination.instanceId,
        );
        const matches = preferred.length > 0 ? preferred : options;
        if (matches.length === 1 && matches[0]) {
          after = { ...matches[0].modelSelection, instanceId: destination.instanceId };
        }
      }
    }
    if (
      after === undefined ||
      resolveModelPresetState({
        preset: { id: "account-swap", name: "Account swap", modelSelection: after },
        entries: accounts,
      }).kind !== "ready"
    )
      return [{ id, title, before, after: null, reason: "unmatched" as const }];
    return [{ id, title, before, after, reason: null }];
  });
}
