import * as Schema from "effect/Schema";

import { ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

export const ThreadTitleSuggestionInput = Schema.Struct({ threadId: ThreadId });

/** A title the thread could take now, without saving it. Null keeps the current one. */
export const ThreadTitleSuggestion = Schema.Struct({
  title: Schema.NullOr(TrimmedNonEmptyString),
});
export type ThreadTitleSuggestion = typeof ThreadTitleSuggestion.Type;

export class ThreadTitleSuggestionError extends Schema.TaggedError<ThreadTitleSuggestionError>()(
  "ThreadTitleSuggestionError",
  { message: Schema.String },
) {}
