import { assert, describe, it, vi } from "@effect/vitest";
import * as NodeServices from "@effect/platform-node/NodeServices";
import {
  CommandId,
  type ChatAttachment,
  EventId,
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ProviderThreadId,
  RunId,
  TextGenerationError,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ProjectStore from "./ProjectStore.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import { CodexProviderCapabilitiesV2 } from "./Adapters/CodexAdapterV2.ts";
import * as CommandReceiptStore from "./CommandReceiptStore.ts";
import * as EffectOutbox from "./EffectOutbox.ts";
import * as EventSink from "./EventSink.ts";
import * as ProviderAdapterRegistry from "./ProviderAdapterRegistry.ts";
import * as ThreadManagement from "./ThreadManagementService.ts";
import * as ThreadTitleRegeneration from "./ThreadTitleRegenerationService.ts";
import * as ThreadTitleSuggestionRequests from "./ThreadTitleSuggestionRequests.ts";
import * as ProviderReplayHarness from "./testkit/ProviderReplayHarness.ts";
import { placeholderThreadTitle } from "./placeholderThreadTitle.ts";
import type * as ProviderAdapter from "@t3tools/provider-core/server/ProviderAdapter";

const projectId = ProjectId.make("project:title-regeneration");
const modelSelection = {
  instanceId: ProviderInstanceId.make("codex"),
  model: "gpt-5.1-codex",
} as const;

const adapter = {
  instanceId: modelSelection.instanceId,
  driver: ProviderDriverKind.make("codex"),
  getCapabilities: () => Effect.succeed(CodexProviderCapabilitiesV2),
  planSelectionTransition: () => Effect.succeed({ type: "apply_on_next_turn" as const }),
  openSession: () => Effect.die("provider execution is disabled in title regeneration tests"),
} as ProviderAdapter.ProviderAdapterV2["Service"];

function makeHarness(
  options: {
    readonly titleDriftFixtureKey?: string;
    readonly generateTitle?: TextGeneration.TextGeneration["Service"]["generateThreadTitle"];
  } = {},
) {
  const layerDatabase = SqlitePersistence.layerMemory;
  const layerRegistry = ProviderAdapterRegistry.layerFromAdapters([adapter]);
  const layerOrchestrator = ProviderReplayHarness.layerWithRegistry(
    { name: "thread-title-regeneration" },
    layerRegistry,
    {
      databaseLayer: layerDatabase,
      runEffectWorker: false,
      ...(options.titleDriftFixtureKey === undefined
        ? {}
        : { titleDriftFixtureKey: options.titleDriftFixtureKey }),
    },
  );
  const layerServerSettings = ServerSettings.layerTest({});
  const layerThreadManagement = ThreadManagement.layer.pipe(
    Layer.provide(layerOrchestrator),
    Layer.provide(layerServerSettings),
    Layer.provide(CommandReceiptStore.layer.pipe(Layer.provide(layerDatabase))),
  );
  const layerOutbox = EffectOutbox.layer.pipe(Layer.provide(layerDatabase));
  const generateThreadTitle = vi.fn(
    options.generateTitle ?? (() => Effect.succeed({ title: "Generated title" })),
  );
  const layerProjectedProjects = Layer.mock(ProjectStore.ProjectStoreV2)({
    get: (requestedProjectId) =>
      Effect.succeed(
        requestedProjectId === projectId
          ? Option.some({
              projectId,
              title: "Project",
              workspaceRoot: "/repo",
              defaultModelSelection: modelSelection,
              defaultThreadEnvMode: null,
              hasCustomTitle: false,
              autoPull: false,
              faviconPath: null,
              projectIcon: null,
              scripts: [],
              trackedFolders: [],
              pinnedAt: null,
              archivedAt: null,
              createdAt: "2026-06-20T00:00:00.000Z",
              updatedAt: "2026-06-20T00:00:00.000Z",
              deletedAt: null,
            })
          : Option.none(),
      ),
  });
  const layerTitleRegeneration = ThreadTitleRegeneration.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        layerThreadManagement,
        layerProjectedProjects,
        ThreadTitleSuggestionRequests.layer,
        Layer.mock(TextGeneration.TextGeneration)({ generateThreadTitle }),
        layerServerSettings,
        NodeServices.layer,
      ),
    ),
  );
  return {
    layer: Layer.mergeAll(
      layerOrchestrator,
      layerThreadManagement,
      layerTitleRegeneration,
      layerOutbox,
      layerDatabase,
    ),
    generateThreadTitle,
  };
}

