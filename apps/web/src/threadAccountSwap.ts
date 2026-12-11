import {
  ModelSelection,
  ThreadId,
  type ModelPreset,
  type OrchestrationV2ThreadShell,
} from "@t3tools/contracts";
import { threadFolderIdOf } from "@t3tools/client-runtime/state/thread-folders";
import { crossProviderSwapModels } from "@t3tools/client-runtime/personal/model-presets";
import * as Schema from "effect/Schema";

import { resolveModelPresetState } from "./modelPresets";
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
  const crossProviderModel =
    destination && source.driverKind !== destination.driverKind
      ? crossProviderSwapModels(
          source.snapshot,
          destination.snapshot,
          accounts.map(({ snapshot }) => snapshot),
          presets,
        )
      : undefined;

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

    const after = crossProviderModel
      ? crossProviderModel(before.model)
      : { ...before, instanceId: destination.instanceId };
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
