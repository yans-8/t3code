import { createContext } from "react";

import { m } from "../../i18n/messages";
import { msg } from "gt-react";
import type { ComposerHandleRef } from "../../composerHandleContext";
import { toastManager } from "../ui/toast";
import {
  formatSelectionQuote,
  formatTableRowQuote,
} from "@t3tools/client-runtime/personal/quote-reply";

export { formatSelectionQuote };

/** Set around assistant markdown whose tables offer a reply per row. */
export const QuoteReplySourceContext = createContext(false);

const QUOTE_REPLY_SOURCE_SELECTOR = "[data-assistant-citation-source], [data-quote-reply-source]";

export function tableRowQuote(row: HTMLTableRowElement): string | null {
  const table = row.closest("table");
  const headerRow = table?.tHead?.rows[0] ?? null;
  const text = (cell: HTMLTableCellElement) => cell.innerText || cell.textContent || "";
  const headers = headerRow ? Array.from(headerRow.cells, text) : [];
  return formatTableRowQuote(headers, Array.from(row.cells, text));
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