function createThread(input: {
  readonly command: string;
  readonly thread: string;
  readonly worktreePath?: string;
  readonly title?: string;
}) {
  return Effect.gen(function* () {
    const threads = yield* ThreadManagement.ThreadManagementService;
    const threadId = ThreadId.make(input.thread);
    yield* threads.dispatch({
      type: "thread.create",
      commandId: CommandId.make(input.command),
      threadId,
      projectId,
      title: input.title ?? "Seed title",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      branch: null,
      worktreePath: input.worktreePath ?? null,
      createdBy: "user",
      creationSource: "web",
    });
    return threadId;
  });
}

function dispatchUserMessage(input: {
  readonly command: string;
  readonly threadId: ThreadId;
  readonly text: string;
  readonly attachments?: ReadonlyArray<ChatAttachment>;
}) {
  return Effect.gen(function* () {
    const threads = yield* ThreadManagement.ThreadManagementService;
    yield* threads.dispatch({
      type: "message.dispatch",
      commandId: CommandId.make(input.command),
      threadId: input.threadId,
      messageId: MessageId.make(`${input.command}:message`),
      text: input.text,
      attachments: input.attachments ?? [],
      modelSelection,
      dispatchMode: { type: "defer_start" },
      createdBy: "user",
      creationSource: "web",
    });
  });
}

/** Records a settled source run with one exchange, as a provider turn would. */
function recordRun(input: {
  readonly threadId: ThreadId;
  readonly runId: RunId;
  readonly ordinal: number;
  readonly user: string;
  readonly assistant: string;
  readonly status?: "completed" | "rolled_back";
  readonly publishCompletion?: boolean;
}) {
  return Effect.gen(function* () {
    const eventSink = yield* EventSink.EventSinkV2;
    const now = yield* DateTime.now;
    const providerThreadId = ProviderThreadId.make(`${input.threadId}:provider`);
    const message = (role: "user" | "assistant", text: string) => ({
      id: EventId.make(`${input.runId}:${role}`),
      type: "message.updated" as const,
      threadId: input.threadId,
      runId: input.runId,
      occurredAt: now,
      payload: {
        id: MessageId.make(`${input.runId}:${role}`),
        threadId: input.threadId,
        runId: input.runId,
        nodeId: null,
        role,
        text,
        attachments: [],
        streaming: false,
        createdBy: "user" as const,
        creationSource: "web" as const,
        createdAt: now,
        updatedAt: now,
      },
    });
    const run = {
      id: input.runId,
      threadId: input.threadId,
      ordinal: input.ordinal,
      providerInstanceId: modelSelection.instanceId,
      modelSelection,
      providerThreadId,
      userMessageId: MessageId.make(`${input.runId}:user`),
      rootNodeId: null,
      activeAttemptId: null,
      status: input.status ?? "completed",
      requestedAt: now,
      startedAt: now,
      completedAt: now,
      checkpointId: null,
      contextHandoffId: null,
    } as const;
    yield* eventSink.write({
      events: [
        {
          id: EventId.make(`${input.runId}:created`),
          type: "run.created",
          threadId: input.threadId,
          runId: input.runId,
          occurredAt: now,
          payload: run,
        },
        {
          id: EventId.make(`${input.runId}:provider-thread`),
          type: "provider-thread.updated",
          threadId: input.threadId,
          occurredAt: now,
          payload: {
            id: providerThreadId,
            driver: adapter.driver,
            providerInstanceId: modelSelection.instanceId,
            providerSessionId: null,
            appThreadId: input.threadId,
            ownerNodeId: null,
            nativeThreadRef: { driver: adapter.driver, nativeId: "native", strength: "strong" },
            nativeConversationHeadRef: null,
            status: "idle",
            firstRunOrdinal: 1,
            lastRunOrdinal: input.ordinal,
            handoffIds: [],
            forkedFrom: null,
            createdAt: now,
            updatedAt: now,
          },
        },
        message("user", input.user),
        message("assistant", input.assistant),
        ...(input.publishCompletion
          ? [
              {
                id: EventId.make(`${input.runId}:completed`),
                type: "run.updated" as const,
                threadId: input.threadId,
                runId: input.runId,
                occurredAt: now,
                payload: run,
              },
            ]
          : []),
      ],
    });
  });
}

