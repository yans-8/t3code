import type { VoiceLiveSession, VoiceLiveStartInput, VoiceTranscript } from "@t3tools/contracts";
import { savedVoiceTranscript } from "@t3tools/client-runtime/personal/live-voice-transcript";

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
} from "./liveVoice";
import type { ReadingPlayback } from "./readingVoice";

/** GPT-Live sends a delegation as the person finishes; their last words can trail it slightly. */
const REQUEST_SETTLE_MS = 400;
const REQUEST_MAX_WAIT_MS = 2_000;
const ICE_GATHERING_TIMEOUT_MS = 10_000;
/** How long to wait for `session.closed`, which carries the final usage, before hanging up. */
const CLOSE_TIMEOUT_MS = 4_000;
const TICK_MS = 1_000;

export interface LiveVoiceDeps {
  readonly startSession: (input: VoiceLiveStartInput) => Promise<VoiceLiveSession>;
  /** Posts the text into the thread through the composer's send; false when it could not. */
  readonly sendToAgent: (text: string) => boolean;
  readonly readLatestReply: () => { readonly id: string; readonly text: string } | null;
  readonly openMicrophone: () => Promise<MediaStream>;
  /** Saves a finished session's transcript into the thread as a note; never a message. */
  readonly saveTranscript: (sessionId: string, transcript: VoiceTranscript) => void;
  /**
   * Reads a reply aloud on the device (Kokoro, or the system voice) at the read-aloud speed, for a
   * reply that arrives in standby: commentary sent then waits for the next resume.
   */
  readonly readReplyAloud: (markdown: string, onEnd: () => void) => ReadingPlayback;
  readonly now?: () => number;
  /** The wall clock, for the transcript's start time. */
  readonly wallClock?: () => number;
}

export interface LiveVoiceSnapshot {
  readonly state: LiveVoiceState;
  readonly nowMs: number;
}

let activeController: LiveVoiceController | null = null;

/** Ends the live voice session, if one is running. For the Escape shortcut. */
export function stopActiveLiveVoice(): boolean {
  if (activeController === null || !activeController.isActive()) return false;
  activeController.stop();
  return true;
}

export function isLiveVoiceActive(): boolean {
  return activeController?.isActive() ?? false;
}

/**
 * One GPT-Live WebRTC session: microphone and the voice's audio go straight between this device
 * and OpenAI; the host only relays the offer. Requests the voice delegates are posted to the
 * thread, and the agent's replies are told back to the voice.
 */
export class LiveVoiceController {
  private state: LiveVoiceState = LIVE_VOICE_OFF;
  /** What renders read: the state and the clock it was read at, replaced on every change or tick. */
  private snapshot: LiveVoiceSnapshot = { state: LIVE_VOICE_OFF, nowMs: 0 };
  private owner: string | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly now: () => number;
  private peer: RTCPeerConnection | null = null;
  private channel: RTCDataChannel | null = null;
  private microphone: MediaStream | null = null;
  private audio: HTMLAudioElement | null = null;
  private ticker: ReturnType<typeof setInterval> | null = null;
  private closeTimer: ReturnType<typeof setTimeout> | null = null;
  private eventCount = 0;
  private replyIdAtStart: string | null = null;
  private lastToldReplyId: string | null = null;
  private generation = 0;
  private sessionInfo: Omit<VoiceLiveSession, "answerSdp"> | null = null;
  /** When the session went live by the wall clock; cleared once its transcript is saved. */
  private liveSinceWallMs: number | null = null;
  /** The standby reply being read aloud on the device; stopped the moment Yan speaks. */
  private reading: ReadingPlayback | null = null;

  private readonly wallClock: () => number;

  constructor(private readonly deps: LiveVoiceDeps) {
    this.now = deps.now ?? (() => performance.now());
    this.wallClock = deps.wallClock ?? (() => Date.now());
  }

  getSnapshot = (): LiveVoiceSnapshot => this.snapshot;

  private notify(): void {
    this.snapshot = { state: this.state, nowMs: this.now() };
    for (const listener of this.listeners) listener();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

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
    if (this.channel?.readyState === "open") this.channel.send(JSON.stringify(event));
  }

