import type { EnvironmentId } from "@t3tools/contracts";

import { markdownPlainText } from "../components/chat/timelineMinimapItems";
import { getClientSettings } from "../hooks/useSettings";
import { readPrimaryEnvironmentId } from "../state/environments";
import { canReadWithCommand, speakWithReadingCommand } from "./readingVoice";
import {
  pickReplyVoice,
  readingChunks,
  utteranceChunks,
} from "@t3tools/client-runtime/personal/read-aloud";

/** Microphone levels from the capture worklet (0-1): above this the person is talking. */
export const VOICE_SPEECH_LEVEL = 0.12;
/** Below this the room is quiet again. Levels between the two keep the turn open. */
export const VOICE_SILENCE_LEVEL = 0.05;
/** Quiet this long after speech ends the person's turn. */
export const VOICE_END_OF_SPEECH_MS = 1_400;

const MAX_SPOKEN_CHARACTERS = 1_200;

/** A Markdown reply's prose, without code blocks or markup. */
export function replyProse(markdown: string): string {
  return markdownPlainText(markdown.replace(/(```|~~~)[\s\S]*?(\1|$)/g, " "));
}

/**
 * What voice mode reads aloud from a Markdown reply: its prose, cut at a sentence boundary when
 * long so the rest stays on screen.
 */
export function spokenReplyText(markdown: string, truncatedNotice: string): string {
  const prose = replyProse(markdown);
  if (prose.length <= MAX_SPOKEN_CHARACTERS) return prose;
  const head = prose.slice(0, MAX_SPOKEN_CHARACTERS);
  const sentenceEnd = Math.max(
    head.lastIndexOf(". "),
    head.lastIndexOf("? "),
    head.lastIndexOf("! "),
  );
  const cut = sentenceEnd > MAX_SPOKEN_CHARACTERS / 2 ? head.slice(0, sentenceEnd + 1) : head;
  return `${cut.trim()} ${truncatedNotice}`;
}

export function canSpeakReplies(): boolean {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof SpeechSynthesisUtterance !== "undefined"
  );
}

/**
 * Reads text with the environment's reading voice command when one is set, otherwise with the
 * voice chosen in Settings → Voice or the best installed system voice. Returns a stop function;
 * `onEnd` runs only when the text finishes or speech fails, never after a stop.
 */
export function speakText(
  text: string,
  onEnd: () => void,
  voiceName: string = getClientSettings().voiceReplyVoice,
  environmentId: EnvironmentId | null = readPrimaryEnvironmentId(),
): () => void {
  const speed = getClientSettings().voiceReadingSpeed;
  if (canSpeakReplies()) window.speechSynthesis.cancel();
  if (environmentId !== null && canReadWithCommand(environmentId)) {
    return speakWithReadingCommand({
      environmentId,
      chunks: readingChunks(text),
      speed,
      onEnd,
      fallback: (rest, onFallbackEnd) =>
        speakWithSystemVoice(rest, onFallbackEnd, voiceName, speed),
    });
  }
  return speakWithSystemVoice(text, onEnd, voiceName, speed);
}

function speakWithSystemVoice(
  text: string,
  onEnd: () => void,
  voiceName: string,
  speed: number,
): () => void {
  if (!canSpeakReplies()) {
    onEnd();
    return () => {};
  }
  const synth = window.speechSynthesis;
  // Without an explicit voice, browsers can start with a novelty voice such as Albert.
  const installed = typeof synth.getVoices === "function" ? synth.getVoices() : [];
  const voice = pickReplyVoice(installed, voiceName, navigator.language || "en-US");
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
    const utterance = new SpeechSynthesisUtterance(chunk);
    // Browsers accept 0.1 to 10.
    utterance.rate = Math.min(Math.max(speed, 0.1), 10);
    if (voice) {
      utterance.voice = voice;
      utterance.lang = voice.lang;
    }
    utterance.onend = next;
    utterance.onerror = finish;
    synth.speak(utterance);
  };
  next();
  return () => {
    stopped = true;
    synth.cancel();
  };
}