function armRegeneration(input: { readonly command: string; readonly threadId: ThreadId }) {
  return Effect.gen(function* () {
    const threads = yield* ThreadManagement.ThreadManagementService;
    const requestId = CommandId.make(input.command);
    yield* threads.dispatch({
      type: "thread.metadata.update",
      commandId: requestId,
      threadId: input.threadId,
      regenerateTitle: true,
    });
    return requestId;
  });
}

/** Forks a source thread at its middle run, between a rolled-back run and later work. */
function forkSeededSource(prefix: string, sideChat = false, rollbackPriorRun = true) {
  return Effect.gen(function* () {
    const threads = yield* ThreadManagement.ThreadManagementService;
    const sourceThreadId = yield* createThread({
      command: `${prefix}:create`,
      thread: `${prefix}:source`,
    });
    yield* recordRun({
      threadId: sourceThreadId,
      runId: RunId.make(`${prefix}:run:0`),
      ordinal: 1,
      user: "Rolled back attempt",
      assistant: "Discarded.",
      status: rollbackPriorRun ? "rolled_back" : "completed",
    });
    yield* TestClock.adjust(1);
    const forkRunId = RunId.make(`${prefix}:run:1`);
    yield* recordRun({
      threadId: sourceThreadId,
      runId: forkRunId,
      ordinal: 2,
      user: "Move session storage from Redis to Postgres",
      assistant: "Sessions now persist in the Postgres sessions table.",
    });
    yield* recordRun({
      threadId: sourceThreadId,
      runId: RunId.make(`${prefix}:run:2`),
      ordinal: 3,
      user: "Later work the fork never saw",
      assistant: "Done.",
    });
    const forkThreadId = ThreadId.make(`${prefix}:target`);
    yield* threads.dispatch({
      type: "thread.fork",
      commandId: CommandId.make(`${prefix}:fork`),
      sourceThreadId,
      targetThreadId: forkThreadId,
      sourcePoint: { type: "run", runId: forkRunId },
      sideChat,
      createdBy: "user",
      creationSource: "web",
    });
    return { sourceThreadId, forkRunId, forkThreadId };
  });
}

