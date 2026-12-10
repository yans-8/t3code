import type { OrchestrationV2AwaitingReplyPreview } from "@t3tools/contracts";

const MAX_QUESTION_LENGTH = 280;
const MAX_ANSWER_LABEL_LENGTH = 120;
const MAX_ANSWERS = 4;
const MAX_YES_LABEL_LENGTH = 40;
const MAX_CHOICE_LABEL_LENGTH = 28;

const FENCED_BLOCK = /```[\s\S]*?(?:```|$)/g;
const LIST_MARKER = /^\s*(?:[-*+]\s+|\d{1,2}[.)]\s+|[A-D][.)]\s+|>\s*|#{1,6}\s+)/;

const EMAIL_CARD = /```email\b/i;
const WH_QUESTION = /^(?:what|which|where|when|who|whom|whose|how|why)\b/;
const EXPLICIT_ASK =
  /\b(?:should i|do you want|want me to|shall i|ok to|okay to|would you like me to)\b/;
const ASK_X = /(?:want me to|should i|shall i|ok to|okay to|would you like me to)\s+([^?.!\n]+)/g;
const CHOICE_FRAME =
  /^(?:(?:so|and|ok|okay)[, ]+)?(?:should i|shall i|do you want me to|do you want to|would you like me to|would you like to|want me to|do you prefer|would you prefer|which (?:one )?(?:do you prefer|would you like|should i|do you want)|prefer)[,:]?\s+/;
const OPTION_PICK =
  /^(?:which (?:one|option|of (?:these|the))\b[^?\n]*\?|(?:please )?(?:pick|choose|select) (?:one|an option)\b|(?:please )?reply with (?:a (?:number|letter)|(?:the )?option (?:number|letter)|[1A]\s*(?:,|or)\s*[2B])\b)/i;
const PLAN =
  /\b(?:here'?s (?:the|my|a) (?:plan|proposal)|the plan is|my plan|proposed plan|next,? i'?ll|next i will|i can [^.\n]{0,160}if you(?:'d)? (?:like|want|prefer)|if you(?:'d)? (?:like|want|prefer),? i (?:can|could|will|'ll)|i'?ll (?:go ahead|proceed|start)|ready to (?:proceed|start|go)|say the word|just say (?:go|the word))\b/;
const OPTION_LINES = [
  /^\s*(?:[-*]\s+)?\**(?:option\s+)?(\d{1,2})\**\s*[.):\u2014\u2013-]\**\s+(\S.*)/i,
  /^\s*(?:[-*]\s+)?\**(?:option\s+([A-D])|([A-D]))\**\s*[.):\u2014\u2013-]\**\s+(\S.*)/,
] as const;

const normalizeReply = (text: string) =>
  text
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

const lastSentence = (paragraph: string) => {
  const sentences = paragraph.replace(/[\s*_"')\]\u201d]+$/u, "").split(/(?<=[.!?])\s+/);
  return sentences[sentences.length - 1] ?? "";
};

const trailingQuestion = (sentence: string) =>
  sentence.replace(/[\s*_"')\]\u201d]+$/u, "").endsWith("?");

const isMostlyLatin = (text: string) => {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return false;
  const latin = text.match(/\p{Script=Latin}/gu) ?? [];
  return latin.length / letters.length >= 0.5;
};

const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

const clip = (text: string, maxLength: number) =>
  text.length <= maxLength ? text : `${text.slice(0, maxLength - 1).trimEnd()}\u2026`;

function plainMarkdown(line: string): string {
  return line
    .replace(LIST_MARKER, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|\*|`)/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function extractQuestionText(replyText: string): string | null {
  const paragraphs = replyText
    .replace(FENCED_BLOCK, "\n\n")
    .split(/\n\s*\n/)
    .map((paragraph) =>
      paragraph
        .split("\n")
        .map(plainMarkdown)
        .filter((line) => line.length > 0 && !/^[-|:\s]+$/.test(line))
        .join(" "),
    )
    .filter((paragraph) => /\p{L}/u.test(paragraph));
  for (let index = paragraphs.length - 1; index >= 0; index -= 1) {
    const sentences = paragraphs[index]!.split(/(?<=[.!?])\s+/);
    for (let at = sentences.length - 1; at >= 0; at -= 1) {
      const sentence = sentences[at]!.replace(/[\s"')\]\u201d]+$/u, "");
      if (sentence.endsWith("?")) return clip(sentences[at]!.trim(), MAX_QUESTION_LENGTH);
    }
  }
  const last = paragraphs[paragraphs.length - 1];
  return last === undefined ? null : clip(last, MAX_QUESTION_LENGTH);
}

function choicesFrom(sentence: string): ReadonlyArray<string> | null {
  const body = sentence
    .replace(/\?[\s*_"')\]\u201d]*$/u, "")
    .replace(/^.*:\s+/, "")
    .trim();
  const stripped = body.replace(CHOICE_FRAME, "");
  if (!/\bor\b/.test(stripped)) return null;
  const parts = stripped
    .split(/,\s*or\s+|\s+or\s+|,\s*/)
    .map((part) => part.trim().replace(/[*_`"']+/g, ""))
    .filter((part) => part.length > 0);
  if (parts.length < 2 || parts.length > 3) return [];
  if (parts.some((part) => part.length > MAX_CHOICE_LABEL_LENGTH || part.split(/\s+/).length > 4)) {
    return [];
  }
  return parts.map(capitalize);
}

function yesLabel(sentence: string): string {
  let x: string | null = null;
  for (const match of sentence.matchAll(ASK_X)) x = match[1] ?? null;
  if (x === null) return "Yes";
  const clean = x
    .trim()
    .replace(/^go ahead and\s+/, "")
    .replace(/[*_]+/g, "");
  if (
    clean.length === 0 ||
    /^(?:go ahead|proceed|continue|do (?:it|that|this))\b/.test(clean) ||
    /\b(?:you|your|yours|i|me|my|we|our|or)\b/.test(clean)
  ) {
    return "Yes";
  }
  const label = `Yes, ${clean}`;
  return label.length <= MAX_YES_LABEL_LENGTH ? label : "Yes";
}

function optionChips(text: string): ReadonlyArray<string> | null {
  const lines = text.split("\n");
  let choices: Array<{ id: string; text: string }> = [];
  let lastIndex = -1;
  lines.forEach((line, index) => {
    const numbered = OPTION_LINES[0].exec(line);
    const lettered = numbered === null ? OPTION_LINES[1].exec(line) : null;
    const id = numbered?.[1] ?? lettered?.[1] ?? lettered?.[2];
    const body = numbered?.[2] ?? lettered?.[3];
    if (id === undefined || body === undefined) return;
    if (id === "1" || id === "A") choices = [];
    choices.push({ id, text: body.replace(/\*\*([^*]+)\*\*/g, "$1").trim() });
    lastIndex = index;
  });
  const ids = choices[0]?.id === "1" ? ["1", "2", "3", "4"] : ["A", "B", "C", "D"];
  if (
    choices.length < 2 ||
    choices.length > MAX_ANSWERS ||
    !choices.every(({ id, text }, index) => id === ids[index] && /\p{L}/u.test(text))
  ) {
    return null;
  }
  const tail = lines
    .slice(lastIndex + 1)
    .join("\n")
    .trim()
    .replace(/^\*+/, "");
  if (!OPTION_PICK.test(tail)) return null;
  const labels = choices.map(({ text }) => clip(capitalize(text), MAX_ANSWER_LABEL_LENGTH));
  return new Set(labels.map(normalizeReply)).size === labels.length ? labels : null;
}

function extractAnswers(replyText: string): ReadonlyArray<string> {
  const text = replyText.replace(/[‘’]/g, "'");
  if (EMAIL_CARD.test(text)) return [];
  const lower = text.toLowerCase();
  const paragraphs = lower.trim().split(/\n\s*\n/);
  const finalParagraph = paragraphs[paragraphs.length - 1] ?? "";
  const sentence = lastSentence(finalParagraph);
  const latin = isMostlyLatin(text);

  const options = latin ? optionChips(text) : null;
  if (options) return options;

  const asks =
    latin &&
    (trailingQuestion(finalParagraph) || EXPLICIT_ASK.test(finalParagraph)) &&
    !WH_QUESTION.test(sentence.trim());
  const rawChips: Array<string> = [];
  if (asks) {
    const choices = choicesFrom(sentence);
    if (choices === null) rawChips.push(yesLabel(sentence), "No");
    else rawChips.push(...choices);
  } else if (latin && PLAN.test(lower.slice(-800))) {
    rawChips.push("Go");
  }

  const taken = new Set<string>();
  const result: Array<string> = [];
  for (const chip of rawChips) {
    const key = normalizeReply(chip);
    if (taken.has(key)) continue;
    taken.add(key);
    result.push(clip(chip, MAX_ANSWER_LABEL_LENGTH));
  }
  return result.slice(0, MAX_ANSWERS);
}

/**
 * Extracts a bounded question + answer-button preview from a final assistant reply for thread
 * shells that are currently awaiting a user reply. Mirrors client-runtime's Needs You parser.
 */
export function extractAwaitingReplyPreview(
  replyText: string | null,
): OrchestrationV2AwaitingReplyPreview | null {
  if (replyText === null || replyText.trim().length === 0) return null;
  const question = extractQuestionText(replyText);
  const answers = extractAnswers(replyText);
  if (question === null && answers.length === 0) return null;
  return {
    question,
    answers,
  };
}
