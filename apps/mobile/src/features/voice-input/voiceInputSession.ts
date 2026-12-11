import {
  VoiceInputController,
  voiceInputBlocksSubmission,
  type VoiceDraftSnapshot,
  type VoiceInputControllerDependencies,
  type VoiceInputPhase,
  type VoiceInputState,
} from "@t3tools/client-runtime/voice-input";

import { saveInterruptedWords } from "./interruptedWords";
import { m } from "../../i18n/messages";
import { normalizeVoiceInputDecibels, VOICE_WAVEFORM_SAMPLE_COUNT } from "./voiceInputMetering";
import { resolvePendingDictationSend } from "./voiceInputPresentation";

const VOICE_METERING_INTERVAL_MS = 80;
const IDLE_STATE: VoiceInputState = { phase: "idle", error: null, errorAction: null };
const SILENT_LEVELS: ReadonlyArray<number> = Array<number>(VOICE_WAVEFORM_SAMPLE_COUNT).fill(0);

export type VoiceInputTarget = {
  readonly ownerKey: string;
  readonly label?: string;
  readonly readDraft: () => VoiceDraftSnapshot | null;
  readonly commitDraft: VoiceInputControllerDependencies["commitDraft"];
  readonly onPartial?: (text: string) => void;
  readonly onCaptureStarted?: () => void;
  readonly touchAt?: number;
  readonly recoverPartial?: () => string;
  readonly commitLiveTranscript?: (transcript: string) => boolean;
};

export type VoiceInputSnapshot = {
  readonly state: VoiceInputState;
  readonly ownerKey: string | null;
  readonly label: string | null;
  readonly elapsedSeconds: number;
  readonly partialText: string;
  readonly focusedOwners: ReadonlySet<string>;
  readonly warmFocusedOwners: ReadonlySet<string>;
  /** The owner whose send is waiting for this dictation's transcript. */
  readonly pendingSendOwnerKey: string | null;
  /** The draft already held text when this recording began, so its meter must not cover it. */
  readonly draftHadText: boolean;
};

export type VoiceRecordingSample = {
  readonly durationMillis?: number;
  readonly metering: number | undefined;
};

export type VoiceInputSessionDependencies = Omit<
  VoiceInputControllerDependencies,
  "readDraft" | "commitDraft" | "commitLiveTranscript" | "onStateChange"
> & {
  /** Reads the live recorder, or null when it is not capturing. */
  readonly sampleRecording: () => VoiceRecordingSample | null;
  /** Levels change every metering tick, so they bypass React state. */
  readonly publishAudioLevels: (levels: ReadonlyArray<number>) => void;
  /** Holds the screen awake while recording; returns the release. */
  readonly keepAwake: () => () => void;
  readonly recordStartupTiming?: (timing: Readonly<Record<string, number | string>>) => void;
};

export function createVoiceInputTarget(
  ownerKey: string,
  readText: () => string | null,
  commitDraft: VoiceInputTarget["commitDraft"],
  selection: VoiceDraftSnapshot["selection"],
): VoiceInputTarget {
  return {
    ownerKey,
    readDraft: () => {
      const text = readText();
      return text === null ? null : { ownerKey, text, selection };
    },
    commitDraft,
  };
}

/**
 * The app's single voice input: it owns the controller, the recording-only
 * side effects (keep-awake, metering) and publishes what the UI renders.
 */
export class VoiceInputSession {
  readonly controller: VoiceInputController;
  private readonly dependencies: VoiceInputSessionDependencies;
  private target: VoiceInputTarget | null = null;
  private startText: string | null = null;
  private pendingSend: {
    readonly ownerKey: string;
    readonly send: () => void;
    committed: boolean;
  } | null = null;
  private snapshot: VoiceInputSnapshot = {
    state: IDLE_STATE,
    ownerKey: null,
    label: null,
    elapsedSeconds: 0,
    partialText: "",
    focusedOwners: new Set(),
    warmFocusedOwners: new Set(),
    pendingSendOwnerKey: null,
    draftHadText: false,
  };
  private readonly listeners = new Set<() => void>();
  private readonly levelListeners = new Set<(level: number) => void>();
  private audioLevels = SILENT_LEVELS;
  private releaseKeepAwake: (() => void) | null = null;
  private recordingStartedAt = 0;
  private hasCaptureSample = false;
  private startupAt = 0;
  private startupTiming: Record<string, number | string> = {};
  private meteringInterval: ReturnType<typeof setInterval> | null = null;

