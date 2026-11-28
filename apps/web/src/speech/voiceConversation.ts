import { markdownPlainText } from "../components/chat/timelineMinimapItems";
import { getClientSettings } from "../hooks/useSettings";

/** Microphone levels from the capture worklet (0-1): above this the person is talking. */
export const VOICE_SPEECH_LEVEL = 0.12;
/** Below this the room is quiet again. Levels between the two keep the turn open. */
export const VOICE_SILENCE_LEVEL = 0.05;
/** Quiet this long after speech ends the person's turn. */
export const VOICE_END_OF_SPEECH_MS = 1_400;

const MAX_SPOKEN_CHARACTERS = 1_200;
const MAX_UTTERANCE_CHARACTERS = 220;

/**
 * What voice mode reads aloud from a Markdown reply: prose only, without code blocks, cut at a
 * sentence boundary when long so the rest stays on screen.
 */
export function spokenReplyText(markdown: string, truncatedNotice: string): string {
  const prose = markdownPlainText(markdown.replace(/(```|~~~)[\s\S]*?(\1|$)/g, " "));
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

/** Short utterances: some system voices stop speaking partway through one long utterance. */
export function utteranceChunks(text: string): string[] {
  const sentences = text.match(/[^.!?]+(?:[.!?]+|$)/g) ?? [];
  const chunks: string[] = [];
  let current = "";
  for (const raw of sentences) {
    const sentence = raw.trim();
    if (!sentence) continue;
    if (current && current.length + sentence.length + 1 > MAX_UTTERANCE_CHARACTERS) {
      chunks.push(current);
      current = "";
    }
    if (sentence.length <= MAX_UTTERANCE_CHARACTERS) {
      current = current ? `${current} ${sentence}` : sentence;
      continue;
    }
    for (let start = 0; start < sentence.length; start += MAX_UTTERANCE_CHARACTERS) {
      chunks.push(sentence.slice(start, start + MAX_UTTERANCE_CHARACTERS));
    }
  }
  if (current) chunks.push(current);
  return chunks;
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
 * Reads text with the voice chosen in Settings → Voice, or the best installed system voice.
 * Speech stays on this device and costs nothing. Returns a stop function; `onEnd` runs only
 * when the text finishes or speech fails, never after a stop.
 */
export function speakText(
  text: string,
  onEnd: () => void,
  voiceName: string = getClientSettings().voiceReplyVoice,
): () => void {
  const synth = window.speechSynthesis;
  synth.cancel();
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
