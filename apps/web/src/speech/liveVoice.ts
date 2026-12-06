import type { VoiceLiveSession } from "@t3tools/contracts";
import {
  appendTranscriptFragment,
  type LiveTranscriptLine,
} from "@t3tools/client-runtime/personal/live-voice-transcript";

import { markdownPlainText } from "../components/chat/timelineMinimapItems";

/**
 * Live voice: a full-duplex GPT-Live conversation in front of one thread's agent. This module is
 * the pure part: the session state machine, which words become the agent request, what the voice is
 * told when the agent replies, and the running cost.
 */

/** The voice counts as speaking until this long after its last caption fragment. */
const SPEAKING_TAIL_MS = 900;
/** And the person as talking until this long after theirs. */
const TALKING_TAIL_MS = 700;
/** The longest agent request taken from what the person said. */
const MAX_REQUEST_CHARACTERS = 2_000;
/** About 400 tokens: GPT-Live takes at most 500 per append. */
const MAX_COMMENTARY_CHARACTERS = 1_600;

export type LiveVoicePhase = "off" | "connecting" | "live" | "ending" | "failed";

export type LiveVoiceStatus =
  | "off"
  | "connecting"
  | "listening"
  | "standby"
  | "speaking"
  | "agent-working"
  | "ending"
  | "failed";

export interface TranscriptFragment {
  readonly text: string;
  readonly startMs: number;
  readonly endMs: number;
}

export interface LiveVoiceUsage {
  readonly seconds: number;
  readonly activeSeconds: number | null;
  readonly pausedSeconds: number | null;
}

export interface LiveVoiceState {
  readonly phase: LiveVoicePhase;
  readonly session: Omit<VoiceLiveSession, "answerSdp"> | null;
  readonly muted: boolean;
  /** GPT-Live paused inference after a quiet spell; the next speech resumes it. */
  readonly standby: boolean;
  /** A reply that arrived in standby is being read aloud on the device. */
  readonly readingAloud: boolean;
  /** When the WebRTC session went live, by the local clock. */
  readonly liveSinceMs: number | null;
  /** Last speech either way, or the agent starting or finishing. Drives the idle stop. */
  readonly lastActivityMs: number;
  readonly voiceSpeakingUntilMs: number;
  readonly personTalkingUntilMs: number;
  /** What the person has said, by session time, and how far of it went to the agent. */
  readonly heard: ReadonlyArray<TranscriptFragment>;
  readonly sentUntilMs: number;
  /** Both sides of the conversation, as lines: the captions and the saved transcript. */
  readonly transcript: ReadonlyArray<LiveTranscriptLine>;
  /** A delegation the voice opened whose words have not gone to the agent yet. */
  readonly awaitingRequest: string | null;
  /** The delegation the agent is answering; its reply is told with this id. */
  readonly answering: string | null;
  readonly agentBusy: boolean;
  readonly usage: LiveVoiceUsage | null;
  readonly error: string | null;
}

export const LIVE_VOICE_OFF: LiveVoiceState = {
  phase: "off",
  session: null,
  muted: false,
  standby: false,
  readingAloud: false,
  liveSinceMs: null,
  lastActivityMs: 0,
  voiceSpeakingUntilMs: 0,
  personTalkingUntilMs: 0,
  heard: [],
  sentUntilMs: 0,
  transcript: [],
  awaitingRequest: null,
  answering: null,
  agentBusy: false,
  usage: null,
  error: null,
};

export type LiveVoiceEvent =
  | { readonly type: "start"; readonly nowMs: number }
  | {
      readonly type: "connected";
      readonly nowMs: number;
      readonly session: Omit<VoiceLiveSession, "answerSdp">;
    }
  | { readonly type: "server"; readonly nowMs: number; readonly event: unknown }
  | { readonly type: "agent-busy"; readonly nowMs: number; readonly busy: boolean }
  | {
      readonly type: "request-sent";
      readonly nowMs: number;
      readonly delegationId: string;
      readonly sentUntilMs: number;
    }
  | { readonly type: "request-failed"; readonly delegationId: string }
  | { readonly type: "reply-told"; readonly nowMs: number }
  | { readonly type: "reading-aloud"; readonly nowMs: number; readonly reading: boolean }
  | { readonly type: "muted"; readonly muted: boolean }
  | { readonly type: "stop" }
  | { readonly type: "closed" }
  | { readonly type: "failed"; readonly message: string };

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const numberOr = (value: unknown, fallback: number): number =>
  typeof value === "number" && Number.isFinite(value) ? value : fallback;

