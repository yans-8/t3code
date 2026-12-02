import type { OrchestrationV2ProjectedTurnItem, RunId } from "@t3tools/contracts";

import type { TimelineEntry } from "../../session-logic";

const FIXED_QUICK_REPLIES = ["Go", "Status"] as const;
const YES_LABEL = ["Yes", "Yes, "] as const;
export const AUTO_CONTINUE_DELAY_SECONDS = 15;
export const MAX_AUTO_CONTINUE_CHAIN = 5;
export const QUICK_REPLY_LONG_PRESS_MS = 500;

const normalizeReply = (text: string) =>
  text
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** The predicted prompt first, then the fixed replies it does not already cover. */
export function quickReplyPrompts(suggestion: string | null): ReadonlyArray<string> {
  const predicted = suggestion?.trim() ?? "";
  if (predicted.length === 0) return FIXED_QUICK_REPLIES;
  const key = normalizeReply(predicted);
  return [predicted, ...FIXED_QUICK_REPLIES.filter((reply) => normalizeReply(reply) !== key)];
}

export interface QuickReplyThreadState {
  readonly running: boolean;
  readonly queuedRuns: number;
  readonly backgroundTasks: number;
  readonly pendingRequest: boolean;
}

export type QuickRepliesFallback = "none" | "classic";

const QUICK_REPLY_SEND_TEXT: Readonly<Record<string, string>> = { Next: "What's next?" };
const MAX_CONTEXTUAL_CHIPS = 4;
const MAX_YES_LABEL_LENGTH = 40;
const MAX_CHOICE_LABEL_LENGTH = 28;

/** What a chip sends when it is tapped; most chips send their own label. */
export const quickReplySendText = (label: string) => QUICK_REPLY_SEND_TEXT[label] ?? label;

/** The text Tab inserts from visible quick replies when no provider suggestion is active. */
export function quickReplyTabText(input: {
  readonly enabled: boolean;
  readonly ready: boolean;
  readonly autoContinueActive: boolean;
  readonly dismissed: boolean;
  readonly replies: ReadonlyArray<string>;
}): string | null {
  if (!input.enabled || !input.ready || input.autoContinueActive || input.dismissed) return null;
  const first = input.replies[0];
  return first === undefined ? null : quickReplySendText(first);
}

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
const DONE_LEAD =
  /^\W*(?:done|complete|completed|finished|all set|shipped|fixed|merged|pushed|deployed)\b/;
const DONE_BODY =
  /\b(?:i(?:'ve| have)? (?:fixed|updated|added|implemented|removed|created|finished|completed|merged|pushed|deployed|refactored|renamed|wired|verified|ran|built|wrote|changed)|(?:is|are|now) (?:done|complete|live|fixed|passing|working|merged|deployed)|(?:tests?|checks?|build|typecheck|lint) (?:pass(?:es|ed)?|(?:is|are) (?:green|passing))|all (?:\d+ )?tests? pass(?:ed)?|verified)\b/;
const WAITING =
  /\b(?:waiting (?:on|for)|i'?ll (?:wait|check back)|still (?:running|in progress)|in progress|running in (?:the )?background|background (?:task|job|process)|ci (?:is|still) (?:running|pending)|will notify|monitoring)\b/;
const OPTION_LINES = [
  /^\s*(?:[-*]\s+)?\**(?:option\s+)?(\d{1,2})\**\s*[.):\u2014\u2013-]\**\s+(\S.*)/i,
  /^\s*(?:[-*]\s+)?\**(?:option\s+([A-D])|([A-D]))\**\s*[.):\u2014\u2013-]\**\s+(\S.*)/,
] as const;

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
  if (parts.some((part) => part.length > MAX_CHOICE_LABEL_LENGTH || part.split(/\s+/).length > 4))
    return [];
  return parts.map(capitalize);
}

