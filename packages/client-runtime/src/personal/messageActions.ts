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
