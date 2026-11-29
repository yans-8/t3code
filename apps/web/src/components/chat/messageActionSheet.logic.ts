export {
  resolveMessageActions,
  type MessageAction,
} from "@t3tools/client-runtime/personal/message-actions";

// Presses on these keep their own behaviour: links and media get the system's preview,
// controls their tap, fields their caret.
const LONG_PRESS_EXEMPT_SELECTOR =
  "a, button, input, textarea, select, summary, label, img, video, audio, iframe, [contenteditable=''], [contenteditable='true'], [role='button'], [role='menuitem'], [data-message-long-press='off']";

export interface MessageLongPressTarget {
  readonly rowId: string;
}

/** The message row a press on `target` belongs to, or null when the press is not for the sheet. */
export function resolveMessageLongPressTarget(
  target: EventTarget | null,
): MessageLongPressTarget | null {
  if (!(target instanceof Element)) return null;
  if (target.closest(LONG_PRESS_EXEMPT_SELECTOR)) return null;
  const row = target.closest<HTMLElement>("[data-timeline-row-id]");
  if (!row) return null;
  const kind = row.dataset.timelineRowKind;
  if (kind !== "message" && kind !== "assistant-meta") return null;
  if (row.dataset.messageRole === "system") return null;
  const rowId = row.dataset.timelineRowId;
  return rowId ? { rowId } : null;
}

/** A long-press never takes over a selection the user is making or adjusting. */
export function hasActiveTextSelection(selection: Pick<Selection, "isCollapsed"> | null) {
  return selection !== null && !selection.isCollapsed;
}