  /** Starts a session for `owner` (the composer's thread); `stopOwnedBy` ends only that one. */
  async start(owner: string, context: string | undefined): Promise<void> {
    if (this.isActive()) return;
    this.owner = owner;
    activeController?.stop();
    activeController = this;
    const generation = ++this.generation;
    const stale = () => generation !== this.generation;
    this.dispatch({ type: "start", nowMs: this.now() });
    this.sessionInfo = null;
    this.liveSinceWallMs = null;
    this.replyIdAtStart = this.deps.readLatestReply()?.id ?? null;
    this.lastToldReplyId = null;
    try {
      const microphone = await this.deps.openMicrophone();
      if (stale()) {
        microphone.getTracks().forEach((track) => track.stop());
        return;
      }
      this.microphone = microphone;
      const peer = new RTCPeerConnection();
      this.peer = peer;
      for (const track of microphone.getAudioTracks()) peer.addTrack(track, microphone);
      const audio = new Audio();
      audio.autoplay = true;
      this.audio = audio;
      peer.ontrack = (event) => {
        audio.srcObject = event.streams[0] ?? new MediaStream([event.track]);
        void audio.play().catch(() => undefined);
      };
      peer.onconnectionstatechange = () => {
        if (stale()) return;
        if (peer.connectionState === "failed") this.fail("The voice connection dropped.");
      };
      const channel = peer.createDataChannel("oai-events");
      this.channel = channel;
      // Opens only after the answer is applied, so the session is known by then.
      channel.onopen = () => {
        if (stale() || this.sessionInfo === null) return;
        this.liveSinceWallMs = this.wallClock();
        this.dispatch({ type: "connected", nowMs: this.now(), session: this.sessionInfo });
      };
      channel.onmessage = (message) => {
        if (!stale()) this.receive(message.data);
      };
      await peer.setLocalDescription(await peer.createOffer());
      await waitForIceGathering(peer);
      const offerSdp = peer.localDescription?.sdp ?? "";
      const session = await this.deps.startSession({
        offerSdp,
        ...(context ? { context } : {}),
      });
      if (stale()) return;
      const { answerSdp, ...sessionInfo } = session;
      this.sessionInfo = sessionInfo;
      await peer.setRemoteDescription({ type: "answer", sdp: answerSdp });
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
    const attempt = () => {
      if (generation !== this.generation || this.state.awaitingRequest !== delegationId) return;
      const { text, sentUntilMs } = takeRequestText(this.state);
      if (text === "" && this.now() - openedAtMs < REQUEST_MAX_WAIT_MS) {
        setTimeout(attempt, REQUEST_SETTLE_MS);
        return;
      }
      const sent = text !== "" && this.deps.sendToAgent(agentRequestMessage(text));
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
    setTimeout(attempt, REQUEST_SETTLE_MS);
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
    let ended = false;
    this.dispatch({ type: "reading-aloud", nowMs: this.now(), reading: true });
    const playback = this.deps.readReplyAloud(markdown, () => {
      ended = true;
      if (generation !== this.generation || !this.state.readingAloud) return;
      this.reading = null;
      this.dispatch({ type: "reading-aloud", nowMs: this.now(), reading: false });
    });
    // A playback that could not start has already ended.
    if (!ended) this.reading = playback;
  }

  private stopReading(): void {
    const playback = this.reading;
    if (playback === null) return;
    this.reading = null;
    playback();
    this.dispatch({ type: "reading-aloud", nowMs: this.now(), reading: false });
  }

  /** The read-aloud speed changed while a standby reply is being read. */
  setReadingSpeed(speed: number): void {
    this.reading?.setSpeed?.(speed);
  }

  setMuted(muted: boolean): void {
    if (this.state.phase !== "live") return;
    for (const track of this.microphone?.getAudioTracks() ?? []) track.enabled = !muted;
    this.send({
      type: muted ? "session.input_audio.mute" : "session.input_audio.unmute",
      event_id: this.nextEventId("mute"),
    });
    this.dispatch({ type: "muted", muted });
  }

  private tick(): void {
    const reason = liveVoiceAutoStop(this.state, this.now());
    if (reason !== null) {
      this.stop();
      return;
    }
    // Repaints the elapsed time, cost and status.
    this.notify();
  }

  stopOwnedBy(owner: string): void {
    if (this.owner === owner) this.stop();
  }

  /** Asks OpenAI to close (for the final usage), then hangs up. */
  stop(): void {
    if (!this.isActive()) return;
    const wasLive = this.state.phase === "live" && this.channel?.readyState === "open";
    this.stopReading();
    this.dispatch({ type: "stop" });
    if (!wasLive) {
      this.teardown();
      return;
    }
    this.send({ type: "session.close", event_id: this.nextEventId("close") });
    for (const track of this.microphone?.getAudioTracks() ?? []) track.enabled = false;
    if (this.audio !== null) this.audio.muted = true;
    this.closeTimer = setTimeout(() => this.teardown(), CLOSE_TIMEOUT_MS);
  }

  private fail(message: string): void {
    this.dispatch({ type: "failed", message });
    this.teardown();
  }

  /** Hands the finished session's back-and-forth to the thread, once. */
  private saveTranscript(): void {
    const startedAtMs = this.liveSinceWallMs;
    this.liveSinceWallMs = null;
    if (startedAtMs === null || this.sessionInfo === null) return;
    const transcript = savedVoiceTranscript({
      lines: this.state.transcript,
      startedAtMs,
      durationMs: this.wallClock() - startedAtMs,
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
    this.channel?.close();
    this.peer?.close();
    this.microphone?.getTracks().forEach((track) => track.stop());
    if (this.audio !== null) {
      this.audio.pause();
      this.audio.srcObject = null;
    }
    this.channel = null;
    this.peer = null;
    this.microphone = null;
    this.audio = null;
    this.dispatch({ type: "closed" });
    if (activeController === this) activeController = null;
  }
}

function waitForIceGathering(peer: RTCPeerConnection): Promise<void> {
  if (peer.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, ICE_GATHERING_TIMEOUT_MS);
    function done() {
      clearTimeout(timer);
      peer.removeEventListener("icegatheringstatechange", check);
      resolve();
    }
    function check() {
      if (peer.iceGatheringState === "complete") done();
    }
    peer.addEventListener("icegatheringstatechange", check);
  });
}
