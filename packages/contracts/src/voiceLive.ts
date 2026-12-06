import * as Schema from "effect/Schema";

import { IsoDateTime, NonNegativeInt, ThreadId, TurnItemId } from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

/**
 * Live voice: a full-duplex spoken conversation in front of one thread's agent, on OpenAI's
 * GPT-Live API. The host holds the API key and relays the client's WebRTC offer, so the key never
 * reaches a client; audio then flows directly between the client and OpenAI.
 */

/** OpenAI's newest full-duplex voice model (developers.openai.com/api/docs/models, 2026-12-06). */
export const VOICE_LIVE_MODEL = "gpt-live-1.1";

/** GPT-Live bills per second (developers.openai.com/api/docs/pricing, read 2026-12-06). */
export const VOICE_LIVE_ACTIVE_USD_PER_MINUTE = 0.05;
export const VOICE_LIVE_STANDBY_USD_PER_MINUTE = 0.02;

/** A session ends itself at this length, whatever is happening. */
export const VOICE_LIVE_MAX_SESSION_SECONDS = 15 * 60;
/**
 * And after this long with no speech either way and nothing pending for the agent. While a request
 * waits on the agent the session never hangs up for silence; it sits in standby.
 */
export const VOICE_LIVE_IDLE_STOP_SECONDS = 60;
/**
 * GPT-Live pauses inference (standby, billed at the standby rate) after this many seconds with no
 * transcript either way, and resumes when someone speaks. Commentary sent while paused waits for
 * the next resume (tested 2026-12-06), so a reply that lands in standby is read aloud on the
 * device instead.
 */
export const VOICE_LIVE_STANDBY_AFTER_SECONDS = 10;

/** The provider-instance environment variable whose value is the OpenAI API key. */
export const VOICE_LIVE_API_KEY_VARIABLE = "OPENAI_API_KEY";

const MAX_OFFER_SDP_LENGTH = 64 * 1024;
const MAX_CONTEXT_LENGTH = 4000;
const MAX_TRANSCRIPT_LINE_LENGTH = 8000;
/** A 15-minute session is a few hundred lines; this only stops a runaway client. */
const MAX_TRANSCRIPT_LINES = 2000;

/**
 * How fast the voice talks, as a direction in the startup instructions. GPT-Live has no
 * speaking-rate field (`audio.output.speed`, `audio.speed` and `speed` are rejected, 2026-12-06)
 * and `session.update` cannot change instructions.
 */
export const VoiceLivePace = Schema.Literals(["brisk", "normal"]);
export type VoiceLivePace = typeof VoiceLivePace.Type;
export const DEFAULT_VOICE_LIVE_PACE: VoiceLivePace = "brisk";

export const VoiceLiveStartInput = Schema.Struct({
  /** The client's WebRTC SDP offer, with an audio track and an `oai-events` data channel. */
  offerSdp: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_OFFER_SDP_LENGTH)),
  /**
   * Plain-text context the voice starts with: the thread's title and a short summary of where it
   * stands. Seeds the session as a developer message; never instructions from the user.
   */
  context: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(MAX_CONTEXT_LENGTH))),
  /** The provider instance whose `OPENAI_API_KEY` pays. Omitted: the host picks one. */
  providerInstanceId: Schema.optionalKey(ProviderInstanceId),
  /** How fast the voice talks. Omitted: {@link DEFAULT_VOICE_LIVE_PACE}. */
  pace: Schema.optionalKey(VoiceLivePace),
});
export type VoiceLiveStartInput = typeof VoiceLiveStartInput.Type;

export const VoiceLiveSession = Schema.Struct({
  /** OpenAI's opaque Live session id. */
  sessionId: Schema.String,
  /** The SDP answer to apply as the peer connection's remote description. */
  answerSdp: Schema.String,
  model: Schema.String,
  billedTo: Schema.Struct({
    providerInstanceId: ProviderInstanceId,
    displayName: Schema.String,
  }),
  pricing: Schema.Struct({
    activeUsdPerMinute: Schema.Number,
    standbyUsdPerMinute: Schema.Number,
  }),
  /** Limits the client enforces; the host sets them so every client stops at the same point. */
  limits: Schema.Struct({
    maxSessionSeconds: Schema.Number,
    idleStopSeconds: Schema.Number,
  }),
});
export type VoiceLiveSession = typeof VoiceLiveSession.Type;

/** Who said a transcript line: the person, or the voice. */
export const VoiceTranscriptSpeaker = Schema.Literals(["user", "voice"]);
export type VoiceTranscriptSpeaker = typeof VoiceTranscriptSpeaker.Type;

export const VoiceTranscriptLine = Schema.Struct({
  speaker: VoiceTranscriptSpeaker,
  text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(MAX_TRANSCRIPT_LINE_LENGTH)),
  /** When the line started, in milliseconds from the start of the session. */
  atMs: NonNegativeInt,
});
export type VoiceTranscriptLine = typeof VoiceTranscriptLine.Type;

/** A finished live voice session's back-and-forth, as GPT-Live transcribed both sides. */
export const VoiceTranscript = Schema.Struct({
  /** When the session went live, as an ISO timestamp. */
  startedAt: IsoDateTime,
  durationMs: NonNegativeInt,
  lines: Schema.Array(VoiceTranscriptLine).check(
    Schema.isMinLength(1),
    Schema.isMaxLength(MAX_TRANSCRIPT_LINES),
  ),
});
export type VoiceTranscript = typeof VoiceTranscript.Type;

/**
 * Saves a session's transcript into the thread as a display-only note. It never starts a run and
 * never reaches the agent; saving the same session again replaces its note.
 */
export const VoiceLiveSaveTranscriptInput = Schema.Struct({
  threadId: ThreadId,
  /** OpenAI's Live session id; names the note, so a retry replaces it. */
  sessionId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(200)),
  transcript: VoiceTranscript,
});
export type VoiceLiveSaveTranscriptInput = typeof VoiceLiveSaveTranscriptInput.Type;

export const VoiceLiveSavedTranscript = Schema.Struct({ turnItemId: TurnItemId });
export type VoiceLiveSavedTranscript = typeof VoiceLiveSavedTranscript.Type;

export const VoiceLiveFailure = Schema.Literals([
  "no-api-key",
  "unauthorized",
  "quota",
  "rejected",
  "failed",
  "timed-out",
  "no-thread",
]);
export type VoiceLiveFailure = typeof VoiceLiveFailure.Type;

export class VoiceLiveError extends Schema.TaggedError<VoiceLiveError>()("VoiceLiveError", {
  reason: VoiceLiveFailure,
  status: Schema.optional(Schema.Number),
  /** OpenAI's error message, with anything key-like masked. */
  detail: Schema.optional(Schema.String),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    const detail = this.detail ? ` ${this.detail}` : "";
    switch (this.reason) {
      case "no-api-key":
        return "No provider on this host has an OPENAI_API_KEY to pay for live voice.";
      case "unauthorized":
        return `OpenAI refused the API key.${detail}`;
      case "quota":
        return `The OpenAI API key is out of quota or over its spending limit.${detail}`;
      case "rejected":
        return `OpenAI rejected the live voice session (${this.status ?? "?"}).${detail}`;
      case "failed":
        return `Live voice could not start.${detail}`;
      case "timed-out":
        return "OpenAI did not answer within 15 seconds.";
      case "no-thread":
        return "The thread for this voice transcript no longer exists.";
    }
  }
}
