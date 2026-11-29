import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";

import { speakText } from "./voiceConversation";

/** The person stopped the reading, or another reading took its place. */
export type ReadingStopReason = "stopped" | "replaced";

interface Reading {
  readonly key: string;
  readonly stop: (reason: ReadingStopReason) => void;
}

const useReadingStore = create<{ readonly reading: Reading | null }>(() => ({ reading: null }));

/**
 * Makes `key` the one reading that plays, stopping the one before it. Returns a release to call
 * when the reading ends on its own; it does nothing once the reading was stopped or replaced.
 */
export function claimReading(key: string, stop: (reason: ReadingStopReason) => void): () => void {
  const previous = useReadingStore.getState().reading;
  const reading: Reading = { key, stop };
  useReadingStore.setState({ reading });
  previous?.stop("replaced");
  return () => {
    if (useReadingStore.getState().reading === reading) useReadingStore.setState({ reading: null });
  };
}

/** Stops whatever is being read; false when nothing was. */
export function stopReading(): boolean {
  const { reading } = useReadingStore.getState();
  if (reading === null) return false;
  useReadingStore.setState({ reading: null });
  reading.stop("stopped");
  return true;
}

export function currentReadingKey(): string | null {
  return useReadingStore.getState().reading?.key ?? null;
}

export function useReadingKey(): string | null {
  return useReadingStore((state) => state.reading?.key ?? null);
}

export function useIsReading(key: string | null): boolean {
  return useReadingStore((state) => key !== null && state.reading?.key === key);
}

export function readingKeyForReply(threadRef: ScopedThreadRef, itemId: string): string {
  return `${scopedThreadKey(threadRef)}:${itemId}`;
}

/** Reads `text` as the one current reading, with the environment's reading voice when set. */
export function readAloud(
  key: string,
  text: string,
  environmentId?: EnvironmentId,
  voiceName?: string,
): void {
  let stopSpeech: (() => void) | null = null;
  const release = claimReading(key, () => stopSpeech?.());
  stopSpeech = speakText(text, release, voiceName, environmentId);
}

/** Reads a reply aloud, or stops it when it is the one being read. */
export function toggleReadingReply(
  threadRef: ScopedThreadRef,
  itemId: string,
  prose: string,
): void {
  const key = readingKeyForReply(threadRef, itemId);
  if (currentReadingKey() === key) {
    stopReading();
    return;
  }
  readAloud(key, prose, threadRef.environmentId);
}
