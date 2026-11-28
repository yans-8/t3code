import type { RunId } from "@t3tools/contracts";

import type { TimelineEntry } from "../../session-logic";

const FIXED_QUICK_REPLIES = ["Go", "Status"] as const;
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
