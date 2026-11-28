import { create } from "zustand";

import type { DraftId } from "./composerDraftStore";

export type PlaybookLaunchMode = "send" | "focus";

/** What a playbook's new draft does once its composer shows it; taken exactly once. */
export const usePlaybookLaunchStore = create<{
  readonly pending: Readonly<Record<DraftId, PlaybookLaunchMode>>;
}>(() => ({ pending: {} }));

export function queuePlaybookLaunch(draftId: DraftId, mode: PlaybookLaunchMode): void {
  usePlaybookLaunchStore.setState((state) => ({ pending: { ...state.pending, [draftId]: mode } }));
}

export function takePlaybookLaunch(draftId: DraftId): PlaybookLaunchMode | null {
  const mode = usePlaybookLaunchStore.getState().pending[draftId] ?? null;
  if (mode === null) return null;
  usePlaybookLaunchStore.setState((state) => {
    const { [draftId]: _taken, ...rest } = state.pending;
    return { pending: rest };
  });
  return mode;
}
