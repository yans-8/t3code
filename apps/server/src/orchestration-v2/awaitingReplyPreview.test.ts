import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { describe, expect, it } from "@effect/vitest";
import {
  EventId,
  MessageId,
  NodeId,
  ProjectId,
  ProviderInstanceId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2AppThread,
  type OrchestrationV2DomainEvent,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { extractAwaitingReplyPreview } from "./awaitingReplyPreview.ts";
import * as ProjectionStore from "./ProjectionStore.ts";

describe("extractAwaitingReplyPreview", () => {
  it("returns null for empty or non-prose replies", () => {
    expect(extractAwaitingReplyPreview(null)).toBeNull();
    expect(extractAwaitingReplyPreview("   \n\n  ")).toBeNull();
    expect(extractAwaitingReplyPreview("```\n12345\n```")).toBeNull();
  });

  it("extracts yes/no question and tailored answer labels", () => {
    expect(
      extractAwaitingReplyPreview("I staged the build locally.\n\nShould I deploy to staging now?"),
    ).toEqual({
      question: "Should I deploy to staging now?",
      answers: ["Yes, deploy to staging now", "No"],
    });
  });

  it("extracts short A-or-B choices and numbered option menus", () => {
    expect(extractAwaitingReplyPreview("Do you prefer Redis or SQLite?")).toEqual({
      question: "Do you prefer Redis or SQLite?",
      answers: ["Redis", "Sqlite"],
    });

    expect(
      extractAwaitingReplyPreview(
        "1. Keep SQLite WAL\n2. Switch to DuckDB\n\nWhich option do you prefer?",
      ),
    ).toEqual({
      question: "Which option do you prefer?",
      answers: ["Keep SQLite WAL", "Switch to DuckDB"],
    });
  });

  it("offers Go for an explicit plan proposal and no answers for a finished report or email card", () => {
    expect(
      extractAwaitingReplyPreview(
        "Here's the plan: update config and run tests. Ready to proceed.",
      ),
    ).toEqual({
      question: "Here's the plan: update config and run tests. Ready to proceed.",
      answers: ["Go"],
    });

    expect(extractAwaitingReplyPreview("Done — all 42 tests passed.")).toEqual({
      question: "Done — all 42 tests passed.",
      answers: [],
    });

    expect(
      extractAwaitingReplyPreview("```email\nTo: a@b.com\n```\nShould I send this email?"),
    ).toEqual({
      question: "Should I send this email?",
      answers: [],
    });
  });

  it("caps long questions cleanly at 280 characters", () => {
    const longQuestion = `${"word ".repeat(80)}ready?`;
    const preview = extractAwaitingReplyPreview(longQuestion);
    expect(preview).not.toBeNull();
    expect(preview!.question!.length).toBeLessThanOrEqual(280);
    expect(preview!.question!.endsWith("…")).toBe(true);
  });
});

const database = SqlitePersistence.layerMemory;
const layerTest = ProjectionStore.layer.pipe(
  Layer.provide(NodeCrypto.layerDigest),
  Layer.provideMerge(database),
);

const providerInstanceId = ProviderInstanceId.make("codex");
const modelSelection = { instanceId: providerInstanceId, model: "gpt-5.4" };

describe("ProjectionStore awaitingReplyPreview", () => {
  it.effect(
    "populates awaitingReplyPreview only while awaiting a user reply and clears it when replied or settled",
    () =>
      Effect.gen(function* () {
        const projections = yield* ProjectionStore.ProjectionStoreV2;
        const sink = {
          write: (input: { readonly events: ReadonlyArray<OrchestrationV2DomainEvent> }) =>
            Effect.forEach(input.events, (event) => projections.apply(event), { discard: true }),
        };
        const t0 = DateTime.makeUnsafe("2026-10-01T10:00:00.000Z");
        const t1 = DateTime.makeUnsafe("2026-10-01T10:01:00.000Z");
        const t2 = DateTime.makeUnsafe("2026-10-01T10:02:00.000Z");
        const t3 = DateTime.makeUnsafe("2026-10-01T10:03:00.000Z");
        const threadId = ThreadId.make("thread:awaiting-preview");
        const runId = RunId.make("run:awaiting-preview:1");
        const rootNodeId = NodeId.make("node:awaiting-preview:root");
        const thread: OrchestrationV2AppThread = {
          id: threadId,
          projectId: ProjectId.make("project:awaiting-preview"),
          title: "Deploy confirmation",
          providerInstanceId,
          modelSelection,
          runtimeMode: "full-access",
          interactionMode: "default",
          branch: null,
          worktreePath: null,
          activeProviderThreadId: null,
          lineage: { rootThreadId: threadId, parentThreadId: null, relationshipToParent: null },
          forkedFrom: null,
          createdBy: "user",
          creationSource: "web",
          createdAt: t0,
          updatedAt: t0,
          archivedAt: null,
          settledOverride: null,
          settledAt: null,
          lastVisitedAt: null,
          deletedAt: null,
        };

        const runPayload = (status: "running" | "completed") => ({
          id: runId,
          threadId,
          ordinal: 1,
          providerInstanceId,
          modelSelection,
          providerThreadId: null,
          userMessageId: MessageId.make("msg:user:1"),
          rootNodeId,
          activeAttemptId: null,
          status,
          requestedAt: t0,
          startedAt: t0,
          completedAt: status === "completed" ? t1 : null,
          checkpointId: null,
          contextHandoffId: null,
        });

        const initialEvents: Array<OrchestrationV2DomainEvent> = [
          {
            id: EventId.make("evt:1"),
            type: "thread.created",
            threadId,
            providerInstanceId,
            occurredAt: t0,
            payload: thread,
          },
          {
            id: EventId.make("evt:2"),
            type: "message.updated",
            threadId,
            runId,
            occurredAt: t0,
            payload: {
              id: MessageId.make("msg:user:1"),
              threadId,
              runId,
              nodeId: rootNodeId,
              role: "user",
              text: "Check staging",
              attachments: [],
              streaming: false,
              createdBy: "user",
              creationSource: "web",
              createdAt: t0,
              updatedAt: t0,
            },
          },
          {
            id: EventId.make("evt:3"),
            type: "run.created",
            threadId,
            runId,
            occurredAt: t0,
            payload: runPayload("running"),
          },
          {
            id: EventId.make("evt:4"),
            type: "turn-item.updated",
            threadId,
            runId,
            occurredAt: t1,
            payload: {
              id: TurnItemId.make("item:assistant:final"),
              threadId,
              runId,
              nodeId: rootNodeId,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 1,
              status: "completed",
              title: null,
              startedAt: t1,
              completedAt: t1,
              updatedAt: t1,
              type: "assistant_message",
              messageId: MessageId.make("msg:assistant:final"),
              text: "All checks passed.\n\nShould I deploy to staging?",
              streaming: false,
            },
          },
          {
            id: EventId.make("evt:5"),
            type: "turn-item.updated",
            threadId,
            runId,
            occurredAt: t1,
            payload: {
              id: TurnItemId.make("item:assistant:commentary"),
              threadId,
              runId,
              nodeId: rootNodeId,
              providerThreadId: null,
              providerTurnId: null,
              nativeItemRef: null,
              parentItemId: null,
              ordinal: 2,
              status: "completed",
              title: null,
              startedAt: t1,
              completedAt: t1,
              updatedAt: t1,
              type: "assistant_message",
              phase: "commentary",
              messageId: MessageId.make("msg:assistant:commentary"),
              text: "Internal commentary should be ignored.",
              streaming: false,
            },
          },
        ];

        yield* sink.write({ events: initialEvents });

        // While the run is still running, awaitingReplyPreview MUST be null.
        const runningShell = yield* projections.getThreadShell(threadId);
        expect(runningShell?.awaitingReplyPreview).toBeNull();

        // Once the run completes, awaitingReplyPreview populates from the final assistant reply.
        yield* sink.write({
          events: [
            {
              id: EventId.make("evt:6"),
              type: "run.updated",
              threadId,
              runId,
              occurredAt: t1,
              payload: runPayload("completed"),
            },
          ],
        });

        const expectedPreview = {
          question: "Should I deploy to staging?",
          answers: ["Yes, deploy to staging", "No"],
        };
        const shell = yield* projections.getThreadShell(threadId);
        expect(shell?.awaitingReplyPreview).toEqual(expectedPreview);

        const snapshot = yield* projections.getShellSnapshot();
        expect(
          snapshot.threads.find((entry) => entry.id === threadId)?.awaitingReplyPreview,
        ).toEqual(expectedPreview);

        const fullProjection = yield* projections.getThreadProjection(threadId);
        expect(
          fullProjection === null
            ? null
            : ProjectionStore.threadShellFromProjection(fullProjection).awaitingReplyPreview,
        ).toEqual(expectedPreview);

        // Sending a new user message after completion clears awaitingReplyPreview back to null.
        yield* sink.write({
          events: [
            {
              id: EventId.make("evt:7"),
              type: "message.updated",
              threadId,
              occurredAt: t2,
              payload: {
                id: MessageId.make("msg:user:2"),
                threadId,
                runId: null,
                nodeId: null,
                role: "user",
                text: "Yes, deploy to staging",
                attachments: [],
                streaming: false,
                createdBy: "user",
                creationSource: "web",
                createdAt: t2,
                updatedAt: t2,
              },
            },
          ],
        });

        const repliedShell = yield* projections.getThreadShell(threadId);
        expect(repliedShell?.awaitingReplyPreview).toBeNull();

        // Settling also keeps it null.
        yield* sink.write({
          events: [
            {
              id: EventId.make("evt:8"),
              type: "thread.settled",
              threadId,
              occurredAt: t3,
              payload: { ...thread, settledAt: t3, updatedAt: t3 },
            },
          ],
        });
        const settledShell = yield* projections.getThreadShell(threadId);
        expect(settledShell?.awaitingReplyPreview).toBeNull();
      }).pipe(Effect.provide(layerTest)),
  );
});
