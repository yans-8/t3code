import type { ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";

/**
 * Threads whose title was just flagged as out of date, so the title service can write the
 * suggestion before anyone hovers. The default drops requests; share the live layer between the
 * orchestrator that flags drift and the title service that drains it.
 */
export class ThreadTitleSuggestionRequests extends Context.Reference<{
  readonly offer: (threadId: ThreadId) => Effect.Effect<void>;
  readonly take: Effect.Effect<ThreadId>;
}>("t3/orchestration-v2/ThreadTitleSuggestionRequests", {
  defaultValue: () => ({ offer: () => Effect.void, take: Effect.never }),
}) {}

export const layer = Layer.effect(
  ThreadTitleSuggestionRequests,
  Effect.gen(function* () {
    // Sliding: a burst of flagged threads keeps the newest; a dropped one falls back to hover.
    const queue = yield* Queue.sliding<ThreadId>(64);
    return {
      offer: Effect.fn("ThreadTitleSuggestionRequests.offer")(function (threadId: ThreadId) {
        return Queue.offer(queue, threadId).pipe(Effect.asVoid);
      }),
      take: Queue.take(queue),
    };
  }),
);