function yesLabel(sentence: string): string {
  let x: string | null = null;
  for (const match of sentence.matchAll(ASK_X)) x = match[1] ?? null;
  if (x === null) return YES_LABEL[0];
  const clean = x
    .trim()
    .replace(/^go ahead and\s+/, "")
    .replace(/[*_]+/g, "");
  if (
    clean.length === 0 ||
    /^(?:go ahead|proceed|continue|do (?:it|that|this))\b/.test(clean) ||
    /\b(?:you|your|yours|i|me|my|we|our|or)\b/.test(clean)
  )
    return YES_LABEL[0];
  const label = YES_LABEL[1] + clean;
  return label.length <= MAX_YES_LABEL_LENGTH ? label : YES_LABEL[0];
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
    choices.length > MAX_CONTEXTUAL_CHIPS ||
    !choices.every(({ id, text }, index) => id === ids[index] && /\p{L}/u.test(text))
  )
    return null;
  const tail = lines
    .slice(lastIndex + 1)
    .join("\n")
    .trim()
    .replace(/^\*+/, "");
  if (!OPTION_PICK.test(tail)) return null;
  const labels = choices.map(({ text }) => capitalize(text));
  return new Set(labels.map(normalizeReply)).size === labels.length ? labels : null;
}

/**
 * Chips for the last completed assistant message: only what the message and the thread state
 * support. Explicit menus show all their choices. Otherwise the predicted prompt leads.
 */
export function contextualQuickReplies({
  lastAssistantText,
  threadState,
  predicted,
  fallback = "classic",
  choicesOnly = false,
}: {
  readonly lastAssistantText: string | null;
  readonly threadState: QuickReplyThreadState;
  readonly predicted: string | null;
  readonly fallback?: QuickRepliesFallback;
  /** Offer chips only when the message poses real choices (options, yes/no); otherwise none. */
  readonly choicesOnly?: boolean;
}): ReadonlyArray<string> {
  const lead = predicted?.trim() ?? "";
  const text = (lastAssistantText ?? "").replace(/[‘’]/g, "'");
  const lower = text.toLowerCase();
  const leadOnly = lead.length > 0 ? [lead] : [];
  if (threadState.pendingRequest || EMAIL_CARD.test(text)) return choicesOnly ? [] : leadOnly;

  const working =
    threadState.running ||
    threadState.queuedRuns > 0 ||
    threadState.backgroundTasks > 0 ||
    WAITING.test(lower.slice(-600));
  const paragraphs = lower.trim().split(/\n\s*\n/);
  const finalParagraph = paragraphs[paragraphs.length - 1] ?? "";
  const sentence = lastSentence(finalParagraph);
  const latin = isMostlyLatin(text);

  const chips: string[] = [];
  const options = latin ? optionChips(text) : null;
  const asks =
    latin &&
    (trailingQuestion(finalParagraph) || EXPLICIT_ASK.test(finalParagraph)) &&
    !WH_QUESTION.test(sentence.trim());
  if (options) return options;
  if (choicesOnly && !asks) return [];
  if (asks) {
    const choices = choicesFrom(sentence);
    if (choices === null) chips.push(yesLabel(sentence), "No");
    else chips.push(...choices);
  } else if (latin && !working && PLAN.test(lower.slice(-800))) {
    chips.push("Go");
  } else if (latin && !working && (DONE_LEAD.test(lower.trim()) || DONE_BODY.test(lower))) {
    chips.push("Next", "Summarize");
  } else if (fallback === "classic") {
    chips.push(...FIXED_QUICK_REPLIES);
  }
  if (working && !chips.includes("Status")) chips.push("Status");

  const taken = new Set<string>(lead.length > 0 ? [normalizeReply(lead)] : []);
  const result = [...leadOnly];
  for (const chip of chips) {
    const key = normalizeReply(chip);
    if (taken.has(key)) continue;
    taken.add(key);
    result.push(chip);
  }
  return result.slice(0, MAX_CONTEXTUAL_CHIPS);
}

const ACKNOWLEDGEMENT = "(?:yes|yep|yeah|yup|ok|okay|sure|alright|all right|sounds good)";
const CONTINUATION =
  "(?:go|go ahead|go on|go for it|continue|keep going|carry on|proceed|do it|lets go|lets continue|go ahead and continue)";
