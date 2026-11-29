import type {
  EnvironmentId,
  OrchestrationV2DomainEvent,
  OrchestrationV2ThreadShell,
  ThreadId,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import {
  asksParent,
  childNeedsYouReason,
  isListedThreadLineage,
  isSnoozed,
  NeedsYouDebounce,
  ownNeedsYouReason,
  scanStuckThreads,
} from "./NeedsYouPush.logic.ts";
import * as WebPush from "./WebPush.ts";

// Back-to-back approvals on one thread reach the device once.
const QUIET_MS = 60_000;
const MAX_PARENT_DEPTH = 8;
// Wake a moment after the deadline so the shell's own clock has crossed it.
const STUCK_WAKE_SLACK_MS = 1_000;

const TAG_HASH_OFFSET_BASIS = 0xcbf29ce484222325n;
const TAG_HASH_PRIME = 0x100000001b3n;
const TAG_HASH_MASK = 0xffffffffffffffffn;

/** apps/web's `threadNotificationTag`, so a push and the open app's own alert replace each other. */
export function threadNotificationTag(environmentId: string, threadId: string): string {
  const key = `${environmentId}:${threadId}`;
  let hash = TAG_HASH_OFFSET_BASIS;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= BigInt(key.charCodeAt(index));
    hash = (hash * TAG_HASH_PRIME) & TAG_HASH_MASK;
  }
  return hash.toString(16).padStart(16, "0");
}

const ACTIVE_RUN_STATUSES: ReadonlySet<string> = new Set([
  "preparing",
  "queued",
  "starting",
  "running",
  "waiting",
]);

/**
 * Pushes a thread to subscribed browsers when it starts needing the user: a pending approval or
 * question (its own, or a subagent's it must answer), or a run silent for `webPushStuckMinutes`.
 * Reacts to domain events; the stuck check is one sleep until the earliest deadline, never a poll.
 */
export class NeedsYouPush extends Context.Service<
  NeedsYouPush,
  {
    readonly start: () => Effect.Effect<void, never, Scope.Scope>;
    readonly handle: (event: OrchestrationV2DomainEvent) => Effect.Effect<void>;
    /** Pushes newly stuck threads; returns ms until the next could be, or null when none can. */
    readonly checkStuck: Effect.Effect<number | null>;
  }
>()("t3/webPush/NeedsYouPush") {}

