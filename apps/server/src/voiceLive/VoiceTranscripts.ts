import {
  type OrchestrationV2DomainEvent,
  type OrchestrationV2Run,
  TurnItemId,
  VoiceLiveError,
  type VoiceLiveSavedTranscript,
  type VoiceLiveSaveTranscriptInput,
} from "@t3tools/contracts";
import * as IdAllocator from "@t3tools/provider-core/server/IdAllocator";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectionStore from "../orchestration-v2/ProjectionStore.ts";
import { voiceTranscriptText } from "./VoiceLive.logic.ts";

const isVoiceLiveError = Schema.is(VoiceLiveError);

/** One note per live session, so saving the same session again replaces it. */
function voiceTranscriptTurnItemId(sessionId: string): TurnItemId {
  return TurnItemId.make(`turn-item:voice-transcript:${encodeURIComponent(sessionId)}`);
}

/**
 * The note's place: after the newest run's items, where the conversation is. A thread with no runs
 * yet has nothing to sort after, so the note stands alone.
 */
function latestRun(
  runs: ReadonlyArray<Pick<OrchestrationV2Run, "id" | "ordinal" | "rootNodeId">>,
): Pick<OrchestrationV2Run, "id" | "ordinal" | "rootNodeId"> | undefined {
  return runs.reduce<(typeof runs)[number] | undefined>(
    (latest, run) => (latest === undefined || run.ordinal > latest.ordinal ? run : latest),
    undefined,
  );
}

/** The display-only `system_notice` that carries a session's transcript. */
function voiceTranscriptEvent(input: {
  readonly eventId: OrchestrationV2DomainEvent["id"];
  readonly save: VoiceLiveSaveTranscriptInput;
  readonly run: Pick<OrchestrationV2Run, "id" | "ordinal" | "rootNodeId"> | undefined;
  readonly now: DateTime.Utc;
}): OrchestrationV2DomainEvent {
  const { save, run, now } = input;
  return {
    id: input.eventId,
    type: "turn-item.updated",
    threadId: save.threadId,
    ...(run === undefined ? {} : { runId: run.id }),
    occurredAt: now,
    payload: {
      id: voiceTranscriptTurnItemId(save.sessionId),
      threadId: save.threadId,
      runId: run?.id ?? null,
      // Not the run's root node: a node's items belong to its work, and this note is no one's.
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      // EventSink allocates the real position, after the run's existing items.
      ordinal: 0,
      status: "completed",
      title: "Voice transcript",
      startedAt: now,
      completedAt: now,
      updatedAt: now,
      type: "system_notice",
      level: "info",
      message: voiceTranscriptText(save.transcript),
      voiceTranscript: save.transcript,
    },
  };
}

export class VoiceTranscripts extends Context.Service<
  VoiceTranscripts,
  {
    /**
     * Writes a live voice session's transcript into its thread as a display-only note. It is a
     * projection write only: no command, no run, nothing a provider reads.
     */
    readonly save: (
      input: VoiceLiveSaveTranscriptInput,
    ) => Effect.Effect<VoiceLiveSavedTranscript, VoiceLiveError>;
  }
>()("t3/voiceLive/VoiceTranscripts") {}

const make = Effect.gen(function* () {
  const projections = yield* ProjectionStore.ProjectionStoreV2;
  const eventSink = yield* EventSink.EventSinkV2;
  const ids = yield* IdAllocator.IdAllocatorV2;

  const save = Effect.fn("VoiceTranscripts.save")(
    function* (input: VoiceLiveSaveTranscriptInput) {
      const shell = yield* projections.getThreadShell(input.threadId);
      if (shell === null || shell.deletedAt !== null) {
        return yield* new VoiceLiveError({ reason: "no-thread" });
      }
      const { runs } = yield* projections.getThreadRecords(input.threadId, ["runs"]);
      const event = voiceTranscriptEvent({
        eventId: yield* ids.allocate.event({ threadId: input.threadId }),
        save: input,
        run: latestRun(runs),
        now: yield* DateTime.now,
      });
      yield* eventSink.write({ events: [event] });
      return { turnItemId: voiceTranscriptTurnItemId(input.sessionId) };
    },
    Effect.mapError((cause) =>
      isVoiceLiveError(cause) ? cause : new VoiceLiveError({ reason: "failed", cause }),
    ),
  );

  return VoiceTranscripts.of({ save });
});

export const layer = Layer.effect(VoiceTranscripts, make);