function readUsage(value: unknown): LiveVoiceUsage | null {
  if (!isRecord(value) || typeof value.seconds !== "number") return null;
  return {
    seconds: value.seconds,
    activeSeconds: typeof value.active_seconds === "number" ? value.active_seconds : null,
    pausedSeconds: typeof value.paused_seconds === "number" ? value.paused_seconds : null,
  };
}

/** Applies one GPT-Live data-channel event. Unknown events change nothing. */
function applyServerEvent(state: LiveVoiceState, nowMs: number, event: unknown): LiveVoiceState {
  if (!isRecord(event) || typeof event.type !== "string") return state;
  switch (event.type) {
    case "session.input_transcript.delta": {
      if (typeof event.delta !== "string") return state;
      const startMs = numberOr(event.start_ms, 0);
      const fragment = { text: event.delta, startMs, endMs: numberOr(event.end_ms, startMs) };
      return {
        ...state,
        heard: [...state.heard, fragment],
        transcript: appendTranscriptFragment(state.transcript, "user", fragment),
        standby: false,
        lastActivityMs: nowMs,
        personTalkingUntilMs: nowMs + TALKING_TAIL_MS,
      };
    }
    case "session.output_transcript.delta": {
      const startMs = numberOr(event.start_ms, 0);
      return {
        ...state,
        transcript:
          typeof event.delta === "string"
            ? appendTranscriptFragment(state.transcript, "voice", {
                text: event.delta,
                startMs,
                endMs: numberOr(event.end_ms, startMs),
              })
            : state.transcript,
        lastActivityMs: nowMs,
        voiceSpeakingUntilMs: nowMs + SPEAKING_TAIL_MS,
      };
    }
    case "session.delegation.created": {
      const delegation = event.delegation;
      if (!isRecord(delegation) || typeof delegation.id !== "string") return state;
      return { ...state, awaitingRequest: delegation.id, lastActivityMs: nowMs };
    }
    case "session.usage.updated":
    case "session.closed": {
      const usage = readUsage(event.usage) ?? state.usage;
      return event.type === "session.closed"
        ? { ...state, usage, phase: state.phase === "failed" ? "failed" : "off" }
        : { ...state, usage };
    }
    case "session.paused":
      return state.standby ? state : { ...state, standby: true };
    case "session.resumed":
      return state.standby ? { ...state, standby: false, lastActivityMs: nowMs } : state;
    case "session.input_audio.muted":
      return { ...state, muted: true };
    case "session.input_audio.unmuted":
      return { ...state, muted: false };
    case "error": {
      // Rejected commands keep the session; only a session-level error is shown.
      if (isRecord(event.error) && typeof event.error.client_event_id === "string") return state;
      const message =
        isRecord(event.error) && typeof event.error.message === "string"
          ? event.error.message
          : null;
      return message === null ? state : { ...state, error: message };
    }
    default:
      return state;
  }
}

