import { createContext } from "react";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";

import { m } from "../../i18n/messages";
import { msg } from "gt-react";
import type { ComposerHandleRef } from "../../composerHandleContext";
import { toastManager } from "../ui/toast";
import { captureAssistantTableRow } from "../../lib/assistantTextSelection";

/** Set around assistant markdown whose tables offer a reply per row. */
export const QuoteReplySourceContext = createContext(false);

const QUOTE_REPLY_SOURCE_SELECTOR = "[data-assistant-citation-source], [data-quote-reply-source]";

/** Selected text as a Markdown quote followed by a blank line, or null when nothing is selected. */
export function formatSelectionQuote(text: string): string | null {
  const lines = text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.trimEnd());
  while (lines.length > 0 && lines[0] === "") lines.shift();
  while (lines.length > 0 && lines.at(-1) === "") lines.pop();
  if (lines.length === 0) return null;
  return `${lines.map((line) => (line === "" ? ">" : `> ${line}`)).join("\n")}\n\n`;
}

/** One table row as `> Header: value · Header: value`, skipping empty cells. */
export function formatTableRowQuote(
  headers: ReadonlyArray<string>,
  cells: ReadonlyArray<string>,
): string | null {
  const clean = (value: string | undefined) => (value ?? "").replace(/\s+/g, " ").trim();
  const parts = cells.flatMap((cell, index) => {
    const value = clean(cell);
    if (value === "") return [];
    const header = clean(headers[index]);
    return [header === "" ? value : `${header}: ${value}`];
  });
  return parts.length === 0 ? null : `> ${parts.join(" · ")}\n\n`;
}

export function tableRowQuote(row: HTMLTableRowElement): string | null {
  const table = row.closest("table");
  const headerRow = table?.tHead?.rows[0] ?? null;
  const text = (cell: HTMLTableCellElement) => cell.innerText || cell.textContent || "";
  const headers = headerRow ? Array.from(headerRow.cells, text) : [];
  const quote = formatTableRowQuote(headers, Array.from(row.cells, text));
  if (quote === null) return null;
  const source = row.closest<HTMLElement>("[data-assistant-citation-source]");
  const messageId = source?.dataset.assistantCitationSource;
  const threadId = source?.dataset.assistantCitationThread;
  const environmentId = source?.dataset.assistantCitationEnvironment;
  if (!source || !messageId || !threadId || !environmentId) return quote;
  const selector = captureAssistantTableRow(source, row);
  if (!selector) return quote;
  const citation = serializeAssistantCitation({
    version: 1,
    messageId: MessageId.make(messageId),
    threadId: ThreadId.make(threadId),
    environmentId: EnvironmentId.make(environmentId),
    ...selector,
  });
  return `${quote.trimEnd()}\n\n${citation}\n\n`;
}

/** The selected text when it lies inside one assistant reply outside a side chat, whose own
 * composer takes its replies through the selection toolbar. */
export function readAssistantSelectionText(): string | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed || selection.rangeCount !== 1) return null;
  const common = selection.getRangeAt(0).commonAncestorContainer;
  const element = common instanceof Element ? common : common.parentElement;
  if (!element?.closest(QUOTE_REPLY_SOURCE_SELECTOR) || element.closest("[data-side-chat-pane]")) {
    return null;
  }
  const text = selection.toString();
  return text.trim() === "" ? null : text;
}

/** Puts `quote` at the start of the composer and focuses its end; toasts when it cannot. */
export function insertQuoteReply(composerRef: ComposerHandleRef | null, quote: string): boolean {
  const inserted = composerRef?.current?.prependText(quote) ?? false;
  if (!inserted) {
    toastManager.add({
      type: "warning",
      title: m(msg("The composer is not ready")),
      description: m(msg("Try replying after the connection or pending input is resolved.")),
    });
  }
  return inserted;
}
