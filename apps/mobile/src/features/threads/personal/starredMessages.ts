import { useMemo } from "react";

import { useStarredMessages } from "./deviceMarks";
import { cleanScrubberPreviewText } from "./scrubberMessages";

/** One starred message the thread menu can jump to. */
export interface StarredJumpTarget {
  readonly messageId: string;
  /** Null when the message is in history this device has not loaded yet. */
  readonly role: "user" | "assistant" | null;
  /** A one-line preview of the message, or null when it is not loaded. */
  readonly preview: string | null;
}

const PREVIEW_LENGTH = 80;

function previewOf(text: string): string | null {
  const plain = cleanScrubberPreviewText(text)
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(^|\s)(?:#{1,6}|>|[-*+]|\d+[.)])\s+/g, "$1")
    .replace(/[*_`~]+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (plain === "") return null;
  return plain.length > PREVIEW_LENGTH ? `${plain.slice(0, PREVIEW_LENGTH - 1).trimEnd()}…` : plain;
}

/**
 * The thread's starred messages in conversation order. Stars whose message is not in the loaded
 * feed come first: they sit in earlier history, which a jump loads.
 */
export function starredJumpTargets(
  feed: ReadonlyArray<{ readonly type: string; readonly id: string }>,
  starred: ReadonlySet<string>,
): ReadonlyArray<StarredJumpTarget> {
  if (starred.size === 0) return [];
  const loaded: StarredJumpTarget[] = [];
  const seen = new Set<string>();
  for (const entry of feed) {
    if (entry.type !== "message" || !starred.has(entry.id) || seen.has(entry.id)) continue;
    if (!("message" in entry)) continue;
    const message = entry.message as { readonly role: string; readonly text: string };
    seen.add(entry.id);
    loaded.push({
      messageId: entry.id,
      role: message.role === "user" ? "user" : "assistant",
      preview: previewOf(message.text),
    });
  }
  const earlier = [...starred]
    .filter((id) => !seen.has(id))
    .map((messageId): StarredJumpTarget => ({ messageId, role: null, preview: null }));
  return [...earlier, ...loaded];
}

/**
 * The thread's starred jump targets, kept as the same array until a star or a starred message's
 * preview changes, so streamed text elsewhere in the feed does not rebuild the thread menu.
 */
export function useStarredJumpTargets(
  environmentId: string,
  threadId: string,
  feed: ReadonlyArray<{ readonly type: string; readonly id: string }>,
): ReadonlyArray<StarredJumpTarget> {
  const starred = useStarredMessages(environmentId, threadId);
  const key = starred.size === 0 ? "[]" : JSON.stringify(starredJumpTargets(feed, starred));
  return useMemo(() => JSON.parse(key) as ReadonlyArray<StarredJumpTarget>, [key]);
}
