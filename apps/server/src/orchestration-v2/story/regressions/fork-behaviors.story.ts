import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import { GitCheckpointsEnabled } from "../../GitCheckpointPolicy.ts";
import { Provider, Story, Thread } from "../Story.ts";

/** Fork-owned guards migrated from the deleted RunExecutionService and ThreadFork tests. */
describe("Regressions: Yan fork", () => {
  const story = Story.make({ name: "yan-fork-regressions" });

  it.effect("settles a run without Git checkpoints when they are disabled", () => {
    const t1 = Thread.ref("checkpoints-disabled");
    return story(
      Story.runningTurn(t1, "edit something"),
      Story.emit(Provider.turnCompleted(t1)),
      Story.runs(t1, ["completed"]),
      Story.projection(t1, (p) => {
        assert.deepEqual(p.checkpoints, []);
      }),
    ).pipe(Effect.provideService(GitCheckpointsEnabled, false));
  });

  it.effect(
    "a fresh-session fork starts a new session from the source history, never natively",
    () => {
      const parent = Thread.ref("fresh-fork-parent");
      const child = Thread.ref("fresh-fork-child");
      return story(
        Story.runningTurn(parent, "base context"),
        Story.emit(Provider.assistantMessage(parent, "FORKED_SOURCE_MARKER")),
        Story.emit(Provider.turnCompleted(parent)),

        Story.when(Thread.fork(parent, child, { title: "Fresh fork", freshSession: true })),
        Story.when(Thread.send(child, "build on it")),

        // No Provider.forkThread call; startTurn carries the source thread's history inline.
        Story.turnStarts(child, /FORKED_SOURCE_MARKER[\s\S]*build on it/),
        Story.emit(Provider.turnCompleted(child)),
        Story.runs(child, ["completed"]),
        Story.projection(child, (p) => {
          assert.isTrue(p.contextTransfers[0]?.freshSession);
          assert.equal(p.contextTransfers[0]?.resolution?.strategy, "portable_context");
          assert.isNull(p.providerThreads[0]?.forkedFrom ?? null);
        }),
      );
    },
  );
});
