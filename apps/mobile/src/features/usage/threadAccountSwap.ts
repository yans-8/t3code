import { isReasoningControl } from "@t3tools/client-runtime/model-traits";
import {
  modelPresetHasStaleOptions,
  modelPresetOptionLabels,
} from "@t3tools/client-runtime/personal/model-presets";
import { resolveProviderInstanceDisplayName } from "@t3tools/client-runtime/state/provider-instance-display";
import { threadFolderIdOf } from "@t3tools/client-runtime/state/thread-folders";
import {
  isProviderAvailable,
  ModelSelection,
  ThreadId,
  type ModelPreset,
  type OrchestrationV2ThreadShell,
  type ServerConfig,
  type ServerProvider,
} from "@t3tools/contracts";
import { getProviderOptionCurrentValue, getProviderOptionStatedValue } from "@t3tools/shared/model";
import * as Schema from "effect/Schema";

import { resolveSelectableModelSelection } from "../../lib/modelOptions";

// The Mac's Usage swap dialog (apps/web threadAccountSwap.ts) on the phone. Both clients send the
// same thread.model-selection.set command with the preview's selection as the expected one, so a
// thread that changed since the preview is skipped by the server instead of overwritten.

export const SWAP_ALL_ACCOUNTS = "*";
/** Sonam's Codex: the account Usage preselects as the source, as on the Mac. */
export const SONAM_CODEX_ACCOUNT = "codex_codex_sonam";

const SwapEntry = Schema.Struct({
  id: ThreadId,
  title: Schema.String,
  before: ModelSelection,
  after: ModelSelection,
});
export type SwapEntry = typeof SwapEntry.Type;
const decodeSwapHistory = Schema.decodeUnknownSync(Schema.Array(SwapEntry));
const encodeSwapHistory = Schema.encodeSync(Schema.Array(SwapEntry));

export function swapHistoryKey(environmentId: string) {
  return `t3:account-swap:last:${environmentId}`;
}

/** The last swap's entries, or none when the stored value is missing or unreadable. */
export function decodeStoredSwapHistory(value: unknown): readonly SwapEntry[] {
  if (value === null || value === undefined) return [];
  try {
    return decodeSwapHistory(value);
  } catch {
    return [];
  }
}

export function encodeStoredSwapHistory(entries: readonly SwapEntry[]): unknown {
  return encodeSwapHistory(entries);
}

export type SwapPreviewEntry =
  | (SwapEntry & { readonly reason: null })
  | (Omit<SwapEntry, "after"> & {
      readonly after: null;
      readonly reason: "busy" | "unmatched" | "choose-destination";
    });

export function providerAccountLabel(provider: ServerProvider): string {
  return resolveProviderInstanceDisplayName(provider);
}

/** Accounts offered as a destination: turned on, reachable and signed in. */
export function isSwapDestinationReady(provider: ServerProvider): boolean {
  return (
    provider.enabled &&
    isProviderAvailable(provider) &&
    provider.installed &&
    provider.auth.status !== "unauthenticated"
  );
}

/** Provider · model · reasoning, as the model picker shows a selection. */
export function swapSelectionSummary(config: ServerConfig, selection: ModelSelection): string {
  const provider = config.providers.find(({ instanceId }) => instanceId === selection.instanceId);
  const model = provider?.models.find(({ slug }) => slug === selection.model);
  return [
    provider ? providerAccountLabel(provider) : selection.instanceId,
    model?.name ?? selection.model,
    ...modelPresetOptionLabels(selection, model?.capabilities?.optionDescriptors ?? []),
  ].join(" · ");
}

function presetMode(name: string) {
  switch (name.trim().toLowerCase()) {
    case "quick":
      return "quick";
    case "work":
    case "build":
      return "build";
    case "deep":
    case "deep build":
      return "deep build";
    default:
      return null;
  }
}

function isSelectionReady(
  config: ServerConfig,
  selection: ModelSelection,
  projectId: OrchestrationV2ThreadShell["projectId"],
): boolean {
  const provider = config.providers.find(({ instanceId }) => instanceId === selection.instanceId);
  if (!provider || !isSwapDestinationReady(provider)) return false;
  const model = provider.models.find(({ slug }) => slug === selection.model);
  if (!model) return false;
  if (modelPresetHasStaleOptions(selection, model.capabilities?.optionDescriptors ?? [])) {
    return false;
  }
  return resolveSelectableModelSelection(config, selection, projectId) !== null;
}

const BUSY_STATUSES = new Set(["preparing", "queued", "starting", "running", "waiting"]);

export function planThreadAccountSwap(input: {
  readonly threads: readonly OrchestrationV2ThreadShell[];
  readonly source: ServerProvider;
  readonly destination: ServerProvider | undefined;
  readonly config: ServerConfig;
  readonly presets: readonly ModelPreset[];
  readonly project: string;
  readonly folder: string;
  readonly folderIds: ReadonlySet<string>;
}): SwapPreviewEntry[] {
  const { source, destination, config, presets } = input;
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
  const providerPresets = (account: ServerProvider) =>
    presets.filter(({ modelSelection }) =>
      config.providers.some(
        (entry) =>
          entry.instanceId === modelSelection.instanceId && entry.driver === account.driver,
      ),
    );
  const sourcePresets = providerPresets(source);
  const targetPresets = destination ? providerPresets(destination) : [];

  return input.threads.flatMap((thread): SwapPreviewEntry[] => {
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
      BUSY_STATUSES.has(thread.status)
    )
      return [{ id, title, before, after: null, reason: "busy" }];

    if (!destination) return [{ id, title, before, after: null, reason: "choose-destination" }];

    let after: ModelSelection | undefined;
    if (source.driver === destination.driver) {
      after = { ...before, instanceId: destination.instanceId };
    } else {
      // Across providers, a thread keeps its Quick, Work or Deep tier when exactly one applies.
      const modes = new Set(
        sourcePresets
          .filter(({ modelSelection }) => tierMatches(before, modelSelection))
          .map(({ name }) => presetMode(name))
          .filter((mode) => mode !== null),
      );
      if (modes.size === 1) {
        const options = targetPresets.filter(({ name }) => {
          const mode = presetMode(name);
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
    if (after === undefined || !isSelectionReady(config, after, thread.projectId))
      return [{ id, title, before, after: null, reason: "unmatched" }];
    return [{ id, title, before, after, reason: null }];
  });
}

/** Plans every chosen source account; "All" covers each account except the destination. */
export function planThreadAccountSwaps(input: {
  readonly threads: readonly OrchestrationV2ThreadShell[];
  readonly from: string;
  readonly to: string;
  readonly config: ServerConfig;
  readonly project: string;
  readonly folder: string;
}): SwapPreviewEntry[] {
  const { config } = input;
  if (input.from === "") return [];
  const destination = config.providers.find(({ instanceId }) => instanceId === input.to);
  const folderIds = new Set((config.settings.threadFolders ?? []).map(({ id }) => id));
  return config.providers
    .filter(({ instanceId }) => input.from === SWAP_ALL_ACCOUNTS || instanceId === input.from)
    .flatMap((source) =>
      planThreadAccountSwap({
        threads: input.threads,
        source,
        destination,
        config,
        presets: config.settings.modelPresets ?? [],
        project: input.project,
        folder: input.folder,
        folderIds,
      }),
    );
}
