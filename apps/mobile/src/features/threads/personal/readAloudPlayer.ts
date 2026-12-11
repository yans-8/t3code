import type { AtomRegistry } from "effect/reactivity";
import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  markdownSpeechText,
  pickReplyVoice,
  readingChunks,
  utteranceChunks,
} from "@t3tools/client-runtime/personal/read-aloud";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";

import { m } from "../../../i18n/messages";
import {
  acquireAudioSession,
  activateAudioSession,
  disposeAudioPlayer,
  pauseAudioPlayer,
  releaseAudioSession,
} from "../../../lib/audioSession";
import { serverEnvironment } from "../../../state/server";

export const READ_ALOUD_SPEEDS = [1, 1.25, 1.5, 1.75, 2] as const;

export function nextReadingSpeed(currentSpeed: number): number {
  const next = READ_ALOUD_SPEEDS.find((candidate) => candidate > currentSpeed + 0.01);
  return next ?? READ_ALOUD_SPEEDS[0];
}

export interface ReadingState {
  readonly key: string;
  readonly paused: boolean;
  readonly speed: number;
}

/**
 * Reads a reply aloud: with the host's reading voice command (Yan's Kokoro voice on the Mac)
 * when it has one, prefetching 2 chunks ahead with background playback enabled. A chunk that
 * fails hands the rest of the reply to the phone's best installed voice while keeping the
 * playback audio session active so the hardware silent switch does not mute it.
 */
interface Reading {
  readonly key: string;
  readonly stop: () => void;
  readonly togglePause: () => void;
  readonly setSpeed: (speed: number) => void;
  paused: boolean;
  speed: number;
}

let current: Reading | null = null;
let snapshot: ReadingState | null = null;
const listeners = new Set<() => void>();

const publishSnapshot = () => {
  snapshot =
    current === null ? null : { key: current.key, paused: current.paused, speed: current.speed };
  for (const listener of listeners) listener();
};

