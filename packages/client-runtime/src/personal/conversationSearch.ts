import {
  CONVERSATION_SEARCH_QUERY_MAX_LENGTH,
  type ConversationSearchResult,
  type EnvironmentId,
  type ThreadId,
} from "@t3tools/contracts";
import { messageMatcher } from "@t3tools/shared/paletteSearch";
import { parseThreadLinkHref, threadLinkHref } from "@t3tools/shared/threadLinks";

/** The query as it is sent: trimmed and cut to the server's limit. */
export function searchableConversationQuery(query: string): string {
  return query.trim().slice(0, CONVERSATION_SEARCH_QUERY_MAX_LENGTH).trim();
}

/** A search needs two characters; shorter ones are not offered. */
export function canSearchConversations(query: string): boolean {
  return searchableConversationQuery(query).length >= 2;
}

export type ConversationSearchResultAction =
  /** A T3 thread: open it in the app. */
  | { readonly kind: "thread"; readonly environmentId: EnvironmentId; readonly threadId: ThreadId }
  /** A web page or another app's own link scheme. */
  | { readonly kind: "link"; readonly url: string }
  /** No link: the conversation's id goes to the clipboard. */
  | { readonly kind: "copy-id"; readonly id: string }
  | { readonly kind: "none" };

/**
 * What tapping a result does. T3 threads open in-app, in the environment the link names or
 * else the one that ran the search; other links open; a result without a link copies its id.
 */
export function conversationSearchResultAction(
  result: Pick<ConversationSearchResult, "id" | "url">,
  searchedEnvironmentId: EnvironmentId,
): ConversationSearchResultAction {
  if (result.url === null) {
    return result.id === null ? { kind: "none" } : { kind: "copy-id", id: result.id };
  }
  const threadLink = parseThreadLinkHref(result.url);
  if (threadLink !== null) {
    return {
      kind: "thread",
      environmentId: threadLink.environmentId ?? searchedEnvironmentId,
      threadId: threadLink.threadId,
    };
  }
  return { kind: "link", url: result.url };
}

/** Rank passages and titles together, across hosts and providers. */
export function rankConversationSearchEntries<
  Entry extends { environmentId: EnvironmentId; result: ConversationSearchResult },
>(entries: ReadonlyArray<Entry>, query: string): Entry[] {
  const match = messageMatcher(query);
  const unique = new Map<string, { entry: Entry; quality: number }>();
  for (const entry of entries) {
    const { result } = entry;
    const action = conversationSearchResultAction(result, entry.environmentId);
    const key =
      action.kind === "thread"
        ? threadLinkHref(action)
        : (result.url ?? result.id ?? JSON.stringify([result.title, result.snippet, result.date]));
    const quality = Math.max(
      match(result.title)?.quality ?? 0,
      result.snippet ? (match(result.snippet)?.quality ?? 0) : 0,
    );
    const previous = unique.get(key);
    const anchored = Boolean(result.messageId);
    const previousAnchored = Boolean(previous?.entry.result.messageId);
    if (
      previous === undefined ||
      (anchored && !previousAnchored) ||
      (anchored === previousAnchored && quality > previous.quality)
    ) {
      unique.set(key, { entry, quality });
    }
  }
  return [...unique.values()]
    .sort(
      (left, right) =>
        right.quality - left.quality ||
        Number(Boolean(right.entry.result.messageId)) -
          Number(Boolean(left.entry.result.messageId)) ||
        (right.entry.result.date ?? "").localeCompare(left.entry.result.date ?? ""),
    )
    .map(({ entry }) => entry);
}
