import { assert, describe, it } from "@effect/vitest";
import {
  EnvironmentId,
  type OrchestrationV2DomainEvent,
  type OrchestrationV2ThreadShell,
  type OrchestrationV2ThreadShellSnapshot,
  ProjectId,
  ProviderInstanceId,
  RunId,
  RuntimeRequestId,
  ThreadId,
  type WebPushNotificationPayload,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import * as ServerEnvironment from "../environment/ServerEnvironment.ts";
import * as Orchestrator from "../orchestration-v2/Orchestrator.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as NeedsYouPush from "./NeedsYouPush.ts";
import {
  NeedsYouDebounce,
  childNeedsYouReason,
  ownNeedsYouReason,
  scanStuckThreads,
} from "./NeedsYouPush.logic.ts";
import * as WebPush from "./WebPush.ts";

const EPOCH = DateTime.makeUnsafe(0);
const MINUTE = 60_000;

const shell = (
  id: string,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell => {
  const threadId = ThreadId.make(id);
  return {
    id: threadId,
    projectId: ProjectId.make("project-1"),
    title: `Thread ${id}`,
    providerInstanceId: ProviderInstanceId.make("codex"),
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-5.4" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    activeRunId: null,
    latestRunId: null,
    status: "idle",
    pendingRuntimeRequest: null,
    latestVisibleMessage: null,
    latestUserMessageAt: null,
    hasActionableProposedPlan: false,
    itemCount: 0,
    visibleItemCount: 0,
    createdAt: EPOCH,
    updatedAt: EPOCH,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
    ...overrides,
  };
};

const running = (id: string, overrides: Partial<OrchestrationV2ThreadShell> = {}) =>
  shell(id, {
    activeRunId: RunId.make(`run-${id}`),
    latestRunId: RunId.make(`run-${id}`),
    status: "running",
    ...overrides,
  });

const asking = (
  kind: "command" | "user_input" | "auth_refresh",
  id = "request-1",
  userOnly?: boolean,
): OrchestrationV2ThreadShell["pendingRuntimeRequest"] => ({
  id: RuntimeRequestId.make(id),
  kind,
  createdAt: EPOCH,
  ...(userOnly === undefined ? {} : { userOnly }),
});

const subagentOf = (parent: string, id: string, overrides: Partial<OrchestrationV2ThreadShell>) =>
  running(id, {
    creationSource: "server",
    lineage: {
      rootThreadId: ThreadId.make(parent),
      parentThreadId: ThreadId.make(parent),
      relationshipToParent: "subagent",
    },
    ...overrides,
  });

describe("Needs you reasons", () => {
  it("names what the user must do, like the sidebar", () => {
    assert.strictEqual(ownNeedsYouReason({ kind: "command" }), "Approve a command");
    assert.strictEqual(ownNeedsYouReason({ kind: "file-change" }), "Approve file changes");
    assert.strictEqual(ownNeedsYouReason({ kind: "user_input" }), "Answer a question");
    assert.strictEqual(
      ownNeedsYouReason({ kind: "user_input", userOnly: true }),
      "Sign in or enter a secret",
    );
    assert.strictEqual(ownNeedsYouReason({ kind: "dynamic_tool_call" }), "Approve a request");
    assert.isNull(ownNeedsYouReason({ kind: "auth_refresh" }));
  });

  it("hands a subagent's approvals to the user but leaves its questions to the coordinator", () => {
    assert.strictEqual(
      childNeedsYouReason(subagentOf("p", "c", { pendingRuntimeRequest: asking("command") })),
      "Approve a subagent's request",
    );
    assert.isNull(
      childNeedsYouReason(subagentOf("p", "c", { pendingRuntimeRequest: asking("user_input") })),
    );
    assert.strictEqual(
      childNeedsYouReason(
        subagentOf("p", "c", { pendingRuntimeRequest: asking("user_input", "r", true) }),
      ),
      "Answer a subagent's question",
    );
    // A provider-native subagent asks on its parent, which pushes for itself.
    assert.isNull(
      childNeedsYouReason(
        subagentOf("p", "c", {
          creationSource: "provider",
          pendingRuntimeRequest: asking("command"),
        }),
      ),
    );
  });
});

describe("NeedsYouDebounce", () => {
  it("announces each wait once and folds a burst on one thread into one push", () => {
    const debounce = new NeedsYouDebounce(MINUTE);
    assert.isTrue(debounce.admit("t", "request:1", 0));
    assert.isFalse(debounce.admit("t", "request:1", 5 * MINUTE));
    // A second approval right after the first stays quiet, and stays quiet when re-emitted.
    assert.isFalse(debounce.admit("t", "request:2", 10_000));
    assert.isFalse(debounce.admit("t", "request:2", 5 * MINUTE));
    assert.isTrue(debounce.admit("t", "request:3", 5 * MINUTE));
    // Other threads are independent.
    assert.isTrue(debounce.admit("u", "request:9", 5 * MINUTE));
  });
});

describe("scanStuckThreads", () => {
  const scan = (threads: ReadonlyArray<OrchestrationV2ThreadShell>, nowMs = 11 * MINUTE) =>
    scanStuckThreads({ threads, nowMs, thresholdMs: 10 * MINUTE });

  it("finds a working run silent past the threshold and says when the next one would be", () => {
    const fresh = running("fresh", { updatedAt: DateTime.makeUnsafe(6 * MINUTE) });
    const result = scan([running("silent"), fresh]);
    assert.deepStrictEqual(
      result.stuck.map((entry) => [entry.thread.id, entry.runId]),
      [[ThreadId.make("silent"), RunId.make("run-silent")]],
    );
    assert.strictEqual(result.wakeInMs, 5 * MINUTE);
  });

  it("skips runs waiting on the user, another thread, background work or a working subagent", () => {
    const result = scan([
      running("asking", { pendingRuntimeRequest: asking("command") }),
      running("waiting-on-thread", { blockedOnThreadWait: true }),
      running("parked", {
        pendingBackgroundTasks: [{ id: "task", kind: "subagent", awaited: true } as never],
      }),
      running("parent"),
      subagentOf("parent", "child", {}),
      shell("idle"),
    ]);
    assert.deepStrictEqual(result.stuck, []);
    assert.isNull(result.wakeInMs);
  });

  it("is off at a zero threshold", () => {
    assert.deepStrictEqual(
      scanStuckThreads({ threads: [running("x")], nowMs: 1e9, thresholdMs: 0 }),
      {
        stuck: [],
        wakeInMs: null,
      },
    );
  });
});

const runtimeRequest = (threadId: string, status: "pending" | "resolved" = "pending") =>
  ({
    type: "runtime-request.updated",
    threadId: ThreadId.make(threadId),
    payload: { id: RuntimeRequestId.make("request-1"), kind: "command", status },
  }) as unknown as OrchestrationV2DomainEvent;

const runUpdated = (threadId: string, status: string) =>
  ({
    type: "run.updated",
    threadId: ThreadId.make(threadId),
    payload: { id: RunId.make(`run-${threadId}`), status },
  }) as unknown as OrchestrationV2DomainEvent;

const reactor = (input: {
  readonly threads: ReadonlyArray<OrchestrationV2ThreadShell>;
  readonly sent: Array<WebPushNotificationPayload>;
  readonly enabled?: boolean;
}) => {
  const byId = new Map(input.threads.map((thread) => [thread.id, thread] as const));
  return NeedsYouPush.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        Layer.mock(Orchestrator.OrchestratorV2)({}),
        Layer.mock(ProjectionStore.ProjectionStoreV2)({
          getThreadShell: (threadId) => Effect.succeed(byId.get(threadId) ?? null),
          getShellSnapshot: (options) =>
            Effect.succeed({
              schemaVersion: 2,
              snapshotSequence: 1,
              threads: (options?.threadIds ?? []).flatMap((id) => byId.get(id) ?? []),
              archivedThreads: [],
            } as unknown as OrchestrationV2ThreadShellSnapshot),
        }),
        ServerSettings.ServerSettingsService.layerTest({
          webPushEnabled: input.enabled ?? true,
          webPushStuckMinutes: 10,
        }),
        Layer.mock(ServerEnvironment.ServerEnvironment)({
          getEnvironmentId: Effect.succeed(EnvironmentId.make("env-1")),
        }),
        Layer.mock(WebPush.WebPush)({
          hasSubscriptions: Effect.succeed(true),
          send: (payload) =>
            Effect.sync(() => {
              input.sent.push(payload);
              return { sent: 1, removed: 0, failed: 0 };
            }),
        }),
      ),
    ),
  );
};

