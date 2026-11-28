import type { EnvironmentId, ServerProvider } from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react";
import { BookmarkIcon } from "lucide-react";

import { useComposerHandleContext } from "../composerHandleContext";
import { useEnvironmentModelPresets } from "../hooks/useSettings";
import { resolveModelPresetState } from "../modelPresets";
import { deriveProviderInstanceEntries } from "../providerInstances";
import { ITEM_ICON_CLASS, type CommandPaletteActionItem } from "./CommandPalette.logic";

/** "Use preset: …" for each saved preset of the composer's environment. */
export function useCommandPaletteModelPresetItems(input: {
  /** The environment of the thread or draft whose composer is on screen; null hides the items. */
  readonly environmentId: EnvironmentId | null;
  readonly providers: ReadonlyArray<ServerProvider> | undefined;
}): ReadonlyArray<CommandPaletteActionItem> {
  const gt = useGT();
  const messages = useMessages();
  const composerHandleRef = useComposerHandleContext();
  const presets = useEnvironmentModelPresets(input.environmentId);
  if (input.environmentId === null || presets.length === 0) return [];
  const entries = deriveProviderInstanceEntries(input.providers ?? []);
  return presets.map((preset) => {
    const state = resolveModelPresetState({ preset, entries, resolve: messages });
    return {
      kind: "action",
      value: `action:model-preset:${preset.id}`,
      searchTerms: ["preset", "model", "use", preset.name, state.summary],
      title: gt("Use preset: {name}", { name: preset.name }),
      description: state.kind === "ready" ? state.summary : state.reason,
      icon: <BookmarkIcon className={ITEM_ICON_CLASS} />,
      ...(state.kind === "ready" ? {} : { disabled: true }),
      run: async () => {
        composerHandleRef?.current?.applyModelPreset(preset);
      },
    } satisfies CommandPaletteActionItem;
  });
}
