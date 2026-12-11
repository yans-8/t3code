import * as Schema from "effect/Schema";

import { MessageId, TrimmedString } from "./baseSchemas.ts";

/** Longer queries are cut to this before they are sent. */
export const CONVERSATION_SEARCH_QUERY_MAX_LENGTH = 200;
/** Results past this many are dropped. */
export const CONVERSATION_SEARCH_RESULT_LIMIT = 50;

export const ConversationSearchInput = Schema.Struct({
  query: TrimmedString.check(
    Schema.isMinLength(2),
    Schema.isMaxLength(CONVERSATION_SEARCH_QUERY_MAX_LENGTH),
  ),
  /** Skip the external transcript index when another host already searched it. */
  liveOnly: Schema.optionalKey(Schema.Boolean),
  /** Fetch the transcript index separately so live matches can be shown first. */
  indexedOnly: Schema.optionalKey(Schema.Boolean),
});
export type ConversationSearchInput = typeof ConversationSearchInput.Type;

/**
 * One conversation the external search command found. The server bounds every field; see
 * docs/user/conversation-search.md for the command's output contract.
 */
export const ConversationSearchResult = Schema.Struct({
  /** The command's own identifier, such as `claude:<session id>`. */
  id: Schema.NullOr(Schema.String),
  title: Schema.String,
  /** The tool the conversation happened in, as the command names it. */
  source: Schema.NullOr(Schema.String),
  /** When the conversation happened, as the command wrote it (ISO 8601 when it follows the contract). */
  date: Schema.NullOr(Schema.String),
  snippet: Schema.NullOr(Schema.String),
  /** Present for a native T3 message hit. */
  messageId: Schema.optionalKey(MessageId),
  /** An `http(s)` page, a `t3-thread://` link, or another app's own link scheme. */
  url: Schema.NullOr(Schema.String),
});
export type ConversationSearchResult = typeof ConversationSearchResult.Type;

export const ConversationSearchResults = Schema.Struct({
  results: Schema.Array(ConversationSearchResult),
});
export type ConversationSearchResults = typeof ConversationSearchResults.Type;

export const ConversationSearchFailure = Schema.Literals([
  "not-configured",
  "invalid-command",
  "failed",
  "timed-out",
  "output-too-large",
  "invalid-output",
]);
export type ConversationSearchFailure = typeof ConversationSearchFailure.Type;

export class ConversationSearchError extends Schema.TaggedError<ConversationSearchError>()(
  "ConversationSearchError",
  {
    reason: ConversationSearchFailure,
    exitCode: Schema.optional(Schema.Number),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "not-configured":
        return "No conversation search command is set in Settings.";
      case "invalid-command":
        return "The conversation search command must be an absolute path to a program.";
      case "failed":
        return this.exitCode === undefined
          ? "The conversation search command could not be run."
          : `The conversation search command exited with code ${this.exitCode}.`;
      case "timed-out":
        return "The conversation search command took too long and was stopped.";
      case "output-too-large":
        return "The conversation search command printed more output than T3 Code accepts.";
      case "invalid-output":
        return "The conversation search command did not print the expected JSON.";
    }
  }
}
