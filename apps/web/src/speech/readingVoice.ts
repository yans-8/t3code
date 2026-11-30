import { AuthOrchestrationOperateScope, type EnvironmentId } from "@t3tools/contracts";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { msg } from "gt-react";

import { toastManager } from "../components/ui/toast";
import { m } from "../i18n/messages";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { readEnvironment } from "../state/environments";
import { serverEnvironment } from "../state/server";
import { readEnvironmentScope } from "../state/session";

export type ReadingPlayback = (() => void) & { setPaused?: (paused: boolean) => void };

let warnedFallback = false;

/** The host has a reading voice command and this client may run it. */
export function canReadWithCommand(environmentId: EnvironmentId): boolean {
  const config = readEnvironment(environmentId)?.serverConfig;
  return (
    config?.environment.capabilities.voiceReading === true &&
    config.settings.voiceReadingCommand !== "" &&
    readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
  );
}

/** Warm the configured reader while the user speaks, so its first reply starts sooner. */
export function warmReadingCommand(environmentId: EnvironmentId, speed: number): void {
  if (!canReadWithCommand(environmentId)) return;
  void runAtomCommand(
    appAtomRegistry,
    serverEnvironment.synthesizeVoiceReading,
    {
      environmentId,
      // oxlint-disable-next-line t3code/no-untranslated-copy -- internal warmup audio is discarded
      input: { text: "Ready.", speed },
    },
    { reportFailure: false },
  );
}

function audioUrl(audioBase64: string, mimeType: string): string {
  const binary = atob(audioBase64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return URL.createObjectURL(new Blob([bytes], { type: mimeType }));
}

/**
 * Plays each chunk as the host's reading voice command renders it, rendering the next chunk while
 * the current one plays. When a chunk fails, `fallback` reads the rest with the system voice.
 * Same contract as `speakText`: `onEnd` runs on finish or failure, never after the returned stop.
 */
export function speakWithReadingCommand(input: {
  readonly environmentId: EnvironmentId;
  readonly chunks: readonly string[];
  readonly speed: number;
  readonly onStart?: (() => void) | undefined;
  readonly onEnd: () => void;
  readonly fallback: (text: string, onEnd: () => void) => ReadingPlayback;
}): ReadingPlayback {
  const { chunks } = input;
  let stopped = false;
  let audio: HTMLAudioElement | null = null;
  let stopFallback: ReadingPlayback | null = null;
  let paused = false;
  let pendingFallback: number | null = null;
  const urls = new Set<string>();
  const requests = new Map<number, Promise<string | null>>();

  const release = () => {
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.onplaying = null;
      audio.pause();
      audio = null;
    }
    for (const url of urls) URL.revokeObjectURL(url);
    urls.clear();
  };

  const finish = () => {
    if (stopped) return;
    stopped = true;
    release();
    input.onEnd();
  };

  const render = (index: number): Promise<string | null> => {
    const existing = requests.get(index);
    if (existing) return existing;
    const request = runAtomCommand(
      appAtomRegistry,
      serverEnvironment.synthesizeVoiceReading,
      {
        environmentId: input.environmentId,
        input: { text: chunks[index] ?? "", speed: input.speed },
      },
      { reportFailure: false },
    ).then((result) => {
      if (stopped) return null;
      if (result._tag === "Success") {
        const url = audioUrl(result.value.audioBase64, result.value.mimeType);
        urls.add(url);
        return url;
      }
      const reason = isAtomCommandInterrupted(result)
        ? null
        : thrownErrorMessage(squashAtomCommandFailure(result), m);
      console.warn("Reading voice command failed; using the system voice.", reason);
      if (!warnedFallback) {
        warnedFallback = true;
        toastManager.add({
          type: "warning",
          title: m(msg("Reading with the system voice")),
          description: reason ?? m(msg("The reading voice command did not return audio.")),
        });
      }
      return null;
    });
    requests.set(index, request);
    return request;
  };

  const fallBack = (index: number) => {
    if (stopped) return;
    release();
    if (paused) {
      pendingFallback = index;
      return;
    }
    stopFallback = input.fallback(chunks.slice(index).join(" "), finish);
  };

  const play = (index: number) => {
    if (stopped) return;
    if (index >= chunks.length) {
      finish();
      return;
    }
    void render(index).then((url) => {
      if (stopped) return;
      if (url === null) {
        fallBack(index);
        return;
      }
      if (index + 1 < chunks.length) void render(index + 1);
      const element = new Audio(url);
      audio = element;
      let settled = false;
      const settle = (next: () => void) => {
        if (settled || audio !== element) return;
        settled = true;
        URL.revokeObjectURL(url);
        urls.delete(url);
        audio = null;
        next();
      };
      element.onended = () => settle(() => play(index + 1));
      element.onerror = () => settle(() => fallBack(index));
      if (input.onStart !== undefined) {
        element.onplaying = () => {
          if (audio === element && !stopped) input.onStart?.();
        };
      }
      if (!paused)
        void element.play().catch(() => {
          if (!paused) settle(() => fallBack(index));
        });
    });
  };

  play(0);
  return Object.assign(
    () => {
      stopped = true;
      release();
      stopFallback?.();
      stopFallback = null;
    },
    {
      setPaused: (value: boolean) => {
        if (stopped || paused === value) return;
        paused = value;
        if (stopFallback) stopFallback.setPaused?.(value);
        else if (!value && pendingFallback !== null) {
          const index = pendingFallback;
          pendingFallback = null;
          fallBack(index);
        } else if (audio) {
          const element = audio;
          if (value) element.pause();
          else
            void element.play().catch(() => {
              if (!paused && audio === element) element.dispatchEvent(new Event("error"));
            });
        }
      },
    },
  );
}
