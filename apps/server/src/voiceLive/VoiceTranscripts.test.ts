import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  EventId,
  MessageId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2AppThread,
  type VoiceLiveSaveTranscriptInput,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as EventStore from "../orchestration-v2/EventStore.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as VoiceTranscripts from "./VoiceTranscripts.ts";

const layer = VoiceTranscripts.layer.pipe(
  Layer.provideMerge(EventSink.layer),
  Layer.provideMerge(
    Layer.mergeAll(
      EventStore.layer,
      ProjectionStore.layer.pipe(Layer.provide(NodeCrypto.layerDigest)),
      IdAllocator.layer,
    ),
  ),
  Layer.provide(Sqlite.layerMemory),
);

const threadId = ThreadId.make("voice-thread");
const runId = RunId.make("voice-thread-run-1");
const userMessageId = MessageId.make("voice-thread-message-1");
const providerInstanceId = ProviderInstanceId.make("codex");

const save = (sessionId: string): VoiceLiveSaveTranscriptInput => ({
  threadId,
  sessionId,
  transcript: {
    startedAt: "2026-12-06T15:00:00.000Z",
    durationMs: 42_000,
    lines: [
      { speaker: "user", text: "Is the build green?", atMs: 1_200 },
      { speaker: "voice", text: "Checking.", atMs: 3_000 },
    ],
  },
});

/** A thread with one finished run: a user message and the agent's reply. */
const seedThread = Effect.gen(function* () {
  const sink = yield* EventSink.EventSinkV2;
  const now = yield* DateTime.now;
  const thread: OrchestrationV2AppThread = {
    id: threadId,
    projectId: ProjectId.make("project"),
    title: "Voice",
    createdBy: "user",
    creationSource: "web",
    providerInstanceId,
    modelSelection: { instanceId: providerInstanceId, model: "gpt-5" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
    forkedFrom: null,
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    settledAt: null,
    snoozedUntil: null,
    snoozedAt: null,
    lastVisitedAt: null,
  };
  const itemBase = {
    threadId,
    runId,
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal: 0,
    status: "completed" as const,
    title: null,
    startedAt: now,
    completedAt: now,
    updatedAt: now,
  };
  yield* sink.write({
    events: [
      {
        id: EventId.make("thread-created"),
        type: "thread.created",
        threadId,
        occurredAt: now,
        payload: thread,
      },
      {
        id: EventId.make("run-created"),
        type: "run.created",
        threadId,
        runId,
        occurredAt: now,
        payload: {
          id: runId,
          threadId,
          ordinal: 1,
          providerInstanceId,
          modelSelection: thread.modelSelection,
          providerThreadId: null,
          userMessageId,
          rootNodeId: null,
          activeAttemptId: null,
          status: "completed",
          requestedAt: now,
          startedAt: now,
          completedAt: now,
          checkpointId: null,
          contextHandoffId: null,
        },
      },
      {
        id: EventId.make("message"),
        type: "message.updated",
        threadId,
        runId,
        occurredAt: now,
        payload: {
          id: userMessageId,
          threadId,
          runId,
          nodeId: null,
          role: "user",
          text: "Voice: is the build green",
          attachments: [],
          streaming: false,
          createdBy: "user",
          creationSource: "web",
          createdAt: now,
          updatedAt: now,
        },
      },
      {
        id: EventId.make("user-item"),
        type: "turn-item.updated",
        threadId,
        runId,
        occurredAt: now,
        payload: {
          ...itemBase,
          id: TurnItemId.make("user-item"),
          type: "user_message",
          inputIntent: "turn_start",
          messageId: userMessageId,
          text: "Voice: is the build green",
          attachments: [],
          createdBy: "user",
          creationSource: "web",
        },
      },
      {
        id: EventId.make("reply-item"),
        type: "turn-item.updated",
        threadId,
        runId,
        occurredAt: now,
        payload: {
          ...itemBase,
          id: TurnItemId.make("reply-item"),
          type: "assistant_message",
          messageId: MessageId.make("reply"),
          text: "Green.",
          streaming: false,
        },
      },
    ],
  });
});

it.layer(layer)("VoiceTranscripts.save", (it) => {
  it.effect("appends a display-only note after the latest run, without a run or a message", () =>
    Effect.gen(function* () {
      yield* seedThread;
      const transcripts = yield* VoiceTranscripts.VoiceTranscripts;
      const projections = yield* ProjectionStore.ProjectionStoreV2;

      const saved = yield* transcripts.save(save("live_abc"));
      // Saving the same session again replaces its note.
      yield* transcripts.save(save("live_abc"));

      const records = yield* projections.getThreadRecords(threadId, [
        "runs",
        "messages",
        "turnItems",
      ]);
      assert.equal(records.runs.length, 1, "no run was started");
      assert.deepEqual(
        records.messages.map((message) => message.id),
        [userMessageId],
        "nothing was sent to the agent",
      );
      const notes = records.turnItems.filter((item) => item.id === saved.turnItemId);
      assert.equal(notes.length, 1);
      const note = notes[0]!;
      assert.equal(note.type, "system_notice");
      if (note.type !== "system_notice") return;
      assert.equal(note.runId, runId);
      assert.equal(note.title, "Voice transcript");
      assert.deepEqual(
        note.voiceTranscript?.lines.map((line) => line.text),
        ["Is the build green?", "Checking."],
      );
      assert.include(note.message, "0:01 Yan: Is the build green?");
      assert.include(note.message, "0:03 Voice: Checking.");
      const lastOther = Math.max(
        ...records.turnItems.filter((item) => item.id !== note.id).map((item) => item.ordinal),
      );
      assert.isAbove(note.ordinal, lastOther, "the note follows the run's items");
    }),
  );

  it.effect("fails for a thread that does not exist", () =>
    Effect.gen(function* () {
      const transcripts = yield* VoiceTranscripts.VoiceTranscripts;
      const error = yield* Effect.flip(
        transcripts.save({ ...save("live_missing"), threadId: ThreadId.make("missing") }),
      );
      assert.equal(error.reason, "no-thread");
    }),
  );
});
