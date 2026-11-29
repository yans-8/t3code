import {
  appendLinkPreviews,
  linkPreviewsInPrompt,
  sendableLinkPreviews,
  type LinkPreviewEntry,
} from "@t3tools/client-runtime/personal/link-preview";
import { useSyncExternalStore } from "react";

/**
 * Each composer draft's link previews, in memory only: an app restart drops previews, never the
 * link. `linkPreviewStore` fills it; the send path reads it.
 */
let byDraft: Readonly<Record<string, ReadonlyArray<LinkPreviewEntry>>> = {};
const listeners = new Set<() => void>();
const EMPTY: ReadonlyArray<LinkPreviewEntry> = [];

export function readDraftLinkPreviews(draftKey: string): ReadonlyArray<LinkPreviewEntry> {
  return byDraft[draftKey] ?? EMPTY;
}

export function updateDraftLinkPreviews(
  draftKey: string,
  update: (entries: ReadonlyArray<LinkPreviewEntry>) => ReadonlyArray<LinkPreviewEntry>,
): void {
  byDraft = { ...byDraft, [draftKey]: update(byDraft[draftKey] ?? EMPTY) };
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The draft's previews whose links are still in its text. */
export function useDraftLinkPreviews(
  draftKey: string | null,
  prompt: string,
): ReadonlyArray<LinkPreviewEntry> {
  const entries = useSyncExternalStore(subscribe, () =>
    draftKey === null ? EMPTY : (byDraft[draftKey] ?? EMPTY),
  );
  return linkPreviewsInPrompt(entries, prompt);
}

export function dismissLinkPreview(draftKey: string, url: string): void {
  updateDraftLinkPreviews(draftKey, (entries) =>
    entries.map((entry) => (entry.url === url ? { ...entry, dismissed: true } : entry)),
  );
}

/** The message as the agent receives it: its text, then a block per ready preview. */
export function withDraftLinkPreviews(draftKey: string, text: string): string {
  return appendLinkPreviews(text, sendableLinkPreviews(byDraft[draftKey], text));
}