export function reduceLiveVoice(state: LiveVoiceState, event: LiveVoiceEvent): LiveVoiceState {
  switch (event.type) {
    case "start":
      return { ...LIVE_VOICE_OFF, phase: "connecting", lastActivityMs: event.nowMs };
    case "connected":
      if (state.phase !== "connecting") return state;
      return {
        ...state,
        phase: "live",
        session: event.session,
        liveSinceMs: event.nowMs,
        lastActivityMs: event.nowMs,
      };
    case "server":
      if (state.phase === "off" || state.phase === "failed") return state;
      return applyServerEvent(state, event.nowMs, event.event);
    case "agent-busy":
      if (state.agentBusy === event.busy) return state;
      return { ...state, agentBusy: event.busy, lastActivityMs: event.nowMs };
    case "request-sent":
      return {
        ...state,
        awaitingRequest:
          state.awaitingRequest === event.delegationId ? null : state.awaitingRequest,
        answering: event.delegationId,
        sentUntilMs: Math.max(state.sentUntilMs, event.sentUntilMs),
        lastActivityMs: event.nowMs,
      };
    case "request-failed":
      return {
        ...state,
        awaitingRequest:
          state.awaitingRequest === event.delegationId ? null : state.awaitingRequest,
      };
    case "reply-told":
      return { ...state, answering: null, lastActivityMs: event.nowMs };
    case "reading-aloud":
      return { ...state, readingAloud: event.reading, lastActivityMs: event.nowMs };
    case "muted":
      return { ...state, muted: event.muted };
    case "stop":
      return state.phase === "connecting" || state.phase === "live"
        ? { ...state, phase: "ending" }
        : state;
    case "closed":
      return state.phase === "failed" ? state : { ...state, phase: "off" };
    case "failed":
      return { ...state, phase: "failed", error: event.message };
  }
}

/** What the pill shows. Speech beats agent work, which beats standby, which beats listening. */
export function liveVoiceStatus(state: LiveVoiceState, nowMs: number): LiveVoiceStatus {
  switch (state.phase) {
    case "off":
    case "connecting":
    case "ending":
    case "failed":
      return state.phase;
    case "live":
      if (state.voiceSpeakingUntilMs > nowMs || state.readingAloud) return "speaking";
      if (liveVoiceHasPendingWork(state)) return "agent-working";
      return state.standby ? "standby" : "listening";
  }
}

/**
 * Whether anything is still owed: a request being sent, the agent's reply, or that reply being read
 * aloud. The session never hangs up for silence while this holds; it waits in standby.
 */
function liveVoiceHasPendingWork(state: LiveVoiceState): boolean {
  return (
    state.agentBusy ||
    state.answering !== null ||
    state.awaitingRequest !== null ||
    state.readingAloud
  );
}

/** Why the session should end itself now, or null. */
export function liveVoiceAutoStop(
  state: LiveVoiceState,
  nowMs: number,
): "max-length" | "idle" | null {
  if (state.phase !== "live" || state.session === null || state.liveSinceMs === null) return null;
  const { maxSessionSeconds, idleStopSeconds } = state.session.limits;
  if (nowMs - state.liveSinceMs >= maxSessionSeconds * 1000) return "max-length";
  const quiet =
    nowMs - Math.max(state.lastActivityMs, state.voiceSpeakingUntilMs, state.personTalkingUntilMs);
  if (quiet >= idleStopSeconds * 1000 && !liveVoiceHasPendingWork(state)) return "idle";
  return null;
}

/**
 * The words the person said since the last request, which become the next agent request. GPT-Live's
 * delegation event carries no task text, so the request is read from the input captions.
 */
export function takeRequestText(state: Pick<LiveVoiceState, "heard" | "sentUntilMs">): {
  readonly text: string;
  readonly sentUntilMs: number;
} {
  const fresh = state.heard.filter((fragment) => fragment.startMs >= state.sentUntilMs);
  const text = fresh
    .map((fragment) => fragment.text)
    .join("")
    .replace(/\s+/gu, " ")
    .trim();
  const sentUntilMs = fresh.reduce(
    (latest, fragment) => Math.max(latest, fragment.endMs),
    state.sentUntilMs,
  );
  return {
    text: text.length > MAX_REQUEST_CHARACTERS ? text.slice(-MAX_REQUEST_CHARACTERS) : text,
    sentUntilMs,
  };
}

/** The message posted to the thread for a spoken request. */
export function agentRequestMessage(spoken: string): string {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- a fixed marker the agent reads, not UI copy
  return `Voice: ${spoken}`;
}

const REPLY_INTRO = "The agent replied. Tell Yan the gist briefly:";