const PLAIN_CONTINUATION = new RegExp(
  `^(?:please )?(?:${ACKNOWLEDGEMENT}(?: please)?(?: ${CONTINUATION})?|${CONTINUATION})(?: please)?$`,
);

/** True when the text only tells the agent to carry on, with nothing else in it. */
export function isPlainContinuation(text: string): boolean {
  return PLAIN_CONTINUATION.test(normalizeReply(text));
}

const ASKS_PERMISSION = /\b(?:should i|do you want|shall i|want me to|approve|confirm)\b/;
const OUTWARD_ACTION =
  /\b(?:send|sends|sending|sent|e ?mails?|e ?mailed|e ?mailing|post|posts|posted|posting|publish(?:es|ed|ing)?|schedul(?:e|es|ed|ing)|deploy(?:s|ed|ing|ment|ments)?|push(?:es|ed|ing)?|merg(?:e|es|ed|ing)|pay|pays|paid|paying|payments?|buy|buys|buying|bought|purchas(?:e|es|ed|ing)|spend|spends|spending|spent|orders?|ordered|ordering|delet(?:e|es|ed|ing|ion)|remov(?:e|es|ed|ing|al)|archiv(?:e|es|ed|ing)|cancel(?:s|ed|led|ing|ling|lation)?)\b/;

/**
 * True when the message ends by asking before an outward or destructive step. The question must
 * be in the final paragraph; the action may be named anywhere, since a draft above "Want me to go
 * ahead?" is what the question is about.
 */
export function asksBeforeOutwardAction(message: string): boolean {
  const lower = message.toLowerCase().replace(/[‘’]/g, "'");
  const paragraphs = lower.trim().split(/\n\s*\n/);
  const finalParagraph = paragraphs[paragraphs.length - 1] ?? "";
  const asks = finalParagraph.trimEnd().endsWith("?") || ASKS_PERMISSION.test(finalParagraph);
  return asks && OUTWARD_ACTION.test(lower.replace(/-/g, " "));
}

/** The text of the run's last assistant message, or null when the timeline has none yet. */
export function lastAssistantMessageText(
  entries: ReadonlyArray<TimelineEntry>,
  runId: RunId,
): string | null {
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index];
    if (entry?.kind !== "message") continue;
    if (entry.message.role === "assistant" && entry.message.runId === runId) {
      return entry.message.text;
    }
  }
  return null;
}

export function canChainAutoContinue(chain: number): boolean {
  return chain < MAX_AUTO_CONTINUE_CHAIN;
}

export interface AutoContinueState {
  /** Per environment and run: the one auto-continue a completed run gets, sent or stopped. */
  readonly settledRuns: ReadonlySet<string>;
  /** Per thread: auto-continues sent since the last message the user sent themselves. */
  readonly chains: ReadonlyMap<string, number>;
}

let state: AutoContinueState = { settledRuns: new Set(), chains: new Map() };
const listeners = new Set<() => void>();
const publish = (next: AutoContinueState) => {
  state = next;
  for (const listener of listeners) listener();
};

export const autoContinueRunKey = (environmentId: string, runId: RunId) =>
  `${environmentId}\u0000${runId}`;

export const subscribeAutoContinue = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const readAutoContinueState = () => state;

export function settleAutoContinueRun(runKey: string) {
  if (state.settledRuns.has(runKey)) return;
  publish({ ...state, settledRuns: new Set(state.settledRuns).add(runKey) });
}

export function setAutoContinueChain(threadKey: string, chain: number) {
  if ((state.chains.get(threadKey) ?? 0) === chain) return;
  const chains = new Map(state.chains);
  if (chain === 0) chains.delete(threadKey);
  else chains.set(threadKey, chain);
  publish({ ...state, chains });
}

/** The newest final assistant reply in a thread's loaded timeline, or null before one exists. */
export function latestAssistantReplyText(
  items: ReadonlyArray<Pick<OrchestrationV2ProjectedTurnItem, "item">>,
): string | null {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index]?.item;
    if (item?.type !== "assistant_message" || item.phase === "commentary" || item.delivery)
      continue;
    return item.text;
  }
  return null;
}
