import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { EnvironmentId, ScopedThreadRef } from "@t3tools/contracts";
import { claimReading, currentReadingKey, stopReading } from "./readingPlaybackStore";
export {
  claimReading,
  currentReadingKey,
  stopReading,
  useReadingKey,
  useIsReading,
  useReadingPause,
  toggleReadingPause,
} from "./readingPlaybackStore";

import type { ReadingPlayback } from "./readingVoice";
import { speakText } from "./voiceConversation";

export function readingKeyForReply(threadRef: ScopedThreadRef, itemId: string): string {
  return `${scopedThreadKey(threadRef)}:${itemId}`;
}

/** Reads `text` as the one current reading, with the environment's reading voice when set. */
export function readAloud(
  key: string,
  text: string,
  environmentId?: EnvironmentId,
  voiceName?: string,
  threadRef?: ScopedThreadRef,
): void {
  let stopSpeech: ReadingPlayback | null = null;
  const release = claimReading(
    key,
    () => stopSpeech?.(),
    (paused) => stopSpeech?.setPaused?.(paused),
    threadRef,
  );
  stopSpeech = speakText(text, release, voiceName, environmentId, release.markPlaying);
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
  readAloud(key, prose, threadRef.environmentId, undefined, threadRef);
}