/**
 * What the voice is told when the agent replies: the reply's prose without code, tables or markup,
 * cut at a sentence. GPT-Live paraphrases commentary, so no extra model call rewrites it for speech.
 */
export function agentReplyCommentary(markdown: string): string {
  const withoutCode = markdown.replace(/(```|~~~)[\s\S]*?(\1|$)/gu, " (code in the thread) ");
  const withoutTables = withoutCode
    .split("\n")
    .filter((line) => !/^\s*\|/u.test(line))
    .join("\n");
  const prose = markdownPlainText(withoutTables)
    // Paths and URLs are unspeakable; the voice says they are in the thread.
    .replace(/(?:https?:\/\/|~?\/)[^\s,;)]*\/[^\s,;)]*/gu, "(path in the thread)")
    .replace(/\s+/gu, " ")
    .trim();
  const intro = REPLY_INTRO;
  if (prose.length <= MAX_COMMENTARY_CHARACTERS) return `${intro} ${prose}`;
  const head = prose.slice(0, MAX_COMMENTARY_CHARACTERS);
  const sentenceEnd = Math.max(
    head.lastIndexOf(". "),
    head.lastIndexOf("? "),
    head.lastIndexOf("! "),
  );
  const cut = sentenceEnd > MAX_COMMENTARY_CHARACTERS / 2 ? head.slice(0, sentenceEnd + 1) : head;
  return `${intro} ${cut.trim()} (The reply continues in the thread.)`;
}

export type LiveVoiceClientEvent =
  | {
      readonly type: "session.commentary.append" | "session.thinking.append";
      readonly event_id: string;
      readonly delegation_id: string | null;
      readonly content: string;
    }
  | {
      readonly type: "session.close" | "session.input_audio.mute" | "session.input_audio.unmute";
      readonly event_id: string;
    };

/**
 * Tells the voice the agent's reply, under the delegation it answers when there is one. A reply that
 * arrived in standby was already read aloud on the device; commentary sent in standby only lands at
 * the next resume, so then the voice is told not to say it again.
 */
export function replyCommentaryEvent(input: {
  readonly eventId: string;
  readonly delegationId: string | null;
  readonly replyMarkdown: string;
  readonly readAloud?: boolean;
}): LiveVoiceClientEvent {
  const commentary = agentReplyCommentary(input.replyMarkdown);
  return {
    type: "session.commentary.append",
    event_id: input.eventId,
    delegation_id: input.delegationId,
    content: input.readAloud
      ? commentary.replace(
          REPLY_INTRO,
          "The agent replied while you were paused, and Yan has already heard it read aloud. Do not repeat it unless he asks:",
        )
      : commentary,
  };
}

/**
 * The session's cost so far, from GPT-Live's billed seconds when it has reported them, otherwise from
 * the time live (at least the 15 seconds billed when a session starts).
 */
export function estimateLiveVoiceCostUsd(input: {
  readonly usage: LiveVoiceUsage | null;
  readonly pricing: { readonly activeUsdPerMinute: number; readonly standbyUsdPerMinute: number };
  readonly liveSeconds: number;
}): number {
  const { usage, pricing } = input;
  if (usage === null) return (Math.max(15, input.liveSeconds) * pricing.activeUsdPerMinute) / 60;
  const paused = usage.pausedSeconds ?? 0;
  const active = usage.activeSeconds ?? usage.seconds - paused;
  return (active * pricing.activeUsdPerMinute + paused * pricing.standbyUsdPerMinute) / 60;
}

/** The read-aloud speeds the pill's speed button steps through while a standby reply is read. */
const READING_SPEED_STEPS = [1, 1.25, 1.5, 1.75, 2, 2.5] as const;

/** The next step up from `speed`, wrapping from the fastest back to 1x. */
export function nextReadingSpeed(speed: number): number {
  return READING_SPEED_STEPS.find((step) => step > speed + 0.01) ?? READING_SPEED_STEPS[0];
}

export function formatLiveVoiceCost(usd: number): string {
  return `$${usd < 1 ? usd.toFixed(3) : usd.toFixed(2)}`;
}