  constructor(dependencies: VoiceInputSessionDependencies) {
    this.dependencies = dependencies;
    this.controller = new VoiceInputController({
      resolve: m,
      ...dependencies,
      onStateChange: (state) => this.handleStateChange(state),
      onStartupStage: (stage) => this.markStartup(stage),
      onStartupFailure: (error) => {
        if (error instanceof Error) {
          this.startupTiming.failure = error.message.slice(0, 180);
        }
      },
      onPartial: (partialText) => {
        if (partialText.length > 0 && this.startupTiming.firstPartial === undefined) {
          this.markStartup("firstPartial");
          this.flushStartup();
        }
        this.target?.onPartial?.(partialText);
        if (partialText !== this.snapshot.partialText) {
          this.publish({ ...this.snapshot, partialText });
        }
      },
      // The target's selection is fixed at start, so a draft changed since refuses the transcript.
      readDraft: () => {
        const draft = this.target?.readDraft() ?? null;
        return draft?.text === this.startText ? draft : null;
      },
      commitDraft: (text, selection) => {
        this.target?.commitDraft(text, selection);
        if (this.pendingSend?.ownerKey === this.ownerKey) this.pendingSend.committed = true;
      },
      commitLiveTranscript: (transcript) =>
        this.target?.commitLiveTranscript?.(transcript) ?? false,
    });
  }

  get ownerKey(): string | null {
    return this.target?.ownerKey ?? null;
  }

