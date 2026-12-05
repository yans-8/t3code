/**
 * Hands-free voice conversation in one thread: listen, send when the person goes quiet, wait for
 * the agent, read its reply aloud, then listen again until the person stops it.
 *
 * Pure logic only, so the loop's transitions are testable without audio or React.
 */

/** Normalized microphone level (0-1, see voiceInputMetering) above which the person is talking. */
export const VOICE_SPEECH_LEVEL = 0.16;
/** Below this the room is quiet again. Levels between the two keep the turn open. */
export const VOICE_SILENCE_LEVEL = 0.08;
/** Quiet this long after speech ends the person's turn. */
export const VOICE_END_OF_SPEECH_MS = 1_400;
/** Words that stop changing this long end the turn even when room noise keeps the level up. */
export const VOICE_TRANSCRIPT_SETTLED_MS = 2_800;
/** Pause after the reply finishes before the microphone opens, so the audio route settles. */
export const VOICE_RELISTEN_DELAY_MS = 300;
/** The agent went idle with no new reply: listen again after this long. */
export const VOICE_REPLY_GRACE_MS = 2_500;

const MAX_SPOKEN_CHARACTERS = 1_200;

export type VoiceConversationStatus = "off" | "listening" | "sending" | "waiting" | "speaking";

export type VoiceConversationState = {
  readonly status: VoiceConversationStatus;
  /** The latest reply when the turn was sent; only a newer one is read aloud. */
  readonly replyBaseline: string | null;
  /** The agent has been seen working since the turn was sent. */
  readonly sawBusy: boolean;
};

export const VOICE_CONVERSATION_OFF: VoiceConversationState = {
  status: "off",
  replyBaseline: null,
  sawBusy: false,
};

export type VoiceSendOutcome = "sent" | "empty" | "failed";

export type VoiceConversationEvent =
  | { readonly type: "start"; readonly busy: boolean; readonly latestReplyId: string | null }
  | { readonly type: "stop" }
  /** The person went quiet after speaking. */
  | { readonly type: "endOfTurn"; readonly latestReplyId: string | null }
  | {
      readonly type: "sendSettled";
      readonly outcome: VoiceSendOutcome;
      /** The agent's state when the send settled; it may already have answered. */
      readonly busy: boolean;
      readonly latestReplyId: string | null;
    }
  | { readonly type: "agent"; readonly busy: boolean; readonly latestReplyId: string | null }
  | { readonly type: "replyGraceElapsed"; readonly latestReplyId: string | null }
  /** Reading the reply finished, failed, or was stopped from the reading controls. */
  | { readonly type: "speechEnded" }
  /** Dictation ended without the loop asking: cancelled, failed, or taken over. */
  | { readonly type: "dictationEnded" };

export type VoiceConversationEffect =
  | "listen"
  | "send"
  | "speak"
  | "stopSpeaking"
  | "cancelDictation";

export type VoiceConversationStep = {
  readonly state: VoiceConversationState;
  readonly effects: ReadonlyArray<VoiceConversationEffect>;
};

const stay = (state: VoiceConversationState): VoiceConversationStep => ({ state, effects: [] });

const listening = (): VoiceConversationStep => ({
  state: { status: "listening", replyBaseline: null, sawBusy: false },
  effects: ["listen"],
});

const waiting = (replyBaseline: string | null, sawBusy: boolean): VoiceConversationState => ({
  status: "waiting",
  replyBaseline,
  sawBusy,
});

function hasNewReply(state: VoiceConversationState, latestReplyId: string | null): boolean {
  return latestReplyId !== null && latestReplyId !== state.replyBaseline;
}