const make = Effect.gen(function* () {
  const engine = yield* Orchestrator.OrchestratorV2;
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const settings = yield* ServerSettings.ServerSettingsService;
  const environment = yield* ServerEnvironment.ServerEnvironment;
  const webPush = yield* WebPush.WebPush;
  const debounce = new NeedsYouDebounce(QUIET_MS);
  // Threads (subagents included) whose latest run is live, the only ones that can go stuck.
  const liveRuns = new Set<ThreadId>();
  const wake = yield* Queue.sliding<void>(1);

  const pushSettings = settings.getSettings.pipe(
    Effect.map((current) => ({
      enabled: current.webPushEnabled,
      stuckMinutes: current.webPushStuckMinutes,
    })),
    Effect.orElseSucceed(() => ({ enabled: false, stuckMinutes: 0 })),
  );

  const active = Effect.gen(function* () {
    if (!(yield* pushSettings).enabled) return false;
    return yield* webPush.hasSubscriptions;
  });

  const notify = Effect.fnUntraced(function* (
    thread: OrchestrationV2ThreadShell,
    reason: string,
    waitKey: string,
  ) {
    const nowMs = yield* Clock.currentTimeMillis;
    if (thread.archivedAt !== null || thread.deletedAt !== null || isSnoozed(thread, nowMs)) return;
    if (!debounce.admit(thread.id, waitKey, nowMs)) return;
    const environmentId: EnvironmentId = yield* environment.getEnvironmentId;
    yield* webPush.send(
      {
        title: thread.title.trim() || "Thread",
        body: reason,
        tag: threadNotificationTag(environmentId, thread.id),
        url: `/${encodeURIComponent(environmentId)}/${encodeURIComponent(thread.id)}`,
      },
      { topic: `${environmentId}:${thread.id}` },
    );
  });

  /** The listed thread a child's ask shows on, up its subagent and side chat chain. */
  const listedAncestor = Effect.fnUntraced(function* (child: OrchestrationV2ThreadShell) {
    let parentId = child.lineage.parentThreadId;
    for (let depth = 0; parentId !== null && depth < MAX_PARENT_DEPTH; depth += 1) {
      const parent = yield* projections.getThreadShell(parentId);
      if (parent === null) return null;
      if (isListedThreadLineage(parent.lineage)) return parent;
      if (!asksParent(parent)) return null;
      parentId = parent.lineage.parentThreadId;
    }
    return null;
  });

  const onPendingRequest = Effect.fnUntraced(function* (threadId: ThreadId) {
    if (!(yield* active)) return;
    const thread = yield* projections.getThreadShell(threadId);
    const request = thread?.pendingRuntimeRequest ?? null;
    if (thread === null || request === null) return;
    if (isListedThreadLineage(thread.lineage)) {
      const reason = ownNeedsYouReason(request);
      if (reason !== null) yield* notify(thread, reason, `request:${request.id}`);
      return;
    }
    const reason = childNeedsYouReason(thread);
    if (reason === null) return;
    const parent = yield* listedAncestor(thread);
    if (parent !== null) yield* notify(parent, reason, `request:${request.id}`);
  });

  const handle: NeedsYouPush["Service"]["handle"] = Effect.fnUntraced(
    function* (event) {
      if (event.type === "run.updated") {
        if (ACTIVE_RUN_STATUSES.has(event.payload.status)) {
          if (!liveRuns.has(event.threadId)) {
            liveRuns.add(event.threadId);
            yield* Queue.offer(wake, undefined);
          }
        } else {
          liveRuns.delete(event.threadId);
        }
        return;
      }
      if (event.type === "runtime-request.updated" && event.payload.status === "pending") {
        yield* onPendingRequest(event.threadId);
      }
    },
    (effect, event) =>
      effect.pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("pushing a thread that needs the user failed", {
            threadId: event.threadId,
            cause,
          }),
        ),
      ),
  );

  const checkStuck: NeedsYouPush["Service"]["checkStuck"] = Effect.gen(function* () {
    const { enabled, stuckMinutes } = yield* pushSettings;
    if (!enabled || stuckMinutes === 0 || liveRuns.size === 0) return null;
    if (!(yield* webPush.hasSubscriptions)) return null;
    const snapshot = yield* projections.getShellSnapshot({ threadIds: [...liveRuns] });
    const present = new Set(snapshot.threads.map((thread) => thread.id));
    for (const threadId of liveRuns) {
      if (!present.has(threadId)) liveRuns.delete(threadId);
    }
    const scan = scanStuckThreads({
      threads: snapshot.threads,
      nowMs: yield* Clock.currentTimeMillis,
      thresholdMs: stuckMinutes * 60_000,
    });
    for (const { thread, runId } of scan.stuck) {
      yield* notify(thread, `No progress for ${stuckMinutes} min`, `stuck:${runId}`);
    }
    return scan.wakeInMs;
  }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning("checking for stuck threads to push failed", { cause }).pipe(
        Effect.as(null),
      ),
    ),
  );

  const stuckWatch = Effect.forever(
    Effect.gen(function* () {
      const wakeInMs = yield* checkStuck;
      const nextRun = Queue.take(wake);
      yield* wakeInMs === null
        ? nextRun
        : Effect.raceFirst(Effect.sleep(Duration.millis(wakeInMs + STUCK_WAKE_SLACK_MS)), nextRun);
    }),
  );

  const start: NeedsYouPush["Service"]["start"] = Effect.fn("NeedsYouPush.start")(function* () {
    yield* forkParked(
      Stream.runForEach(engine.streamDomainEvents, handle).pipe(
        Effect.catchCause((cause) =>
          Effect.logWarning("needs you push event stream failed", { cause }),
        ),
      ),
    );
    yield* forkParked(stuckWatch);
  });

  return NeedsYouPush.of({ start, handle, checkStuck });
});

export const layer = Layer.effect(NeedsYouPush, make);
