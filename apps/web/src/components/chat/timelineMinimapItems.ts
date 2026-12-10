import {
  assistantCitationsToPlainText,
  splitsSurrogatePair,
} from "@t3tools/shared/assistantCitations";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import {
  isAttachmentOnlyBootstrapPrompt,
  replaceComposerContextReferences,
} from "@t3tools/shared/composerContextReferences";
import type { Nodes } from "hast";

import { markdownTree } from "~/markdown/wordsHast";

import type { MessagesTimelineRow } from "./MessagesTimeline.logic";

export interface TimelineMinimapItem {
  readonly id: string;
  readonly rowIndex: number;
  readonly userText: string | null;
  readonly assistantText: string | null;
  /** The turn's first starred message row, which its strip jumps to. */
  readonly favoriteRowIndex?: number;
}

const NO_FAVORITES: ReadonlySet<string> = new Set();

export function deriveTimelineMinimapItems(
  rows: ReadonlyArray<MessagesTimelineRow>,
  favoriteMessageIds: ReadonlySet<string> = NO_FAVORITES,
): TimelineMinimapItem[] {
  const items: TimelineMinimapItem[] = [];
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    if (row?.kind !== "message" || row.message.role !== "user") {
      continue;
    }

    const favoriteRowIndex =
      favoriteMessageIds.size === 0
        ? -1
        : findTurnFavoriteRowIndex(rows, index, favoriteMessageIds);
    items.push({
      id: row.id,
      rowIndex: index,
      userText: isAttachmentOnlyBootstrapPrompt(row.message.text) ? "" : row.message.text,
      assistantText: resolveFinalAssistantTextForTurn(rows, index),
      ...(favoriteRowIndex >= 0 ? { favoriteRowIndex } : {}),
    });
  }
  return items;
}

/** Rows holding a starred user or assistant message, in timeline order. */
export function deriveFavoriteRowIndices(
  rows: ReadonlyArray<MessagesTimelineRow>,
  favoriteMessageIds: ReadonlySet<string>,
): number[] {
  if (favoriteMessageIds.size === 0) return [];
  const indices: number[] = [];
  for (const [index, row] of rows.entries()) {
    if (isFavoriteMessageRow(row, favoriteMessageIds)) indices.push(index);
  }
  return indices;
}

function isFavoriteMessageRow(
  row: MessagesTimelineRow | undefined,
  favoriteMessageIds: ReadonlySet<string>,
) {
  return (
    row?.kind === "message" &&
    row.message.role !== "system" &&
    favoriteMessageIds.has(row.message.id)
  );
}

function findTurnFavoriteRowIndex(
  rows: ReadonlyArray<MessagesTimelineRow>,
  userRowIndex: number,
  favoriteMessageIds: ReadonlySet<string>,
) {
  for (let index = userRowIndex; index < rows.length; index += 1) {
    const row = rows[index];
    if (index > userRowIndex && row?.kind === "message" && row.message.role === "user") break;
    if (isFavoriteMessageRow(row, favoriteMessageIds)) return index;
  }
  return -1;
}

function resolveFinalAssistantTextForTurn(
  rows: ReadonlyArray<MessagesTimelineRow>,
  userRowIndex: number,
) {
  let finalAssistantText: string | null = null;
  for (let index = userRowIndex + 1; index < rows.length; index += 1) {
    const row = rows[index];
    if (row?.kind !== "message") {
      continue;
    }
    if (row.message.role === "user") {
      break;
    }
    if (row.message.role === "assistant" && /\S/.test(row.message.text)) {
      finalAssistantText = row.message.text;
    }
  }
  return finalAssistantText;
}

// Elements whose children run together; every other element is separated by a space.
// A tight list item holds its text bare, without the paragraph a loose one wraps it in.
const INLINE_PARENTS = new Set([
  "p",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "td",
  "th",
  "em",
  "strong",
  "del",
  "a",
  "code",
  "span",
  "sup",
  "sub",
]);

function markdownNodeText(node: Nodes): string {
  if (node.type === "text") return node.value;
  if (node.type === "element" && node.tagName === "br") return " ";
  if (node.type === "element" && node.tagName === "img") return String(node.properties.alt ?? "");
  if (node.type !== "element" && node.type !== "root") return "";
  // Footnote markers and the footnote list are not part of the message's prose.
  if (
    node.type === "element" &&
    (node.properties.dataFootnotes !== undefined || node.properties.dataFootnoteRef !== undefined)
  )
    return "";
  const separator = node.type === "element" && INLINE_PARENTS.has(node.tagName) ? "" : " ";
  const text = node.children.map(markdownNodeText).join(separator);
  // A thread autolink's only text is its URL.
  return node.type === "element" && node.tagName === "a" && parseThreadLinkHref(text) !== null
    ? "a thread"
    : text;
}

/** Markdown as one line of the text it renders, without markup or link targets. */
export function markdownPlainText(
  markdown: string,
  options?: { escapeHtml?: boolean; singleTilde?: boolean },
): string {
  return markdownNodeText(markdownTree(markdown, options)).replace(/\s+/g, " ").trim();
}

// The tooltip shows a few lines; bound parsing work for long messages and streaming responses.
function markdownMinimapPreview(
  markdown: string | null,
  options?: { escapeHtml?: boolean; singleTilde?: boolean },
) {
  if (markdown === null) return null;
  const compact = markdownPlainText(
    markdown.slice(0, splitsSurrogatePair(markdown, 1_500) ? 1_499 : 1_500),
    options,
  );
  return compact.length > 0 ? compact : null;
}

export function resolveTimelineMinimapPreview(
  item: TimelineMinimapItem | null,
): TimelineMinimapItem | null {
  return item === null
    ? null
    : {
        ...item,
        // Before markdown parsing, which would reduce a citation link to "Assistant quote".
        userText: markdownMinimapPreview(
          item.userText === null
            ? null
            : assistantCitationsToPlainText(
                replaceComposerContextReferences(item.userText, (reference) => reference.label),
              ),
          // As the bubble reads it: a single `~` stays text.
          { escapeHtml: true, singleTilde: false },
        ),
        assistantText: markdownMinimapPreview(item.assistantText),
      };
}
