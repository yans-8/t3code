import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type LinkPreview,
  type PublicLinkCard,
  PUBLIC_LINK_CARDS_PER_MESSAGE,
} from "@t3tools/contracts";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  type AtomCommandResult,
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { create } from "zustand";

import { m } from "../i18n/messages";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readEnvironment } from "../state/environments";
import { serverEnvironment } from "../state/server";
import { readEnvironmentScope } from "../state/session";
import {
  compactPublicLinkThumbnail,
  previewableLinksInText,
  previewableLinkSource,
} from "./linkPreview";

export type LinkPreviewEntry = {
  readonly url: string;
  readonly dismissed: boolean;
  /** Identifies one fetch, so a late answer cannot land on an entry pasted again since. */
  readonly token: object;
} & (
  | { readonly status: "loading" }
  | { readonly status: "ready"; readonly preview: LinkPreview }
  /** `reason` is the server's message, when it sent one. */
  | { readonly status: "unavailable"; readonly reason: string | null }
);

interface LinkPreviewStore {
  /** Keyed by `composerTargetKey`. Memory only: a reload drops previews, never the link. */
  readonly byDraft: Readonly<Record<string, ReadonlyArray<LinkPreviewEntry>>>;
}

export const useLinkPreviewStore = create<LinkPreviewStore>(() => ({ byDraft: {} }));

const EMPTY: ReadonlyArray<LinkPreviewEntry> = [];

function updateDraft(
  draftKey: string,
  update: (entries: ReadonlyArray<LinkPreviewEntry>) => ReadonlyArray<LinkPreviewEntry>,
): void {
  useLinkPreviewStore.setState((state) => ({
    byDraft: { ...state.byDraft, [draftKey]: update(state.byDraft[draftKey] ?? EMPTY) },
  }));
}

function settledEntry(
  entry: LinkPreviewEntry,
  result: AtomCommandResult<LinkPreview, unknown>,
): LinkPreviewEntry {
  if (result._tag === "Success") return { ...entry, status: "ready", preview: result.value };
  const reason = isAtomCommandInterrupted(result)
    ? null
    : thrownErrorMessage(squashAtomCommandFailure(result), m);
  return { ...entry, status: "unavailable", reason };
}

/** Links whose text is still in the draft; the rest were deleted or sent. */
export function linkPreviewsInPrompt(
  entries: ReadonlyArray<LinkPreviewEntry> | undefined,
  prompt: string,
): ReadonlyArray<LinkPreviewEntry> {
  let publicCount = 0;
  return (entries ?? EMPTY).filter((entry) => {
    if (entry.dismissed || !prompt.includes(entry.url)) return false;
    return (
      previewableLinkSource(entry.url) !== "web" || ++publicCount <= PUBLIC_LINK_CARDS_PER_MESSAGE
    );
  });
}

/** The host has a preview command and this client may run it. */
function canPreviewLinks(environmentId: EnvironmentId): boolean {
  const config = readEnvironment(environmentId)?.serverConfig;
  return (
    config?.environment.capabilities.linkPreview === true &&
    config.settings.linkPreviewCommand !== "" &&
    readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
  );
}

/**
 * Fetches a preview for each new previewable link in pasted text, once per link while it stays in
 * the draft. `prompt` is the draft before the paste: entries for links no longer in it are
 * dropped, so pasting a link again after sending or deleting it reads it again.
 */
export function requestLinkPreviews(input: {
  readonly draftKey: string;
  readonly environmentId: EnvironmentId;
  readonly pastedText: string;
  readonly prompt: string;
}): void {
  const links = previewableLinksInText(input.pastedText);
  if (links.length === 0 || !canPreviewLinks(input.environmentId)) return;
  const kept = (useLinkPreviewStore.getState().byDraft[input.draftKey] ?? EMPTY).filter((entry) =>
    input.prompt.includes(entry.url),
  );
  const fresh: LinkPreviewEntry[] = links
    .filter((url) => !kept.some((entry) => entry.url === url))
    .map((url) => ({ url, dismissed: false, token: {}, status: "loading" }));
  updateDraft(input.draftKey, () => [...kept, ...fresh]);
  for (const entry of fresh) {
    void runAtomCommand(
      appAtomRegistry,
      serverEnvironment.fetchLinkPreview,
      { environmentId: input.environmentId, input: { url: entry.url } },
      { reportFailure: false },
    ).then(async (result) => {
      const settled = settledEntry(entry, result);
      const next =
        settled.status === "ready" && settled.preview.source === "web"
          ? { ...settled, preview: await compactPublicLinkThumbnail(settled.preview) }
          : settled;
      updateDraft(input.draftKey, (entries) =>
        entries.map((current) =>
          current.token === entry.token ? { ...next, dismissed: current.dismissed } : current,
        ),
      );
    });
  }
}

export function dismissLinkPreview(draftKey: string, url: string): void {
  updateDraft(draftKey, (entries) =>
    entries.map((entry) => (entry.url === url ? { ...entry, dismissed: true } : entry)),
  );
}

export function seedPublicLinkCards(draftKey: string, cards: ReadonlyArray<PublicLinkCard>): void {
  updateDraft(draftKey, () =>
    cards.map((card) => ({
      url: card.url,
      status: "ready",
      dismissed: false,
      token: {},
      preview: { ...card, source: "web", displayOnly: true, people: [], when: null, messages: [] },
    })),
  );
}

/** Ready previews still present in the draft when sending. */
export function readSendableLinkPreviews(draftKey: string, prompt: string): LinkPreview[] {
  return linkPreviewsInPrompt(useLinkPreviewStore.getState().byDraft[draftKey], prompt).flatMap(
    (entry) => (entry.status === "ready" ? [entry.preview] : []),
  );
}
