/** The reopen card: where a thread stands when you return to a run that finished unseen. */
const MAX_LINE_CHARS = 200;

const NEXT_HEADING =
  /^(?:#{1,6}\s*)?(?:\*\*|__)?\s*(?:next(?: steps?| up)?|what'?s next|remaining(?: work)?|to ?do|follow[- ]ups?|open questions?)\s*(?:\*\*|__)?\s*[:\-–—]?\s*(?:\*\*|__)?\s*(.*)$/i;
const NEXT_WORDS =
  /^(?:next(?: steps?| up)?|what'?s next|remaining(?: work)?|to ?do|follow[- ]ups?|open questions?)\b/i;
// A bold lead-in such as "**What's next, for the cards:** build them": the label is the whole bold span.
const BOLD_LEAD = /^(?:[-*+]\s+)?(?:#{1,6}\s*)?(\*\*|__)(.+?)\1\s*[:\-–—]?\s*(.*)$/;

function stripCodeBlocks(text: string): string {
  return text.replace(/```[\s\S]*?(?:```|$)/g, "\n");
}

/** Markdown markers off one line, so the card reads as plain text. */
function plainLine(line: string): string {
  return line
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s?|[-*+]\s+|\d+[.)]\s+)/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|`)/g, "")
    .replace(/(^|\s)[*_](\S[^*_]*\S|\S)[*_](?=\s|$|[.,;:!?])/g, "$1$2")
    .replace(/^[\p{Extended_Pictographic}\uFE0F\u200D\s]+/u, "")
    .replace(/\s+/g, " ")
    .trim();
}

function cap(text: string): string {
  if (text.length <= MAX_LINE_CHARS) return text;
  const cut = text.slice(0, MAX_LINE_CHARS - 1);
  const lastSpace = cut.lastIndexOf(" ");
  return `${(lastSpace > MAX_LINE_CHARS / 2 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

function contentLines(text: string): ReadonlyArray<string> {
  return stripCodeBlocks(text)
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^(?:[-*_]\s*){3,}$/.test(line));
}

/** The first sentence of the message, a fair stand-in for what the run did. */
export function leadOfMessage(text: string): string | null {
  for (const line of contentLines(text)) {
    const plain = plainLine(line);
    if (!/[\p{L}\p{N}]/u.test(plain) || /^(?:yes|no|okay|sure|right)[.!]?$/i.test(plain)) continue;
    const sentence = /^(.+?[.!?])(?:\s|$)/u.exec(plain)?.[1] ?? plain;
    return cap(sentence.replace(/:$/, ""));
  }
  return null;
}

/**
 * What the message says comes next: a "Next steps" style heading or lead-in and its first item,
 * else a closing question to the user. Null when the message names neither.
 */
export function nextStepOfMessage(text: string): string | null {
  const lines = contentLines(text);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index]!;
    const bold = BOLD_LEAD.exec(line);
    const match =
      bold && NEXT_WORDS.test(plainLine(bold[2]!))
        ? [line, bold[3]]
        : NEXT_HEADING.exec(plainLine(line));
    if (!match) continue;
    // "Next, deploy it" reads as "deploy it".
    const inline = plainLine(match[1] ?? "").replace(/^[,;]\s*/, "");
    if (/[\p{L}\p{N}]/u.test(inline)) return cap(inline);
    const following = lines.slice(index + 1).find((line) => /[\p{L}\p{N}]/u.test(plainLine(line)));
    if (following !== undefined) return cap(plainLine(following));
  }
  // Surface explicit instructions to the user even when the reply has no "Next" heading.
  for (const line of lines) {
    const plain = plainLine(line);
    const instruction =
      /(?:^|[.!?]\s+)((?:please\s+)?(?:quit|restart|reopen)\b[^.!?]*[.!?]?)/i.exec(plain)?.[1];
    if (instruction) return cap(instruction);
    const required =
      /(?:^|[.!?]\s+)([^.!?]*(?:requires|need to|must)\s+(?:you to\s+)?(?:quit|restart|reopen)\b[^.!?]*[.!?]?)/i.exec(
        plain,
      )?.[1];
    if (required) return cap(required);
  }
  const paragraphs = stripCodeBlocks(text)
    .split(/\n\s*\n/)
    .map((paragraph) => plainLine(paragraph))
    .filter((paragraph) => paragraph.length > 0);
  const last = paragraphs.at(-1);
  if (last === undefined || paragraphs.length < 2 || !last.endsWith("?")) return null;
  const question = /([^.!?]*\?)$/u.exec(last)?.[1]?.trim() ?? last;
  return cap(question);
}

export interface ReopenHandoffRunning {
  readonly run: boolean;
  readonly subagents: number;
  readonly backgroundTasks: number;
}

export interface ReopenHandoff {
  readonly done: string | null;
  readonly next: string | null;
  readonly approvals: number;
  readonly questions: number;
  readonly queued: number;
  readonly running: ReopenHandoffRunning;
}

export function deriveReopenHandoff(input: {
  readonly latestAssistantText: string | null;
  readonly approvals: number;
  readonly questions: number;
  readonly queued: number;
  readonly runActive: boolean;
  readonly backgroundTasks: ReadonlyArray<{ readonly kind: string }>;
}): ReopenHandoff {
  const text = input.latestAssistantText?.trim() ? input.latestAssistantText : null;
  const subagents = input.backgroundTasks.filter((task) => task.kind === "subagent").length;
  return {
    done: text === null ? null : leadOfMessage(text),
    next: text === null ? null : nextStepOfMessage(text),
    approvals: input.approvals,
    questions: input.questions,
    queued: input.queued,
    running: {
      run: input.runActive,
      subagents,
      backgroundTasks: input.backgroundTasks.length - subagents,
    },
  };
}
