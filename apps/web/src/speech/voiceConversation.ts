import { markdownPlainText } from "../components/chat/timelineMinimapItems";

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

export function canSpeakReplies(): boolean {
  return (
    typeof window !== "undefined" &&
    "speechSynthesis" in window &&
    typeof SpeechSynthesisUtterance !== "undefined"
  );
}

/**
 * Reads text with the system voice (on macOS the voice chosen in Spoken Content settings).
 * Speech stays on this device and costs nothing. Returns a stop function; `onEnd` runs only
 * when the text finishes or speech fails, never after a stop.
 */
export function speakText(text: string, onEnd: () => void): () => void {
  const synth = window.speechSynthesis;
  synth.cancel();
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
