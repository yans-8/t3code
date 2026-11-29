/** What a touch long-press on a message offers: the actions its hover row has on the Mac. */
export type MessageAction =
  | "copy"
  | "reply"
  | "reply-row"
  | "pin"
  | "read-aloud"
  | "star"
  | "select";

export function resolveMessageActions(input: {
  readonly role: "user" | "assistant";
  readonly streaming: boolean;
  readonly hasText: boolean;
  /** The thread takes structured replies to a response (else Reply quotes it). */
  readonly canReplyToResponse: boolean;
  /** An assistant message item, which can be pinned and read aloud. */
  readonly assistantMessageItem: boolean;
  readonly canSpeak: boolean;
  readonly canStar: boolean;
  /** The press landed on a table row, which Reply can quote on its own. */
  readonly onTableRow: boolean;
}): MessageAction[] {
  const settled = !input.streaming;
  const actions: MessageAction[] = [];
  if (input.hasText && settled) {
    actions.push("copy", "reply");
    if (input.onTableRow) actions.push("reply-row");
  }
  const settledReply =
    input.role === "assistant" && input.assistantMessageItem && input.hasText && settled;
  if (settledReply && input.canReplyToResponse) actions.push("pin");
  if (settledReply && input.canSpeak) actions.push("read-aloud");
  if (input.canStar && settled) actions.push("star");
  if (input.hasText) actions.push("select");
  return actions;
}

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