const publish = (next: Reading | null) => {
  current = next;
  publishSnapshot();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The key of the reply being read, or null. */
export function useReadingKey(): string | null {
  return useSyncExternalStore(subscribe, () => snapshot?.key ?? null);
}

/** Full global playback state for the mini-player pill, or null when idle. */
export function useReadingState(): ReadingState | null {
  return useSyncExternalStore(subscribe, () => snapshot);
}

export function stopReading(): boolean {
  const reading = current;
  if (reading === null) return false;
  publish(null);
  reading.stop();
  return true;
}

/** Stops the reading with this key, if it is still the one playing. */
export function stopReadingFor(key: string): boolean {
  return current?.key === key ? stopReading() : false;
}

export function togglePauseReading(): void {
  current?.togglePause();
}

export function cycleReadingSpeed(): number | null {
  if (current === null) return null;
  const next = nextReadingSpeed(current.speed);
  current.setSpeed(next);
  return next;
}

// Loaded on first use, so tests and screens that never read aloud skip the native module.
let speech: typeof import("expo-speech") | null = null;
async function loadSpeech() {
  if (speech === null) speech = await import("expo-speech");
  return speech;
}

interface DeviceVoiceController {
  readonly stop: () => void;
  readonly pause: () => void;
  readonly resume: () => void;
  readonly setSpeed: (speed: number) => void;
}

/** The phone's own best voice, in short utterances. */
function speakWithDeviceVoice(
  text: string,
  initialSpeed: number,
  onEnd: () => void,
): DeviceVoiceController {
  const chunks = utteranceChunks(text);
  let stopped = false;
  let paused = false;
  let speed = initialSpeed;
  let index = 0;
  let generation = 0;
  let pickedVoiceId: string | undefined;
  let voiceResolved = false;

  const finish = () => {
    if (stopped) return;
    stopped = true;
    onEnd();
  };

  const resolveVoice = async (Speech: typeof import("expo-speech")) => {
    if (voiceResolved) return pickedVoiceId;
    voiceResolved = true;
    try {
      const voices = await Speech.getAvailableVoicesAsync();
      const mapped = voices.map((voice) => ({
        name:
          voice.quality === Speech.VoiceQuality.Enhanced && !/enhanced|premium/i.test(voice.name)
            ? `${voice.name} (Enhanced)`
            : voice.name,
        lang: voice.language,
        identifier: voice.identifier,
      }));
      pickedVoiceId = pickReplyVoice(mapped, "", "en-US")?.identifier;
    } catch {
      pickedVoiceId = undefined;
    }
    return pickedVoiceId;
  };

  const speakAt = (chunkIndex: number, runGen: number) => {
    if (stopped || paused || runGen !== generation) return;
    const chunk = chunks[chunkIndex];
    if (chunk === undefined) {
      finish();
      return;
    }
    index = chunkIndex;
    void loadSpeech().then(
      async (Speech) => {
        const voice = await resolveVoice(Speech);
        if (stopped || paused || runGen !== generation) return;
        // AVSpeechUtterance's normal rate is 1; the reading speed setting runs 0.5 to 2.5.
        Speech.speak(chunk, {
          ...(voice ? { voice } : {}),
          rate: Math.min(Math.max(speed, 0.1), 2),
          onDone: () => {
            if (stopped || paused || runGen !== generation) return;
            speakAt(chunkIndex + 1, runGen);
          },
          onStopped: () => {},
          onError: () => {
            if (runGen === generation && !paused) finish();
          },
        });
      },
      () => {
        if (runGen === generation) finish();
      },
    );
  };

  speakAt(0, generation);

  return {
    stop: () => {
      stopped = true;
      generation += 1;
      if (speech !== null) void speech.stop();
    },
    pause: () => {
      if (stopped || paused) return;
      paused = true;
      if (Platform.OS === "ios" && speech !== null) {
        void speech.pause().catch(() => {
          generation += 1;
          void speech?.stop();
        });
      } else {
        generation += 1;
        if (speech !== null) void speech.stop();
      }
    },
    resume: () => {
      if (stopped || !paused) return;
      paused = false;
      if (Platform.OS === "ios" && speech !== null) {
        void speech.resume().catch(() => {
          generation += 1;
          speakAt(index, generation);
        });
      } else {
        generation += 1;
        speakAt(index, generation);
      }
    },
    setSpeed: (nextSpeed: number) => {
      speed = nextSpeed;
      if (stopped || paused) return;
      generation += 1;
      const nextGen = generation;
      if (speech !== null) {
        void speech.stop().then(() => speakAt(index, nextGen));
      }
    },
  };
}

export interface ReadAloudInput {
  readonly key: string;
  /** The reply's Markdown; its prose is what gets read. */
  readonly markdown: string;
  readonly environmentId: EnvironmentId;
  readonly registry: AtomRegistry.AtomRegistry;
  /** The host has a reading voice command this connection may run. */
  readonly withCommand: boolean;
  readonly speed: number;
  /** Called when the reading voice fails and the phone's voice takes over, once per reading. */
  readonly onFallback?: (reason: string | null) => void;
  /** Plain text to read instead of the Markdown's prose, such as a shortened reply. */
  readonly spokenText?: string;
  /** Called once when the reading finishes, fails, or is stopped. */
  readonly onEnd?: () => void;
  /**
   * Plays inside the live voice call's audio session, which is already active with playback
   * allowed, instead of taking a playback session (which would end the call's microphone).
   */
  readonly withinLiveVoiceCall?: boolean;
}

/** Reads a reply, or stops it when it is the one being read. */
export function toggleReadAloud(input: ReadAloudInput): void {
  if (current?.key === input.key) {
    stopReading();
    return;
  }
  readAloud(input);
}

interface RenderedChunk {
  readonly uri: string | null;
  readonly speed: number;
  readonly error: string | null;
}

export function readAloud(input: ReadAloudInput): void {
  stopReading();
  const text = input.spokenText ?? markdownSpeechText(input.markdown);
  if (text.length === 0) {
    input.onEnd?.();
    return;
  }

  let stopped = false;
  let ended = false;
  const notifyEnd = () => {
    if (ended) return;
    ended = true;
    input.onEnd?.();
  };
  let deviceController: DeviceVoiceController | null = null;
  let player: AudioPlayer | null = null;
  let session: ReturnType<typeof acquireAudioSession> | null = null;
  let currentChunkIndex = 0;
  let currentChunkSynthesizedSpeed = input.speed;
  let waitingToPlayIndex: number | null = null;
  const files: Array<{ delete(): void }> = [];

  const cleanUpPlayerAndFiles = () => {
    if (player !== null) {
      disposeAudioPlayer(player);
      player = null;
    }
    for (const file of files.splice(0)) {
      try {
        file.delete();
      } catch {
        // A cache file that is already gone needs nothing.
      }
    }
  };

  const releaseSession = () => {
    if (session !== null) {
      void releaseAudioSession(session).catch(() => {});
      session = null;
    }
  };

  const cleanUpAll = () => {
    cleanUpPlayerAndFiles();
    releaseSession();
  };

  const ensurePlaybackSession = async (): Promise<boolean> => {
    if (session !== null || input.withinLiveVoiceCall) return true;
    const acquired = acquireAudioSession("playback", reading.stop);
    session = acquired;
    const activated = await activateAudioSession(acquired, { backgroundPlayback: true });
    if (!activated) {
      if (session === acquired) session = null;
      return false;
    }
    return true;
  };

  const chunks = readingChunks(text);
  const requests = new Map<number, Promise<RenderedChunk>>();

  const render = (index: number): Promise<RenderedChunk> => {
    const existing = requests.get(index);
    if (existing) return existing;
    const requestedSpeed = reading.speed;
    const request = runAtomCommand(
      input.registry,
      serverEnvironment.synthesizeVoiceReading,
      {
        environmentId: input.environmentId,
        input: { text: chunks[index] ?? "", speed: requestedSpeed },
      },
      { label: "read aloud", reportFailure: false, reportDefect: false },
    ).then(async (result): Promise<RenderedChunk> => {
      if (stopped) return { uri: null, speed: requestedSpeed, error: null };
      if (result._tag !== "Success") {
        const error = isAtomCommandInterrupted(result)
          ? null
          : (errorDisplayMessage(squashAtomCommandFailure(result), m) ?? null);
        return { uri: null, speed: requestedSpeed, error };
      }
      const { File, Paths } = await import("expo-file-system");
      const extension =
        result.value.mimeType === "audio/mpeg"
          ? "mp3"
          : result.value.mimeType === "audio/mp4"
            ? "m4a"
            : "wav";
      const file = new File(Paths.cache, `t3-read-aloud-${Date.now()}-${index}.${extension}`);
      file.create();
      await file.write(result.value.audioBase64, { encoding: "base64" });
      if (stopped) {
        try {
          file.delete();
        } catch {
          // Cache file already removed.
        }
        return { uri: null, speed: requestedSpeed, error: null };
      }
      files.push(file);
      return { uri: file.uri, speed: requestedSpeed, error: null };
    });
    requests.set(index, request);
    return request;
  };

  const reading: Reading = {
    key: input.key,
    paused: false,
    speed: input.speed,
    stop: () => {
      stopped = true;
      cleanUpAll();
      deviceController?.stop();
      deviceController = null;
      notifyEnd();
    },
    togglePause: () => {
      if (stopped) return;
      if (reading.paused) {
        reading.paused = false;
        publishSnapshot();
        if (deviceController !== null) {
          deviceController.resume();
        } else if (player !== null) {
          player.play();
        } else if (waitingToPlayIndex !== null) {
          const resumeIndex = waitingToPlayIndex;
          waitingToPlayIndex = null;
          play(resumeIndex);
        }
      } else {
        reading.paused = true;
        publishSnapshot();
        if (deviceController !== null) {
          deviceController.pause();
        } else if (player !== null) {
          pauseAudioPlayer(player);
        }
      }
    },
    setSpeed: (nextSpeed: number) => {
      if (stopped) return;
      reading.speed = nextSpeed;
      publishSnapshot();
      if (deviceController !== null) {
        deviceController.setSpeed(nextSpeed);
        return;
      }
      if (player !== null) {
        const ratio = Math.min(
          2,
          Math.max(0.5, nextSpeed / Math.max(0.1, currentChunkSynthesizedSpeed)),
        );
        player.setPlaybackRate(ratio);
      }
      // Drop unplayed prefetched chunks so upcoming synthesis uses the new speed.
      for (const cachedIndex of requests.keys()) {
        if (cachedIndex > currentChunkIndex) requests.delete(cachedIndex);
      }
      if (currentChunkIndex + 1 < chunks.length) void render(currentChunkIndex + 1);
      if (currentChunkIndex + 2 < chunks.length) void render(currentChunkIndex + 2);
    },
  };

  const finish = () => {
    if (stopped) return;
    stopped = true;
    cleanUpAll();
    if (current === reading) publish(null);
    notifyEnd();
  };
  publish(reading);

  const startDeviceVoice = async (rest: string) => {
    // Keep the playback session active so the hardware silent switch does not mute fallback speech.
    await ensurePlaybackSession().catch(() => false);
    if (stopped) return;
    deviceController = speakWithDeviceVoice(rest, reading.speed, finish);
    if (reading.paused) deviceController.pause();
  };

  const fallBack = (rest: string, reason: string | null) => {
    if (stopped) return;
    cleanUpPlayerAndFiles();
    input.onFallback?.(reason);
    void startDeviceVoice(rest);
  };

  if (!input.withCommand) {
    void startDeviceVoice(text);
    return;
  }

  const play = (index: number) => {
    if (stopped) return;
    if (reading.paused) {
      waitingToPlayIndex = index;
      return;
    }
    if (index >= chunks.length) {
      finish();
      return;
    }
    currentChunkIndex = index;
    void render(index).then(
      async (rendered) => {
        if (stopped) return;
        if (rendered.uri === null) {
          fallBack(chunks.slice(index).join(" "), rendered.error);
          return;
        }
        if (index + 1 < chunks.length) void render(index + 1);
        if (index + 2 < chunks.length) void render(index + 2);
        if (!(await ensurePlaybackSession())) {
          fallBack(chunks.slice(index).join(" "), null);
          return;
        }
        if (stopped) return;
        if (reading.paused) {
          waitingToPlayIndex = index;
          return;
        }
        if (player !== null) disposeAudioPlayer(player);
        const next = createAudioPlayer(rendered.uri, { updateInterval: 50 });
        player = next;
        currentChunkSynthesizedSpeed = rendered.speed;
        if (Math.abs(reading.speed - rendered.speed) > 0.01) {
          next.setPlaybackRate(
            Math.min(2, Math.max(0.5, reading.speed / Math.max(0.1, rendered.speed))),
          );
        }
        let settled = false;
        next.addListener("playbackStatusUpdate", (status) => {
          if (settled || player !== next || !status.didJustFinish) return;
          settled = true;
          play(index + 1);
        });
        next.play();
      },
      (error: unknown) =>
        fallBack(chunks.slice(index).join(" "), error instanceof Error ? error.message : null),
    );
  };

  play(0);
}
