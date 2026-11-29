/**
 * Read aloud: how a reply is cut into pieces for the host's reading voice command (the first
 * sentence alone so speech starts at once, then up to 300 characters) and for a system voice,
 * and which installed system voice reads best.
 */
const MAX_UTTERANCE_CHARACTERS = 220;
const MAX_READING_CHUNK_CHARACTERS = 300;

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

/**
 * A Markdown reply's prose for speech, without code blocks, tables' pipes, links' targets or
 * markup. Clients with a Markdown tree can read its text instead; this one works on the string.
 */
export function markdownSpeechText(markdown: string): string {
  return markdown
    .replace(/\r\n?/g, "\n")
    .replace(/(^|\n)[ \t]*(```|~~~)[\s\S]*?(?:\n[ \t]*\2[^\n]*|$)/g, "$1 ")
    .replace(/<[^>\n]+>/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/^[ \t]*\|?[ \t:-]*-{3,}[ \t:|-]*$/gm, " ")
    .replace(/\|/g, " ")
    .replace(/^[ \t]{0,3}(?:#{1,6}[ \t]+|>[ \t]?|[-*+][ \t]+|\d+[.)][ \t]+)/gm, "")
    .replace(/(\*\*|__|~~)(.+?)\1/g, "$2")
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,;:!?]|$)/g, "$1$2")
    .replace(/\s+/g, " ")
    .trim();
}
