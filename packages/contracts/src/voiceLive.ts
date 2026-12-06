import * as Schema from "effect/Schema";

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
/** And after this long with no speech either way and nothing pending for the agent. */
export const VOICE_LIVE_IDLE_STOP_SECONDS = 2 * 60;

/** The provider-instance environment variable whose value is the OpenAI API key. */
export const VOICE_LIVE_API_KEY_VARIABLE = "OPENAI_API_KEY";

const MAX_OFFER_SDP_LENGTH = 64 * 1024;
const MAX_CONTEXT_LENGTH = 4000;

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

export const VoiceLiveFailure = Schema.Literals([
  "no-api-key",
  "unauthorized",
  "quota",
  "rejected",
  "failed",
  "timed-out",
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
    }
  }
}
