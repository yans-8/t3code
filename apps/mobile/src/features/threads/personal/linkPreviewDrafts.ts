import {
  appendLinkPreviews,
  linkPreviewsInPrompt,
  previewableLinkSource,
  sendableLinkPreviews,
  type LinkPreviewEntry,
} from "@t3tools/client-runtime/personal/link-preview";
import type { OrchestrationMessageContext, PublicLinkCard } from "@t3tools/contracts";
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
  const entries = update(byDraft[draftKey] ?? EMPTY);
  if (entries.length === 0 && byDraft[draftKey] === undefined) return;
  if (entries.length === 0) {
    const { [draftKey]: _removed, ...rest } = byDraft;
    byDraft = rest;
  } else {
    byDraft = { ...byDraft, [draftKey]: entries };
  }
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

export function seedPublicLinkCards(draftKey: string, cards: ReadonlyArray<PublicLinkCard>): void {
  updateDraftLinkPreviews(draftKey, () =>
    cards.map((card) => ({
      url: card.url,
      status: "ready",
      dismissed: false,
      token: {},
      preview: { ...card, source: "web", displayOnly: true, people: [], when: null, messages: [] },
    })),
  );
}

export function moveDraftLinkPreviews(source: string, destination: string): void {
  const entries = readDraftLinkPreviews(source).filter((entry) => entry.status !== "loading");
  updateDraftLinkPreviews(destination, () => entries);
  updateDraftLinkPreviews(source, () => EMPTY);
}

export function withDraftLinkPreviews(
  draftKey: string,
  text: string,
  context?: OrchestrationMessageContext,
): { readonly text: string; readonly context: OrchestrationMessageContext | undefined } {
  const previews = sendableLinkPreviews(byDraft[draftKey], text);
  const publicLinkCards = previews
    .filter(
      (preview) =>
        preview.source === "web" &&
        preview.displayOnly === true &&
        previewableLinkSource(preview.url) === "web",
    )
    .map(({ url, title, siteName, summary, thumbnail }) => ({
      url,
      title,
      ...(siteName !== undefined ? { siteName } : {}),
      summary,
      ...(thumbnail !== undefined ? { thumbnail } : {}),
    }));
  return {
    text: appendLinkPreviews(text, previews),
    context:
      publicLinkCards.length > 0
        ? { ...context, version: 1, records: context?.records ?? [], publicLinkCards }
        : context,
  };
}