describe("ThreadTitleRegenerationService", () => {
  it.effect("keeps a title set before the first message unless it is a placeholder", () =>
    Effect.gen(function* () {
      const seed = "work on this and pr to dev";
      const harness = makeHarness();
      yield* Effect.gen(function* () {
        const threads = yield* ThreadManagement.ThreadManagementService;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        // An MCP launch names the thread, or leaves a placeholder, and sends no message.
        for (const [key, title, titleRenamed, compactFirst, expectedTitle, generates] of [
          [
            "preset",
            "[API] #4821 - retry webhook deliveries after a timeout",
            false,
            false,
            undefined,
            false,
          ],
          ["placeholder", placeholderThreadTitle("Parent", 0), false, false, seed, true],
          ["named like a placeholder", "Release thread 2", true, false, undefined, false],
          ["named, then compacted", "Release notes", true, true, undefined, false],
          ["draft titled by its /compact", "/compact", false, true, seed, true],
          ["launch named /compact", "/compact", true, true, undefined, false],
        ] as const) {
          const threadId = ThreadId.make(`thread:title:${key}`);
          yield* threads.dispatch({
            type: "thread.create",
            commandId: CommandId.make(`command:title:${key}:create`),
            threadId,
            projectId,
            title,
            ...(titleRenamed ? { titleRenamed } : {}),
            modelSelection,
            runtimeMode: "full-access",
            interactionMode: "default",
            branch: null,
            worktreePath: null,
            createdBy: "agent",
            creationSource: "mcp",
          });
          if (compactFirst) {
            yield* threads.dispatch({
              type: "message.dispatch",
              commandId: CommandId.make(`command:title:${key}:compact`),
              threadId,
              messageId: MessageId.make(`command:title:${key}:compact:message`),
              text: "/compact",
              titleSeed: "/compact",
              attachments: [],
              modelSelection,
              dispatchMode: { type: "defer_start" },
              createdBy: "user",
              creationSource: "web",
            });
          }
          const requestId = CommandId.make(`command:title:${key}:message`);
          yield* threads.dispatch({
            type: "message.dispatch",
            commandId: requestId,
            threadId,
            messageId: MessageId.make(`command:title:${key}:message:message`),
            text: seed,
            titleSeed: seed,
            attachments: [],
            modelSelection,
            dispatchMode: { type: "defer_start" },
            createdBy: "user",
            creationSource: "web",
          });

          const settled = yield* threads.getThreadProjection(threadId);
          assert.equal(settled.thread.title, expectedTitle ?? title, key);
          assert.equal(
            (yield* outbox.listByCommandId(requestId)).some(
              (effect) => effect.request.type === "thread-title.generate",
            ),
            generates,
            key,
          );
        }
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("uses a short PE outreach follow-up to detect drift from a growth site update", () =>
    Effect.gen(function* () {
      const harness = makeHarness({ titleDriftFixtureKey: "fixture-key" });
      const prompts = [
        "Can you update all the growth initiatives? Maybe we can update the growth initiative site.",
        "Can you also check for me like how many open P contacts to reach out to?",
        "PE",
        "Okay, can let's just focus on tier one or tier two. Can you list all of them here for me?",
        "Just give me all 75 here, in line.",
      ];
      const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
        const request = JSON.parse(String(init?.body));
        assert.deepEqual(request.state.recentUserRequests, prompts);
        return Response.json({
          answers: { sustained_topic_change: { choice: "yes", probabilities: { yes: 0.95 } } },
        });
      });
      yield* Effect.gen(function* () {
        const eventSink = yield* EventSink.EventSinkV2;
        const threadId = yield* createThread({
          command: "pe:create",
          thread: "pe:thread",
          title: "Update Growth Initiatives Site",
        });
        const afterSequence = yield* eventSink.latestSequence();
        for (const [index, user] of prompts.entries()) {
          yield* recordRun({
            threadId,
            runId: RunId.make(`pe:run:${index + 1}`),
            ordinal: index + 1,
            user,
            assistant: "Here is the reply.",
            publishCompletion: index === prompts.length - 1,
          });
        }
        const requestId = CommandId.make("command:auto-title:pe:run:5");
        const event = yield* eventSink.stream({ threadId, afterSequence }).pipe(
          Stream.filter(
            ({ event }) =>
              event.type === "thread.metadata-updated" &&
              event.payload.titleRegeneration?.requestId === requestId,
          ),
          Stream.runHead,
        );
        assert.isTrue(Option.isSome(event));
        assert.equal(fetch.mock.calls.length, 1);
      }).pipe(
        Effect.provide(harness.layer),
        Effect.ensuring(Effect.sync(() => fetch.mockRestore())),
      );
    }),
  );

  it.effect("queues a confirmed title change and titles only the captured requests", () =>
    Effect.gen(function* () {
      const harness = makeHarness({ titleDriftFixtureKey: "fixture-key" });
      const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
        Response.json({
          answers: { sustained_topic_change: { choice: "yes", probabilities: { yes: 0.95 } } },
        }),
      );
      yield* Effect.gen(function* () {
        const threads = yield* ThreadManagement.ThreadManagementService;
        const eventSink = yield* EventSink.EventSinkV2;
        const service = yield* ThreadTitleRegeneration.ThreadTitleRegenerationService;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const threadId = yield* createThread({ command: "auto:create", thread: "auto:thread" });
        const prompts = [
          "What is included in the annual developer account membership?",
          "Find outdoor apparel deals for the upcoming seasonal sale.",
          "Include some men's options and help me use the card credit.",
        ];
        const afterSequence = yield* eventSink.latestSequence();
        for (const [index, user] of prompts.entries()) {
          yield* recordRun({
            threadId,
            runId: RunId.make(`auto:run:${index + 1}`),
            ordinal: index + 1,
            user,
            assistant: "Here is the reply.",
            publishCompletion: index === 2,
          });
        }

        const requestId = CommandId.make("command:auto-title:auto:run:3");
        yield* eventSink.stream({ threadId, afterSequence }).pipe(
          Stream.filter(
            ({ event }) =>
              event.type === "thread.metadata-updated" &&
              event.payload.titleRegeneration?.requestId === requestId,
          ),
          Stream.runHead,
        );
        const [effect] = yield* outbox.listByCommandId(requestId);
        assert.isTrue(effect?.request.type === "thread-title.generate");
        if (effect?.request.type !== "thread-title.generate") return;

        yield* recordRun({
          threadId,
          runId: RunId.make("auto:run:4"),
          ordinal: 4,
          user: "Can you explain how the conversation title changes automatically?",
          assistant: "Here is the explanation.",
        });
        yield* service.execute({ threadId, requestId, kind: effect.request.kind });
        const projection = yield* threads.getThreadProjection(threadId);
        assert.equal(projection.thread.title, "Generated title");
        assert.equal(projection.thread.titleDrift, false);
        assert.equal(projection.thread.lastTitleRegeneration?.status, "renamed");
        const titleInput = harness.generateThreadTitle.mock.calls[0]?.[0];
        assert.include(titleInput?.message, prompts[2]);
        assert.notInclude(titleInput?.message, "changes automatically");
        assert.equal(fetch.mock.calls.length, 1);
      }).pipe(
        Effect.provide(harness.layer),
        Effect.ensuring(Effect.sync(() => fetch.mockRestore())),
      );
    }),
  );

  it.effect("writes a drifted thread's suggestion ahead, once per conversation state", () =>
    Effect.gen(function* () {
      // Each title call marks the queue, so the test can wait for one written in the background.
      const titleCalls = yield* Queue.unbounded<void>();
      // The automatic retitle keeps the title, so the drift hint stays up.
      const harness = makeHarness({
        titleDriftFixtureKey: "fixture-key",
        generateTitle: (input) =>
          Queue.offer(titleCalls, undefined).pipe(
            Effect.as({
              // Only the whole conversation, which a suggestion reads, includes the replies.
              title: input.message.includes("Here is the reply.")
                ? "Seasonal Apparel Deals"
                : "Seed title",
            }),
          ),
      });
      const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
        Response.json({
          answers: { sustained_topic_change: { choice: "yes", probabilities: { yes: 0.95 } } },
        }),
      );
      yield* Effect.gen(function* () {
        const threads = yield* ThreadManagement.ThreadManagementService;
        const eventSink = yield* EventSink.EventSinkV2;
        const service = yield* ThreadTitleRegeneration.ThreadTitleRegenerationService;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const threadId = yield* createThread({ command: "ahead:create", thread: "ahead:thread" });
        const prompts = [
          "What is included in the annual developer account membership?",
          "Find outdoor apparel deals for the upcoming seasonal sale.",
          "Include some men's options and help me use the card credit.",
        ];
        const afterSequence = yield* eventSink.latestSequence();
        for (const [index, user] of prompts.entries()) {
          yield* recordRun({
            threadId,
            runId: RunId.make(`ahead:run:${index + 1}`),
            ordinal: index + 1,
            user,
            assistant: "Here is the reply.",
            publishCompletion: index === 2,
          });
        }
        const requestId = CommandId.make("command:auto-title:ahead:run:3");
        yield* eventSink.stream({ threadId, afterSequence }).pipe(
          Stream.filter(
            ({ event }) =>
              event.type === "thread.metadata-updated" &&
              event.payload.titleRegeneration?.requestId === requestId,
          ),
          Stream.runHead,
        );
        const [effect] = yield* outbox.listByCommandId(requestId);
        if (effect?.request.type !== "thread-title.generate") return assert.fail("no title effect");

        // The automatic attempt titles only the confirmed requests and keeps the title.
        yield* service.execute({ threadId, requestId, kind: effect.request.kind });
        yield* Queue.take(titleCalls);
        const kept = (yield* threads.getThreadProjection(threadId)).thread;
        assert.equal(kept.title, "Seed title");
        assert.equal(kept.titleDrift, true);

        // The preview is written once, from the whole conversation, before any hover.
        yield* Queue.take(titleCalls);
        assert.deepEqual(yield* service.suggest(threadId), { title: "Seasonal Apparel Deals" });
        assert.deepEqual(yield* service.suggest(threadId), { title: "Seasonal Apparel Deals" });
        assert.equal(harness.generateThreadTitle.mock.calls.length, 2);
        assert.deepEqual((yield* threads.getThreadProjection(threadId)).thread, kept);

        // A later drifting run is a new state: one more call, still answered before the hover.
        yield* recordRun({
          threadId,
          runId: RunId.make("ahead:run:4"),
          ordinal: 4,
          user: "Add women's jackets from the same sale and compare prices.",
          assistant: "Here is the reply.",
          publishCompletion: true,
        });
        yield* Queue.take(titleCalls);
        assert.deepEqual(yield* service.suggest(threadId), { title: "Seasonal Apparel Deals" });
        assert.equal(harness.generateThreadTitle.mock.calls.length, 3);
        assert.equal(fetch.mock.calls.length, 2);
      }).pipe(
        Effect.provide(harness.layer),
        Effect.ensuring(Effect.sync(() => fetch.mockRestore())),
      );
    }),
  );

  it.effect("keeps a suggestion's answer but asks again after a failure", () =>
    Effect.gen(function* () {
      let failNext = true;
      const harness = makeHarness({
        generateTitle: () =>
          Effect.suspend(() => {
            if (!failNext) return Effect.succeed({ title: "Generated title" });
            failNext = false;
            return Effect.fail(
              new TextGenerationError({ operation: "generateThreadTitle", detail: "timed out" }),
            );
          }),
      });
      yield* Effect.gen(function* () {
        const service = yield* ThreadTitleRegeneration.ThreadTitleRegenerationService;
        const threadId = yield* createThread({ command: "memo:create", thread: "memo:thread" });
        yield* dispatchUserMessage({ command: "memo:message", threadId, text: "Fix the build" });

        const failed = yield* Effect.flip(service.suggest(threadId));
        assert.equal(failed._tag, "ThreadTitleSuggestionError");
        assert.deepEqual(yield* service.suggest(threadId), { title: "Generated title" });
        assert.deepEqual(yield* service.suggest(threadId), { title: "Generated title" });
        assert.equal(harness.generateThreadTitle.mock.calls.length, 2);

        yield* dispatchUserMessage({ command: "memo:again", threadId, text: "Also fix lint" });
        assert.deepEqual(yield* service.suggest(threadId), { title: "Generated title" });
        assert.equal(harness.generateThreadTitle.mock.calls.length, 3);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("suggests a title without saving it, and a swapped one stays automatic", () =>
    Effect.gen(function* () {
      const harness = makeHarness();
      yield* Effect.gen(function* () {
        const threads = yield* ThreadManagement.ThreadManagementService;
        const service = yield* ThreadTitleRegeneration.ThreadTitleRegenerationService;
        const threadId = yield* createThread({
          command: "suggest:create",
          thread: "suggest:thread",
        });
        yield* dispatchUserMessage({ command: "suggest:message", threadId, text: "Fix the build" });
        const before = (yield* threads.getThreadProjection(threadId)).thread;

        assert.deepEqual(yield* service.suggest(threadId), { title: "Generated title" });
        assert.deepEqual((yield* threads.getThreadProjection(threadId)).thread, before);

        yield* threads.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make("suggest:apply"),
          threadId,
          title: "Generated title",
          titleGenerated: true,
        });
        const applied = (yield* threads.getThreadProjection(threadId)).thread;
        assert.equal(applied.title, "Generated title");
        assert.equal(applied.titleRenamed, false);
        assert.deepEqual(yield* service.suggest(threadId), { title: null });
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("arms and clears the regeneration marker through metadata commands", () =>
    Effect.gen(function* () {
      const harness = makeHarness();
      yield* Effect.gen(function* () {
        const threads = yield* ThreadManagement.ThreadManagementService;
        const outbox = yield* EffectOutbox.EffectOutboxV2;
        const threadId = yield* createThread({
          command: "command:title:arm:create",
          thread: "thread:title:arm",
        });

        const firstRequest = yield* armRegeneration({ command: "command:title:arm:1", threadId });
        const armed = yield* threads.getThreadProjection(threadId);
        assert.equal(armed.thread.titleRegeneration?.requestId, firstRequest);
        assert.deepEqual(
          (yield* outbox.listByCommandId(firstRequest)).map((effect) => effect.request),
          [{ type: "thread-title.generate", kind: { type: "regenerate" } }],
        );

        yield* threads.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make("command:title:arm:abandon"),
          threadId,
          regenerateTitle: false,
        });
        const abandoned = yield* threads.getThreadProjection(threadId);
        assert.isNotOk(abandoned.thread.titleRegeneration);

        yield* armRegeneration({ command: "command:title:arm:2", threadId });
        yield* threads.dispatch({
          type: "thread.metadata.update",
          commandId: CommandId.make("command:title:arm:rename"),
          threadId,
          title: "Manual title",
        });
        const renamed = yield* threads.getThreadProjection(threadId);
        assert.equal(renamed.thread.title, "Manual title");
        assert.isNotOk(renamed.thread.titleRegeneration);
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("lands the regenerated title from the conversation digest", () =>
    Effect.gen(function* () {
      const harness = makeHarness({
        generateTitle: () => Effect.succeed({ title: "Fresh title" }),
      });
      const fs = yield* FileSystem.FileSystem;
      const existingWorktree = yield* fs.makeTempDirectoryScoped({ prefix: "title-worktree-" });
      yield* Effect.gen(function* () {
        const threads = yield* ThreadManagement.ThreadManagementService;
        const titleRegeneration = yield* ThreadTitleRegeneration.ThreadTitleRegenerationService;
        const cases = [
          { name: "removed", worktreePath: "/repo-worktrees/removed-by-cleanup", cwd: "/repo" },
          { name: "existing", worktreePath: existingWorktree, cwd: existingWorktree },
        ];
        for (const [index, testCase] of cases.entries()) {
          const threadId = yield* createThread({
            command: `command:title:landing:${testCase.name}:create`,
            thread: `thread:title:landing:${testCase.name}`,
            worktreePath: testCase.worktreePath,
          });
          yield* dispatchUserMessage({
            command: `command:title:landing:${testCase.name}:message`,
            threadId,
            text: "Investigate the flaky login test",
          });
          const requestId = yield* armRegeneration({
            command: `command:title:landing:${testCase.name}:1`,
            threadId,
          });

          yield* titleRegeneration.execute({ threadId, requestId, kind: { type: "regenerate" } });

          const call = harness.generateThreadTitle.mock.calls[index]?.[0];
          assert.equal(call?.previousTitle, "Seed title");
          assert.equal(call?.cwd, testCase.cwd);
          assert.include(call?.message, "USER:\nInvestigate the flaky login test");
          const projection = yield* threads.getThreadProjection(threadId);
          assert.equal(projection.thread.title, "Fresh title");
          assert.isNotOk(projection.thread.titleRegeneration);
          assert.deepInclude(projection.thread.lastTitleRegeneration, {
            requestId,
            status: "renamed",
          });
        }
      }).pipe(Effect.provide(harness.layer));
    }).pipe(Effect.provide(NodeServices.layer)),
  );

  it.effect.each([{ name: "its first message", followUp: true }])(
    "titles a fork with $name from the source history up to the fork point",
    ({ followUp }) =>
      Effect.gen(function* () {
        const harness = makeHarness();
        yield* Effect.gen(function* () {
          const threads = yield* ThreadManagement.ThreadManagementService;
          const titleRegeneration = yield* ThreadTitleRegeneration.ThreadTitleRegenerationService;
          const { forkThreadId } = yield* forkSeededSource("thread:title:fork");
          const requestId = CommandId.make("command:title:fork:request");
          const messageId = MessageId.make("command:title:fork:request:message");
          if (followUp) {
            yield* threads.dispatch({
              type: "message.dispatch",
              commandId: requestId,
              threadId: forkThreadId,
              messageId,
              text: "Try SQLite instead",
              titleSeed: "Try SQLite instead",
              attachments: [],
              modelSelection,
              dispatchMode: { type: "defer_start" },
              createdBy: "user",
              creationSource: "web",
            });
          } else {
            yield* armRegeneration({ command: requestId, threadId: forkThreadId });
          }

          yield* titleRegeneration.execute({
            threadId: forkThreadId,
            requestId,
            kind: followUp ? { type: "initial", messageId } : { type: "regenerate" },
          });

          const call = harness.generateThreadTitle.mock.calls[0]?.[0];
          assert.equal(call?.message, followUp ? "Try SQLite instead" : "");
          assert.equal(call?.forkSource?.title, "Seed title");
          assert.include(call?.forkSource?.history, "Move session storage from Redis to Postgres");
          assert.include(call?.forkSource?.history, "Sessions now persist in the Postgres");
          assert.notInclude(call?.forkSource?.history, "Later work the fork never saw");
          assert.notInclude(call?.forkSource?.history, "Rolled back attempt");
          const fork = yield* threads.getThreadRecords(forkThreadId, []);
          assert.equal(fork.thread.title, "Generated title");
        }).pipe(Effect.provide(harness.layer));
      }),
  );

  it.effect("clears the marker and keeps the title when generation fails", () =>
    Effect.gen(function* () {
      const harness = makeHarness({
        generateTitle: () =>
          Effect.fail(
            new TextGenerationError({
              operation: "generateThreadTitle",
              detail:
                "Codex CLI command failed: OpenAI Codex\nuser\nConversation text\nmodel unavailable\n",
            }),
          ),
      });
      yield* Effect.gen(function* () {
        const threads = yield* ThreadManagement.ThreadManagementService;
        const titleRegeneration = yield* ThreadTitleRegeneration.ThreadTitleRegenerationService;
        const threadId = yield* createThread({
          command: "command:title:failure:create",
          thread: "thread:title:failure",
        });
        yield* dispatchUserMessage({
          command: "command:title:failure:message",
          threadId,
          text: "Some conversation",
        });
        const requestId = yield* armRegeneration({ command: "command:title:failure:1", threadId });

        yield* titleRegeneration.execute({ threadId, requestId, kind: { type: "regenerate" } });

        assert.equal(harness.generateThreadTitle.mock.calls.length, 1);
        const projection = yield* threads.getThreadProjection(threadId);
        assert.equal(projection.thread.title, "Seed title");
        assert.isNotOk(projection.thread.titleRegeneration);
        assert.deepInclude(projection.thread.lastTitleRegeneration, {
          requestId,
          status: "failed",
          message: "model unavailable",
        });
      }).pipe(Effect.provide(harness.layer));
    }),
  );

  it.effect("retries an initial title after a transient failure", () =>
    Effect.gen(function* () {
      const harness = makeHarness({
        generateTitle: () =>
          Effect.fail(
            new TextGenerationError({
              operation: "generateThreadTitle",
              detail: "Codex CLI request timed out.",
            }),
          ),
      });
      yield* Effect.gen(function* () {
        const service = yield* ThreadTitleRegeneration.ThreadTitleRegenerationService;
        const threadId = yield* createThread({
          command: "command:title:timeout:create",
          thread: "thread:title:timeout",
        });
        yield* dispatchUserMessage({
          command: "command:title:timeout:message",
          threadId,
          text: "Fix the flaky login test",
        });
        const requestId = yield* armRegeneration({ command: "command:title:timeout", threadId });
        const messageId = MessageId.make("command:title:timeout:message:message");

        const fiber = yield* Effect.forkChild(
          service.execute({ threadId, requestId, kind: { type: "initial", messageId } }),
        );
        yield* TestClock.adjust("1 minute");
        yield* Fiber.join(fiber);

        assert.equal(harness.generateThreadTitle.mock.calls.length, 3);
      }).pipe(Effect.provide(harness.layer));
    }),
  );
});