describe("NeedsYouPush", () => {
  it.effect("pushes a thread once when it starts waiting on an approval", () => {
    const sent: Array<WebPushNotificationPayload> = [];
    const thread = running("hulken", {
      title: "Hulken reply",
      pendingRuntimeRequest: asking("command"),
    });
    return Effect.gen(function* () {
      const push = yield* NeedsYouPush.NeedsYouPush;
      yield* push.handle(runtimeRequest("hulken"));
      yield* push.handle(runtimeRequest("hulken"));
      yield* push.handle(runtimeRequest("hulken", "resolved"));
      assert.deepStrictEqual(sent, [
        {
          title: "Hulken reply",
          body: "Approve a command",
          tag: NeedsYouPush.threadNotificationTag("env-1", "hulken"),
          url: "/env-1/hulken",
        },
      ]);
    }).pipe(Effect.provide(reactor({ threads: [thread], sent })));
  });

  it.effect("sends nothing while web push is off", () => {
    const sent: Array<WebPushNotificationPayload> = [];
    const thread = running("t", { pendingRuntimeRequest: asking("command") });
    return Effect.gen(function* () {
      yield* (yield* NeedsYouPush.NeedsYouPush).handle(runtimeRequest("t"));
      assert.deepStrictEqual(sent, []);
    }).pipe(Effect.provide(reactor({ threads: [thread], sent, enabled: false })));
  });

  it.effect("pushes a subagent's approval on its listed parent, and not a snoozed thread", () => {
    const sent: Array<WebPushNotificationPayload> = [];
    const threads = [
      running("parent", { title: "Build" }),
      subagentOf("parent", "child", { pendingRuntimeRequest: asking("command") }),
      subagentOf("parent", "asks-coordinator", { pendingRuntimeRequest: asking("user_input") }),
      running("snoozed", {
        pendingRuntimeRequest: asking("command"),
        snoozedUntil: DateTime.makeUnsafe(60 * MINUTE),
      }),
    ];
    return Effect.gen(function* () {
      const push = yield* NeedsYouPush.NeedsYouPush;
      yield* push.handle(runtimeRequest("child"));
      yield* push.handle(runtimeRequest("asks-coordinator"));
      yield* push.handle(runtimeRequest("snoozed"));
      assert.deepStrictEqual(
        sent.map((payload) => [payload.title, payload.body, payload.url]),
        [["Build", "Approve a subagent's request", "/env-1/parent"]],
      );
    }).pipe(Effect.provide(reactor({ threads, sent })));
  });

  it.effect(
    "pushes a run that goes silent past the threshold once, and reports the next deadline",
    () => {
      const sent: Array<WebPushNotificationPayload> = [];
      const threads = [running("silent", { title: "Atlas sweep" }), running("busy")];
      return Effect.gen(function* () {
        const push = yield* NeedsYouPush.NeedsYouPush;
        // Nothing is tracked until a run starts.
        assert.isNull(yield* push.checkStuck);
        yield* push.handle(runUpdated("silent", "running"));
        yield* push.handle(runUpdated("busy", "running"));
        assert.strictEqual(yield* push.checkStuck, 10 * MINUTE);
        yield* TestClock.adjust("11 minutes");
        yield* push.checkStuck;
        yield* push.checkStuck;
        assert.deepStrictEqual(
          sent.map((payload) => [payload.title, payload.body]),
          [
            ["Atlas sweep", "No progress for 10 min"],
            ["Thread busy", "No progress for 10 min"],
          ],
        );
        // A finished run is no longer watched.
        yield* push.handle(runUpdated("silent", "completed"));
        yield* push.handle(runUpdated("busy", "completed"));
        assert.isNull(yield* push.checkStuck);
      }).pipe(Effect.provide(reactor({ threads, sent })));
    },
  );
});
