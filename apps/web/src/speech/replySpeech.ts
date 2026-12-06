import type { EnvironmentId } from "@t3tools/contracts";

/**
 * Speaking replies aloud: their prose, the system voice or the reading voice command, and how text
 * is chunked for each. Read aloud and live voice use it.
 */

import { markdownPlainText } from "../components/chat/timelineMinimapItems";
import { getClientSettings } from "../hooks/useSettings";
import { readPrimaryEnvironmentId } from "../state/environments";
import { type ReadingPlayback, canReadWithCommand, speakWithReadingCommand } from "./readingVoice";

const MAX_UTTERANCE_CHARACTERS = 220;
const MAX_READING_CHUNK_CHARACTERS = 300;

/** A Markdown reply's prose, without code blocks or markup. */
export function replyProse(markdown: string): string {
  return markdownPlainText(markdown.replace(/(```|~~~)[\s\S]*?(\1|$)/g, " "));
}

/** Splits at the last space before `limit` so a long run without punctuation keeps its words. */
function splitLongSentence(sentence: string, limit: number): string[] {
  const parts: string[] = [];
  let rest = sentence;
  while (rest.length > limit) {
    const space = rest.lastIndexOf(" ", limit);
    const cut = space > limit / 2 ? space : limit;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

/** Whole sentences packed up to `limit`; with `firstSentenceAlone`, the first chunk is one sentence. */
function packSentences(text: string, limit: number, firstSentenceAlone = false): string[] {
  const sentences = text.match(/[^.!?]+(?:[.!?]+|$)/g) ?? [];
  const chunks: string[] = [];
  let current = "";
  for (const raw of sentences) {
    const sentence = raw.trim();
    if (!sentence) continue;
    if (current && current.length + sentence.length + 1 > limit) {
      chunks.push(current);
      current = "";
    }
    if (sentence.length > limit) {
      chunks.push(...splitLongSentence(sentence, limit));
      continue;
    }
    current = current ? `${current} ${sentence}` : sentence;
    if (firstSentenceAlone && chunks.length === 0) {
      chunks.push(current);
      current = "";
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

/** Short utterances: some system voices stop speaking partway through one long utterance. */
export function utteranceChunks(text: string): string[] {
  return packSentences(text, MAX_UTTERANCE_CHARACTERS);
}

/**
 * Chunks for the reading voice command: the first sentence alone so speech starts quickly, then
 * longer runs of sentences, which a neural voice reads more naturally than one at a time.
 */
export function readingChunks(text: string): string[] {
  return packSentences(text, MAX_READING_CHUNK_CHARACTERS, true);
}

/** Apple's novelty and effect voices, never a sensible pick for reading replies. */
const NOVELTY_VOICES = new Set([
  "Albert",
  "Bad News",
  "Bahh",
  "Bells",
  "Boing",
  "Bubbles",
  "Cellos",
  "Fred",
  "Good News",
  "Jester",
  "Junior",
  "Organ",
  "Superstar",
  "Ralph",
  "Trinoids",
  "Whisper",
  "Wobble",
  "Zarvox",
]);
/** Natural-sounding Apple voices, best first, used when no Premium or Enhanced voice is installed. */
const NATURAL_VOICES = [
  "Ava",
  "Zoe",
  "Evan",
  "Nathan",
  "Allison",
  "Samantha",
  "Susan",
  "Tom",
  "Alex",
  "Daniel",
  "Karen",
  "Moira",
  "Tessa",
  "Serena",
  "Kate",
  "Oliver",
];

type VoiceLike = Pick<SpeechSynthesisVoice, "name" | "lang">;

/** The voice's name without Apple's "(English (US))" or "(Premium)" suffix. */
function voiceBaseName(voice: VoiceLike): string {
  return voice.name.replace(/\s*\(.*$/, "").trim();
}

/** Higher is better: Premium, then Enhanced, then known natural voices, then the rest; novelty last. */
export function voiceRank(voice: VoiceLike, language: string): number {
  const base = voiceBaseName(voice);
  if (NOVELTY_VOICES.has(base)) return -1;
  const sameLanguage = voice.lang.toLowerCase().startsWith(language.toLowerCase().slice(0, 2));
  let rank = sameLanguage ? 1000 : 0;
  if (/premium/i.test(voice.name)) rank += 500;
  else if (/enhanced/i.test(voice.name)) rank += 300;
  const natural = NATURAL_VOICES.indexOf(base);
  if (natural >= 0) rank += 200 - natural;
  if (voice.lang.toLowerCase() === language.toLowerCase()) rank += 50;
  return rank;
}

/** The chosen voice when it is installed, otherwise the best installed voice for the language. */
export function pickReplyVoice<T extends VoiceLike>(
  voices: readonly T[],
  preferredName: string,
  language: string,
): T | null {
  if (preferredName) {
    const preferred = voices.find((voice) => voice.name === preferredName);
    if (preferred) return preferred;
  }
  let best: T | null = null;
  let bestRank = -1;
  for (const voice of voices) {
    const rank = voiceRank(voice, language);
    if (rank > bestRank) {
      best = voice;
      bestRank = rank;
    }
  }
  return best;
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
  onStart?: () => void,
): ReadingPlayback {
  const speed = getClientSettings().voiceReadingSpeed;
  if (canSpeakReplies()) window.speechSynthesis.cancel();
  if (environmentId !== null && canReadWithCommand(environmentId)) {
    return speakWithReadingCommand({
      environmentId,
      chunks: readingChunks(text),
      speed,
      onEnd,
      onStart,
      fallback: (rest, onFallbackEnd) =>
        speakWithSystemVoice(rest, onFallbackEnd, voiceName, speed, onStart),
    });
  }
  return speakWithSystemVoice(text, onEnd, voiceName, speed, onStart);
}

function speakWithSystemVoice(
  text: string,
  onEnd: () => void,
  voiceName: string,
  startSpeed: number,
  onStart?: () => void,
): ReadingPlayback {
  let speed = startSpeed;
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
    if (onStart !== undefined)
      utterance.onstart = () => {
        if (!stopped) onStart();
      };
    synth.speak(utterance);
  };
  next();
  return Object.assign(
    () => {
      stopped = true;
      synth.cancel();
      if (synth.paused) synth.resume();
    },
    {
      setPaused: (paused: boolean) => {
        if (!stopped) {
          if (paused) synth.pause();
          else synth.resume();
        }
      },
      // The system voice takes its rate per utterance: the change applies from the next chunk.
      setSpeed: (value: number) => {
        speed = value;
      },
    },
  );
}