  get label(): string | null {
    return this.target?.label ?? null;
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  readonly getSnapshot = (): VoiceInputSnapshot => this.snapshot;

  /** Each metering tick's normalized level (0-1) while recording, for end-of-speech detection. */
  readonly subscribeLevel = (listener: (level: number) => void): (() => void) => {
    this.levelListeners.add(listener);
    return () => this.levelListeners.delete(listener);
  };

  setOwnerFocused(ownerKey: string, focused: boolean, prewarm = false): void {
    const warmFocused = focused && prewarm;
    // A draft the user left never sends on its own; its transcript still lands in it.
    const dropsSend = !focused && this.pendingSend?.ownerKey === ownerKey;
    if (dropsSend) this.pendingSend = null;
    if (
      this.snapshot.focusedOwners.has(ownerKey) === focused &&
      this.snapshot.warmFocusedOwners.has(ownerKey) === warmFocused &&
      !dropsSend
    )
      return;
    const focusedOwners = new Set(this.snapshot.focusedOwners);
    const warmFocusedOwners = new Set(this.snapshot.warmFocusedOwners);
    if (focused) focusedOwners.add(ownerKey);
    else focusedOwners.delete(ownerKey);
    if (warmFocused) warmFocusedOwners.add(ownerKey);
    else warmFocusedOwners.delete(ownerKey);
    this.publish({
      ...this.snapshot,
      focusedOwners,
      warmFocusedOwners,
      pendingSendOwnerKey: this.pendingSend?.ownerKey ?? null,
    });
  }

  cancel(ownerKey: string | null): void {
    if (ownerKey !== null && this.ownerKey === ownerKey) this.controller.cancel();
  }

  retry(): Promise<void> {
    return this.target ? this.start(this.target) : Promise.resolve();
  }

  /** Finishes the owner's dictation and calls `send` once its transcript is in the draft. */
  queueSend(ownerKey: string, send: () => void): boolean {
    const phase = this.controller.currentState.phase;
    if (
      this.ownerKey !== ownerKey ||
      this.pendingSend !== null ||
      (phase !== "recording" && phase !== "transcribing" && phase !== "post-processing")
    ) {
      return false;
    }
    this.pendingSend = { ownerKey, send, committed: false };
    this.publish({ ...this.snapshot, pendingSendOwnerKey: ownerKey });
    if (phase === "recording") void this.controller.stop();
    return true;
  }

  start(target: VoiceInputTarget): Promise<void> {
    if (voiceInputBlocksSubmission(this.controller.currentState)) return Promise.resolve();
    this.pendingSend = null;
    this.target = target;
    this.startupAt = Date.now();
    this.startupTiming = {
      at: new Date(this.startupAt).toISOString(),
      ...(target.touchAt !== undefined
        ? { touchToJsMs: Math.max(0, this.startupAt - target.touchAt) }
        : {}),
    };
    this.startText = target.readDraft()?.text ?? null;
    this.publish({ ...this.snapshot, draftHadText: (this.startText?.trim().length ?? 0) > 0 });
    return this.controller.start();
  }

  dispose(): void {
    this.pendingSend = null;
    this.controller.dispose();
    this.stopRecordingActivity();
    this.listeners.clear();
    this.levelListeners.clear();
  }

  private markStartup(stage: string): void {
    if (this.startupAt !== 0 && this.startupTiming[stage] === undefined)
      this.startupTiming[stage] = Date.now() - this.startupAt;
  }

  private flushStartup(): void {
    if (this.startupAt !== 0) this.dependencies.recordStartupTiming?.({ ...this.startupTiming });
  }

  private handleStateChange(state: VoiceInputState): void {
    const previousPhase = this.snapshot.state.phase;
    if (state.phase === "error" || (previousPhase !== state.phase && !capturesAudio(state.phase))) {
      if (state.phase === "error") this.startupTiming.error = state.errorCode ?? "error";
      this.flushStartup();
    }
    if (state.phase === "error" && previousPhase === "recording" && this.ownerKey) {
      saveInterruptedWords(
        this.ownerKey,
        this.target?.recoverPartial?.() ?? this.snapshot.partialText,
      );
    }
    let elapsedSeconds = this.snapshot.elapsedSeconds;
    const partialText =
      state.phase === "recording" || state.phase === "transcribing"
        ? this.snapshot.partialText
        : "";
    if (state.phase !== previousPhase) {
      if (capturesAudio(previousPhase) && !capturesAudio(state.phase)) this.stopRecordingActivity();
      if (!capturesAudio(previousPhase) && capturesAudio(state.phase)) {
        if (this.audioLevels.some((level) => level !== 0)) this.setAudioLevels(SILENT_LEVELS);
        elapsedSeconds = 0;
      }
    }
    const pendingSend = this.pendingSend;
    const sendStep = pendingSend
      ? resolvePendingDictationSend({
          phase: state.phase,
          committed: pendingSend.committed,
          sameOwner: pendingSend.ownerKey === this.ownerKey,
        })
      : null;
    if (sendStep === "send" || sendStep === "clear") this.pendingSend = null;
    this.publish({
      ...this.snapshot,
      state,
      ownerKey: this.ownerKey,
      label: this.label,
      elapsedSeconds,
      partialText,
      pendingSendOwnerKey: this.pendingSend?.ownerKey ?? null,
    });
    if (sendStep === "send") pendingSend?.send();
    if (capturesAudio(state.phase) && !capturesAudio(previousPhase)) {
      this.startRecordingActivity();
    }
    if (state.phase === "recording" && previousPhase !== "recording") {
      if (this.recordingStartedAt === 0) this.recordingStartedAt = Date.now();
      this.sampleRecording();
    }
  }

  private startRecordingActivity(): void {
    this.recordingStartedAt = 0;
    this.hasCaptureSample = false;
    this.releaseKeepAwake = this.dependencies.keepAwake();
    this.sampleRecording();
    this.meteringInterval = setInterval(() => this.sampleRecording(), VOICE_METERING_INTERVAL_MS);
  }

  private stopRecordingActivity(): void {
    if (this.meteringInterval !== null) clearInterval(this.meteringInterval);
    this.meteringInterval = null;
    this.releaseKeepAwake?.();
    this.releaseKeepAwake = null;
  }

  private sampleRecording(): void {
    const phase = this.controller.currentState.phase;
    if (!capturesAudio(phase)) return;
    const sample = this.dependencies.sampleRecording();
    if (phase === "preparing" && sample === null) return;
    if (sample !== null && !this.hasCaptureSample) {
      this.hasCaptureSample = true;
      this.markStartup("firstAudioSample");
      if (this.recordingStartedAt === 0) this.recordingStartedAt = Date.now();
      this.target?.onCaptureStarted?.();
    }
    const level = normalizeVoiceInputDecibels(sample?.metering);
    if (level !== 0 || this.audioLevels.some((sample) => sample !== 0)) {
      this.setAudioLevels([...this.audioLevels.slice(1), level]);
    }
    for (const listener of this.levelListeners) listener(level);
    // The native tap can already be capturing while speech-model setup is pending.
    if (phase === "preparing") return;

    const elapsedSeconds = Math.max(
      0,
      Math.floor((sample?.durationMillis ?? Date.now() - this.recordingStartedAt) / 1_000),
    );
    if (elapsedSeconds !== this.snapshot.elapsedSeconds) {
      this.publish({ ...this.snapshot, elapsedSeconds });
    }
  }

  private setAudioLevels(levels: ReadonlyArray<number>): void {
    this.audioLevels = levels;
    this.dependencies.publishAudioLevels(levels);
  }

  private publish(snapshot: VoiceInputSnapshot): void {
    this.snapshot = snapshot;
    for (const listener of this.listeners) listener();
  }
}

function capturesAudio(phase: VoiceInputPhase): boolean {
  return phase === "preparing" || phase === "recording";
}