export function stepVoiceConversation(
  state: VoiceConversationState,
  event: VoiceConversationEvent,
): VoiceConversationStep {
  if (event.type === "stop") {
    const effects: VoiceConversationEffect[] = [];
    if (state.status === "listening") effects.push("cancelDictation");
    if (state.status === "speaking") effects.push("stopSpeaking");
    return { state: VOICE_CONVERSATION_OFF, effects };
  }
  switch (state.status) {
    case "off":
      if (event.type !== "start") return stay(state);
      // Started while the agent works: read its reply when it finishes, then listen.
      return event.busy ? { state: waiting(event.latestReplyId, true), effects: [] } : listening();
    case "listening":
      if (event.type === "endOfTurn") {
        return {
          state: { status: "sending", replyBaseline: event.latestReplyId, sawBusy: false },
          effects: ["send"],
        };
      }
      if (event.type === "dictationEnded") return { state: VOICE_CONVERSATION_OFF, effects: [] };
      return stay(state);
    case "sending":
      if (event.type === "agent" && event.busy && !state.sawBusy) {
        return stay({ ...state, sawBusy: true });
      }
      if (event.type !== "sendSettled") return stay(state);
      if (event.outcome === "sent") {
        return stepVoiceConversation(waiting(state.replyBaseline, state.sawBusy), {
          type: "agent",
          busy: event.busy,
          latestReplyId: event.latestReplyId,
        });
      }
      // Nothing was heard: listen again. A refused send leaves the words in the draft and stops.
      return event.outcome === "empty" ? listening() : stay(VOICE_CONVERSATION_OFF);
    case "waiting":
      if (event.type === "agent") {
        if (event.busy) return state.sawBusy ? stay(state) : stay({ ...state, sawBusy: true });
        if (hasNewReply(state, event.latestReplyId)) {
          return {
            state: { status: "speaking", replyBaseline: event.latestReplyId, sawBusy: false },
            effects: ["speak"],
          };
        }
        return stay(state);
      }
      if (event.type === "replyGraceElapsed" && state.sawBusy) {
        return hasNewReply(state, event.latestReplyId)
          ? {
              state: { status: "speaking", replyBaseline: event.latestReplyId, sawBusy: false },
              effects: ["speak"],
            }
          : listening();
      }
      return stay(state);
    case "speaking":
      if (event.type === "speechEnded") return listening();
      // The agent started again (a queued turn or auto-continue): stop and read what it says next.
      if (event.type === "agent" && event.busy) {
        return { state: waiting(event.latestReplyId, true), effects: ["stopSpeaking"] };
      }
      return stay(state);
  }
}

/** Whether the loop should arm the reply grace timer: the agent ran and stopped with no new reply. */
export function awaitsReplyGrace(
  state: VoiceConversationState,
  busy: boolean,
  latestReplyId: string | null,
): boolean {
  return state.status === "waiting" && state.sawBusy && !busy && !hasNewReply(state, latestReplyId);
}

export type TurnDetector = {
  readonly heardSpeech: boolean;
  readonly lastActivityAt: number;
  readonly transcript: string;
  readonly transcriptChangedAt: number;
};

export function createTurnDetector(now: number): TurnDetector {
  return { heardSpeech: false, lastActivityAt: now, transcript: "", transcriptChangedAt: now };
}

/**
 * Ends the person's turn after a pause. Live transcript changes count as speech, so a quiet voice
 * still keeps the turn open, and settled words end it even when room noise holds the level up.
 */
export function sampleTurn(
  detector: TurnDetector,
  sample: { readonly at: number; readonly level: number; readonly transcript: string },
): { readonly detector: TurnDetector; readonly ended: boolean } {
  const transcriptChanged = sample.transcript !== detector.transcript;
  const hasWords = sample.transcript.trim() !== "";
  const heardSpeech = detector.heardSpeech || sample.level >= VOICE_SPEECH_LEVEL || hasWords;
  const active = sample.level >= VOICE_SILENCE_LEVEL || transcriptChanged;
  const next: TurnDetector = {
    heardSpeech,
    lastActivityAt: active ? sample.at : detector.lastActivityAt,
    transcript: sample.transcript,
    transcriptChangedAt: transcriptChanged ? sample.at : detector.transcriptChangedAt,
  };
  const quiet = sample.at - next.lastActivityAt >= VOICE_END_OF_SPEECH_MS;
  const settled = hasWords && sample.at - next.transcriptChangedAt >= VOICE_TRANSCRIPT_SETTLED_MS;
  return { detector: next, ended: heardSpeech && (quiet || settled) };
}

/**
 * What voice mode reads aloud from a reply's prose: cut at a sentence boundary when long, so the
 * rest stays on screen.
 */
export function spokenReplyText(prose: string, truncatedNotice: string): string {
  const text = prose.trim();
  if (text.length <= MAX_SPOKEN_CHARACTERS) return text;
  const head = text.slice(0, MAX_SPOKEN_CHARACTERS);
  const sentenceEnd = Math.max(
    head.lastIndexOf(". "),
    head.lastIndexOf("? "),
    head.lastIndexOf("! "),
  );
  const cut = sentenceEnd > MAX_SPOKEN_CHARACTERS / 2 ? head.slice(0, sentenceEnd + 1) : head;
  return `${cut.trim()} ${truncatedNotice}`;
}
