import type { AtomRegistry } from "effect/reactivity";
import {
  markdownSpeechText,
  readingChunks,
  utteranceChunks,
} from "@t3tools/client-runtime/personal/read-aloud";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { createAudioPlayer, type AudioPlayer } from "expo-audio";
import { useSyncExternalStore } from "react";

import {
  acquireAudioSession,
  activateAudioSession,
  disposeAudioPlayer,
  releaseAudioSession,
} from "../../../lib/audioSession";
import { serverEnvironment } from "../../../state/server";

/**
 * Reads a reply aloud: with the host's reading voice command (Yan's Kokoro voice on the Mac)
 * when it has one, the first sentence alone so speech starts at once and then up to 300
 * characters a chunk, rendering the next chunk while one plays. A chunk that fails hands the
 * rest of the reply to the phone's own voice. One reading plays at a time.
 */
interface Reading {
  readonly key: string;
  readonly stop: () => void;
}

let current: Reading | null = null;
const listeners = new Set<() => void>();
const publish = (next: Reading | null) => {
  current = next;
  for (const listener of listeners) listener();
};
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** The key of the reply being read, or null. */
export function useReadingKey(): string | null {
  return useSyncExternalStore(subscribe, () => current?.key ?? null);
}

export function stopReading(): boolean {
  const reading = current;
  if (reading === null) return false;
  publish(null);
  reading.stop();
  return true;
}

// Loaded on first use, so tests and screens that never read aloud skip the native module.
let speech: typeof import("expo-speech") | null = null;
async function loadSpeech() {
  if (speech === null) speech = await import("expo-speech");
  return speech;
}

/** The phone's own voice, in short utterances. Returns a stop; `onEnd` runs once at the end. */
function speakWithDeviceVoice(text: string, speed: number, onEnd: () => void): () => void {
  const chunks = utteranceChunks(text);
  let stopped = false;
  let index = 0;
  const finish = () => {
    if (stopped) return;
    stopped = true;
    onEnd();
  };
  const next = () => {
    if (stopped) return;
    const chunk = chunks[index++];
    if (chunk === undefined) {
      finish();
      return;
    }
    void loadSpeech().then(
      (Speech) => {
        if (stopped) return;
        // AVSpeechUtterance's normal rate is 1; the reading speed setting runs 0.5 to 2.5.
        Speech.speak(chunk, {
          rate: Math.min(Math.max(speed, 0.1), 2),
          onDone: next,
          onStopped: () => {},
          onError: finish,
        });
      },
      () => finish(),
    );
  };
  next();
  return () => {
    stopped = true;
    if (speech !== null) void speech.stop();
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
}

/** Reads a reply, or stops it when it is the one being read. */
export function toggleReadAloud(input: ReadAloudInput): void {
  if (current?.key === input.key) {
    stopReading();
    return;
  }
  readAloud(input);
}

export function readAloud(input: ReadAloudInput): void {
  stopReading();
  const text = markdownSpeechText(input.markdown);
  if (text.length === 0) return;
  let stopped = false;
  let stopDevice: (() => void) | null = null;
  let player: AudioPlayer | null = null;
  let session: ReturnType<typeof acquireAudioSession> | null = null;
  const files: Array<{ delete(): void }> = [];

  const cleanUp = () => {
    if (player !== null) {
      disposeAudioPlayer(player);
      player = null;
    }
    if (session !== null) {
      void releaseAudioSession(session).catch(() => {});
      session = null;
    }
    for (const file of files.splice(0)) {
      try {
        file.delete();
      } catch {
        // A cache file that is already gone needs nothing.
      }
    }
  };
  const reading: Reading = {
    key: input.key,
    stop: () => {
      stopped = true;
      cleanUp();
      stopDevice?.();
    },
  };
  const finish = () => {
    if (stopped) return;
    stopped = true;
    cleanUp();
    if (current === reading) publish(null);
  };
  publish(reading);

  const fallBack = (rest: string, reason: string | null) => {
    if (stopped) return;
    cleanUp();
    input.onFallback?.(reason);
    stopDevice = speakWithDeviceVoice(rest, input.speed, finish);
  };

  if (!input.withCommand) {
    stopDevice = speakWithDeviceVoice(text, input.speed, finish);
    return;
  }

  const chunks = readingChunks(text);
  const requests = new Map<number, Promise<string | null>>();
  const render = (index: number): Promise<string | null> => {
    const existing = requests.get(index);
    if (existing) return existing;
    const request = runAtomCommand(
      input.registry,
      serverEnvironment.synthesizeVoiceReading,
      {
        environmentId: input.environmentId,
        input: { text: chunks[index] ?? "", speed: input.speed },
      },
      { label: "read aloud", reportFailure: false, reportDefect: false },
    ).then(async (result) => {
      if (stopped || result._tag !== "Success") return null;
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
      files.push(file);
      return stopped ? null : file.uri;
    });
    requests.set(index, request);
    return request;
  };

  const play = (index: number) => {
    if (stopped) return;
    if (index >= chunks.length) {
      finish();
      return;
    }
    void render(index).then(
      async (uri) => {
        if (stopped) return;
        if (uri === null) {
          fallBack(chunks.slice(index).join(" "), null);
          return;
        }
        if (index + 1 < chunks.length) void render(index + 1);
        if (session === null) {
          session = acquireAudioSession("playback", reading.stop);
          if (!(await activateAudioSession(session))) {
            fallBack(chunks.slice(index).join(" "), null);
            return;
          }
        }
        if (stopped) return;
        if (player !== null) disposeAudioPlayer(player);
        const next = createAudioPlayer(uri, { updateInterval: 250 });
        player = next;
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
