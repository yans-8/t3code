import {
  LIVE_VOICE_OFF,
  type LiveVoiceClientEvent,
  type LiveVoiceEvent,
  type LiveVoiceState,
  agentRequestMessage,
  liveVoiceAutoStop,
  reduceLiveVoice,
  replyCommentaryEvent,
  takeRequestText,
} from "@t3tools/client-runtime/personal/live-voice";
import { savedVoiceTranscript } from "@t3tools/client-runtime/personal/live-voice-transcript";
import { markdownSpeechText } from "@t3tools/client-runtime/personal/read-aloud";
import {
  VoiceLiveError,
  type VoiceLiveFailure,
  type VoiceLiveSession,
  type VoiceLiveStartInput,
  type VoiceTranscript,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";

import type { LiveVoiceConnection, OpenLiveVoiceConnection } from "./liveVoiceConnection";

/** GPT-Live sends a delegation as the person finishes; their last words can trail it slightly. */
const REQUEST_SETTLE_MS = 400;
const REQUEST_MAX_WAIT_MS = 2_000;
/** How long to wait for `session.closed`, which carries the final usage, before hanging up. */
const CLOSE_TIMEOUT_MS = 4_000;
const TICK_MS = 1_000;
const CONTEXT_REPLY_CHARACTERS = 800;
const isVoiceLiveError = Schema.is(VoiceLiveError);

/** What the voice starts knowing: the thread's title and the gist of its latest reply. */
export function liveVoiceThreadContext(
  title: string | null,
  latestReplyMarkdown: string | null,
): string | undefined {
  const reply = latestReplyMarkdown === null ? "" : markdownSpeechText(latestReplyMarkdown);
  const parts = [
    title ? `Thread title: ${title}` : null,
    reply
      ? `The agent's latest reply, shortened: ${reply.slice(0, CONTEXT_REPLY_CHARACTERS)}`
      : null,
  ].filter((part): part is string => part !== null);
  return parts.length > 0 ? parts.join("\n") : undefined;
}

/** The host's reason when live voice could not start, or null for any other failure. */
export function voiceLiveFailureReason(error: unknown): VoiceLiveFailure | null {
  return isVoiceLiveError(error) ? error.reason : null;
}

export interface LiveVoiceControllerDeps {
  readonly startSession: (input: VoiceLiveStartInput) => Promise<VoiceLiveSession>;
  /** Posts the text into the thread through the composer's send; false when it could not. */
  readonly sendToAgent: (text: string) => Promise<boolean>;
  readonly readLatestReply: () => { readonly id: string; readonly text: string } | null;
  readonly openConnection: OpenLiveVoiceConnection;
  /**
   * Takes the app's audio session for the call; `onLost` runs when something else (dictation)
   * takes it. Returns the release.
   */
  readonly acquireAudio: (onLost: () => void) => () => void;
  /** Saves a finished session's transcript into the thread as a note; never a message. */
  readonly saveTranscript: (sessionId: string, transcript: VoiceTranscript) => void;
  /**
   * Reads a reply aloud (Kokoro, or the phone's voice) at the read-aloud speed, for a reply that
   * arrives in standby: commentary sent then waits for the next resume. `onEnd` runs once when the
   * reading finishes or fails. Returns the stop.
   */
  readonly readReplyAloud: (markdown: string, onEnd: () => void) => () => void;
  /** The wall clock: session times, and the transcript's start. */
  readonly now?: () => number;
}

export interface LiveVoiceSnapshot {
  readonly state: LiveVoiceState;
  readonly nowMs: number;
}

/**
 * One GPT-Live session on the phone, on the shared state machine: the microphone and the voice
 * go straight between the phone and OpenAI; the host only relays the offer. Requests the voice
 * delegates are posted to the thread, and the agent's replies are told back to the voice.
 */
export class LiveVoiceController {
  private state: LiveVoiceState = LIVE_VOICE_OFF;
  private snapshot: LiveVoiceSnapshot = { state: LIVE_VOICE_OFF, nowMs: 0 };
  private readonly listeners = new Set<() => void>();
  private readonly now: () => number;
  private connection: LiveVoiceConnection | null = null;
  private releaseAudio: (() => void) | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private closeTimer: ReturnType<typeof setTimeout> | null = null;
  private eventCount = 0;
  private replyIdAtStart: string | null = null;
  private lastToldReplyId: string | null = null;
  private generation = 0;
  private sessionInfo: Omit<VoiceLiveSession, "answerSdp"> | null = null;
  /** When the session went live; cleared once its transcript is saved. */
  private liveSinceMs: number | null = null;
  /** The standby reply being read aloud; stopped the moment Yan speaks. */
  private reading: { readonly stop: () => void } | null = null;

  constructor(private readonly deps: LiveVoiceControllerDeps) {
    this.now = deps.now ?? (() => Date.now());
  }

  getSnapshot = (): LiveVoiceSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private notify(): void {
    this.snapshot = { state: this.state, nowMs: this.now() };
    for (const listener of this.listeners) listener();
  }

  isActive(): boolean {
    return this.state.phase === "connecting" || this.state.phase === "live";
  }

  private dispatch(event: LiveVoiceEvent): void {
    const next = reduceLiveVoice(this.state, event);
    if (next === this.state) return;
    this.state = next;
    this.notify();
  }

  private nextEventId(kind: string): string {
    this.eventCount += 1;
    return `t3_${kind}_${this.eventCount}`;
  }

  private send(event: LiveVoiceClientEvent): void {
    this.connection?.send(JSON.stringify(event));
  }

  async start(context: string | undefined): Promise<void> {
    if (this.isActive()) return;
    const generation = ++this.generation;
    const stale = () => generation !== this.generation;
    this.dispatch({ type: "start", nowMs: this.now() });
    this.sessionInfo = null;
    this.liveSinceMs = null;
    this.replyIdAtStart = this.deps.readLatestReply()?.id ?? null;
    this.lastToldReplyId = null;
    this.releaseAudio = this.deps.acquireAudio(() => {
      if (!stale()) this.stop(true);
    });
    try {
      const connection = await this.deps.openConnection({
        // Opens only after the answer is applied, so the session is known by then.
        onOpen: () => {
          if (stale() || this.sessionInfo === null) return;
          this.liveSinceMs = this.now();
          this.dispatch({ type: "connected", nowMs: this.now(), session: this.sessionInfo });
        },
        onMessage: (data) => {
          if (!stale()) this.receive(data);
        },
        onFailed: () => {
          if (!stale()) this.fail("The voice connection dropped.");
        },
      });
      if (stale()) {
        connection.close();
        return;
      }
      this.connection = connection;
      const session = await this.deps.startSession({
        offerSdp: connection.offerSdp,
        ...(context ? { context } : {}),
      });
      if (stale()) return;
      const { answerSdp, ...sessionInfo } = session;
      this.sessionInfo = sessionInfo;
      await connection.acceptAnswer(answerSdp);
      if (stale()) return;
      this.ticker = setInterval(() => this.tick(), TICK_MS);
    } catch (error) {
      if (!stale()) this.fail(error instanceof Error ? error.message : String(error));
    }
  }

  private receive(data: unknown): void {
    if (typeof data !== "string") return;
    let event: unknown;
    try {
      event = JSON.parse(data);
    } catch {
      return;
    }
    const type = (event as { type?: unknown }).type;
    // Yan speaking wakes the session and takes over from a reply being read aloud.
    if (type === "session.resumed" || type === "session.input_transcript.delta") this.stopReading();
    this.dispatch({ type: "server", nowMs: this.now(), event });
    if (type === "session.delegation.created") {
      const id = this.state.awaitingRequest;
      if (id !== null) this.forwardRequest(id, this.now());
    } else if (type === "session.closed") {
      this.teardown();
    }
  }

  /** Posts what the person asked to the thread once their words have landed. */
  private forwardRequest(delegationId: string, openedAtMs: number): void {
    const generation = this.generation;
    const attempt = async () => {
      if (generation !== this.generation || this.state.awaitingRequest !== delegationId) return;
      const { text, sentUntilMs } = takeRequestText(this.state);
      if (text === "" && this.now() - openedAtMs < REQUEST_MAX_WAIT_MS) {
        setTimeout(() => void attempt(), REQUEST_SETTLE_MS);
        return;
      }
      const sent =
        text !== "" && (await this.deps.sendToAgent(agentRequestMessage(text)).catch(() => false));
      if (generation !== this.generation) return;
      if (!sent) {
        this.dispatch({ type: "request-failed", delegationId });
        this.send({
          type: "session.commentary.append",
          event_id: this.nextEventId("request_failed"),
          delegation_id: delegationId,
          content:
            text === ""
              ? "Nothing was heard to send to the agent. Ask Yan to say it again."
              : "That could not be sent to the agent: the thread has an unsent draft or cannot take a message right now. Tell Yan briefly.",
        });
        return;
      }
      this.dispatch({ type: "request-sent", nowMs: this.now(), delegationId, sentUntilMs });
      this.send({
        type: "session.thinking.append",
        event_id: this.nextEventId("request_sent"),
        delegation_id: delegationId,
        content: `Sent to the agent: "${text}". It is working; there is no result yet.`,
      });
    };
    setTimeout(() => void attempt(), REQUEST_SETTLE_MS);
  }

  /** The thread's agent started or finished; a finished run's new reply is told to the voice. */
  setAgentBusy(busy: boolean): void {
    const wasBusy = this.state.agentBusy;
    this.dispatch({ type: "agent-busy", nowMs: this.now(), busy });
    if (this.state.phase !== "live" || !wasBusy || busy) return;
    const reply = this.deps.readLatestReply();
    if (reply === null || reply.id === this.replyIdAtStart || reply.id === this.lastToldReplyId)
      return;
    this.lastToldReplyId = reply.id;
    // In standby the commentary would wait for Yan to speak, so the reply is read aloud here and
    // the voice is told, for when it resumes, that he has heard it.
    const readAloud = this.state.standby;
    this.send(
      replyCommentaryEvent({
        eventId: this.nextEventId("reply"),
        delegationId: this.state.answering,
        replyMarkdown: reply.text,
        readAloud,
      }),
    );
    this.dispatch({ type: "reply-told", nowMs: this.now() });
    if (readAloud) this.startReading(reply.text);
  }

  private startReading(markdown: string): void {
    this.stopReading();
    const generation = this.generation;
    const reading = { stop: () => {} };
    this.reading = reading;
    this.dispatch({ type: "reading-aloud", nowMs: this.now(), reading: true });
    const stop = this.deps.readReplyAloud(markdown, () => {
      if (this.reading !== reading) return;
      this.reading = null;
      if (generation === this.generation)
        this.dispatch({ type: "reading-aloud", nowMs: this.now(), reading: false });
    });
    if (this.reading === reading) reading.stop = stop;
  }

  private stopReading(): void {
    const reading = this.reading;
    if (reading === null) return;
    this.reading = null;
    reading.stop();
    this.dispatch({ type: "reading-aloud", nowMs: this.now(), reading: false });
  }

  setMuted(muted: boolean): void {
    if (this.state.phase !== "live") return;
    this.connection?.setMicrophoneEnabled(!muted);
    this.send({
      type: muted ? "session.input_audio.mute" : "session.input_audio.unmute",
      event_id: this.nextEventId("mute"),
    });
    this.dispatch({ type: "muted", muted });
  }

  private tick(): void {
    if (liveVoiceAutoStop(this.state, this.now()) !== null) {
      this.stop();
      return;
    }
    // Repaints the elapsed time, cost and status.
    this.notify();
  }

  /**
   * Asks OpenAI to close (for the final usage), then hangs up. `immediate` hangs up at once, for
   * the app leaving the foreground, where a close timer may never fire.
   */
  stop(immediate = false): void {
    if (!this.isActive()) return;
    const wasLive = this.state.phase === "live" && this.connection?.isOpen() === true;
    this.stopReading();
    this.dispatch({ type: "stop" });
    if (wasLive) this.send({ type: "session.close", event_id: this.nextEventId("close") });
    if (!wasLive || immediate) {
      this.teardown();
      return;
    }
    this.connection?.setMicrophoneEnabled(false);
    this.closeTimer = setTimeout(() => this.teardown(), CLOSE_TIMEOUT_MS);
  }

  private fail(message: string): void {
    this.dispatch({ type: "failed", message });
    this.teardown();
  }

  /** Hands the finished session's back-and-forth to the thread, once. */
  private saveTranscript(): void {
    const startedAtMs = this.liveSinceMs;
    this.liveSinceMs = null;
    if (startedAtMs === null || this.sessionInfo === null) return;
    const transcript = savedVoiceTranscript({
      lines: this.state.transcript,
      startedAtMs,
      durationMs: this.now() - startedAtMs,
    });
    if (transcript !== null) this.deps.saveTranscript(this.sessionInfo.sessionId, transcript);
  }

  private teardown(): void {
    this.saveTranscript();
    this.stopReading();
    this.generation += 1;
    if (this.ticker !== null) clearInterval(this.ticker);
    if (this.closeTimer !== null) clearTimeout(this.closeTimer);
    this.ticker = null;
    this.closeTimer = null;
    this.connection?.close();
    this.connection = null;
    const release = this.releaseAudio;
    this.releaseAudio = null;
    release?.();
    this.dispatch({ type: "closed" });
  }
}
