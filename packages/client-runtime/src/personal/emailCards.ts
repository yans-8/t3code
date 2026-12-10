import * as DateTime from "effect/DateTime";

/**
 * Email draft cards: an ```email fence in an assistant reply (a JSON object, or `To:`/`Subject:`
 * headers, a blank line, then the body) renders as a card whose buttons post a user message.
 * The card never sends anything itself; every prompt here tells the agent what was approved.
 */
export interface EmailDraft {
  readonly subject: string;
  readonly to: ReadonlyArray<string>;
  readonly cc: ReadonlyArray<string>;
  readonly bcc: ReadonlyArray<string>;
  readonly body: string;
  readonly thread: string | null;
  readonly threadUrl: string | null;
  readonly attachments: ReadonlyArray<string>;
  readonly taskId: string | null;
  readonly code: string | null;
  readonly title: string | null;
  readonly send: string | null;
  readonly sourceUrl: string | null;
}

export type AtlasEmailDraft = EmailDraft & { readonly taskId: string; readonly code: string };

export type EmailCardState = "approved" | "skipped" | "edit-sent" | "sent";

export const EMAIL_CARD_STATES: ReadonlyArray<EmailCardState> = [
  "approved",
  "skipped",
  "edit-sent",
  "sent",
];

const EMAIL_FENCE_LANGUAGE = "email";

// task_id and code are pasted into a command line the agent runs.
const COMMAND_TOKEN = /^[A-Za-z0-9_.:-]+$/;

export function isAtlasDraft(draft: EmailDraft): draft is AtlasEmailDraft {
  return (
    draft.taskId !== null &&
    draft.code !== null &&
    COMMAND_TOKEN.test(draft.taskId) &&
    COMMAND_TOKEN.test(draft.code)
  );
}

export function emailBodyToPlainText(body: string): string {
  return body
    .replace(/\r\n?/g, "\n")
    .replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|h[1-6])\s*>/gi, "\n")
    .replace(/<\/?[A-Za-z][^<>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/^\n+|\s+$/g, "");
}

export interface EmailBodyPart {
  readonly text: string;
  readonly bold: boolean;
}

/** Splits a draft body into plain and bold runs: `**x**` and `<strong>x</strong>` become bold, `<br>` a newline. */
export function emailBodyParts(body: string): ReadonlyArray<EmailBodyPart> {
  return body
    .split(/(<strong>[^<>]+<\/strong>|\*\*[^*\r\n]+\*\*|<br\s*\/?>)/gi)
    .map((part, index) => {
      if (index % 2 === 0) return { text: part, bold: false };
      if (part.startsWith("**")) return { text: part.slice(2, -2), bold: true };
      if (/^<strong>/i.test(part)) return { text: part.slice(8, -9), bold: true };
      return { text: "\n", bold: false };
    })
    .filter((part) => part.text.length > 0);
}

function safeHttpUrl(value: string | null): string | null {
  if (value === null) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.href : null;
  } catch {
    return null;
  }
}

function text(value: unknown): string | null {
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function list(value: unknown): ReadonlyArray<string> {
  if (Array.isArray(value)) return value.flatMap((entry) => text(entry) ?? []);
  const single = text(value);
  return single === null ? [] : [single];
}

function draftOf(fields: {
  subject: string | null;
  to: ReadonlyArray<string>;
  cc: ReadonlyArray<string>;
  bcc: ReadonlyArray<string>;
  body: string;
  thread: string | null;
  threadUrl: string | null;
  attachments: ReadonlyArray<string>;
  taskId: string | null;
  code: string | null;
  title: string | null;
  send: string | null;
  sourceUrl: string | null;
}): EmailDraft | null {
  if (fields.subject === null && fields.to.length === 0) return null;
  return {
    ...fields,
    subject: fields.subject ?? "",
    body: emailBodyToPlainText(fields.body),
    threadUrl: safeHttpUrl(fields.threadUrl),
    sourceUrl: safeHttpUrl(fields.sourceUrl),
  };
}

function parseJsonDraft(source: string): EmailDraft | null {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    return null;
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  return draftOf({
    subject: text(record.subject),
    to: list(record.to),
    cc: list(record.cc),
    bcc: list(record.bcc),
    body: typeof record.body === "string" ? record.body : "",
    thread: text(record.thread),
    threadUrl: text(record.thread_url),
    attachments: list(record.attachments),
    taskId: text(record.task_id),
    code: text(record.code),
    title: text(record.title),
    send: text(record.send),
    sourceUrl: text(record.source_url),
  });
}

const HEADER_LINE = /^(to|cc|bcc|subject|thread):[ \t]*(.*)$/i;

function parseHeaderDraft(source: string): EmailDraft | null {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  let index = 0;
  while (index < lines.length && lines[index]!.trim() === "") index += 1;
  const headers = new Map<string, string>();
  for (; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (line.trim() === "") break;
    const match = HEADER_LINE.exec(line.trim());
    if (!match) return null;
    headers.set(match[1]!.toLowerCase(), match[2]!.trim());
  }
  if (headers.size === 0) return null;
  const thread = text(headers.get("thread"));
  const threadIsUrl = safeHttpUrl(thread) !== null;
  return draftOf({
    subject: text(headers.get("subject")),
    to: list(headers.get("to")),
    cc: list(headers.get("cc")),
    bcc: list(headers.get("bcc")),
    body: lines.slice(index + 1).join("\n"),
    thread: threadIsUrl ? null : thread,
    threadUrl: threadIsUrl ? thread : null,
    attachments: [],
    taskId: null,
    code: null,
    title: null,
    send: null,
    sourceUrl: null,
  });
}

/** Reads an `email` fence: a JSON object, or `To:`/`Subject:` headers, a blank line, the body. */
export function parseEmailBlock(source: string): EmailDraft | null {
  const trimmed = source.trim();
  if (trimmed.length === 0) return null;
  return trimmed.startsWith("{") ? parseJsonDraft(trimmed) : parseHeaderDraft(source);
}

/** True for a fence info string that names the email card, as in ```email or ```Email extra. */
export function isEmailFenceLanguage(info: string | null | undefined): boolean {
  return (info ?? "").trim().split(/\s+/)[0]?.toLowerCase() === EMAIL_FENCE_LANGUAGE;
}

const FENCE_OPEN = /^([ \t]*)(`{3,}|~{3,})(.*)$/;

/**
 * The source of every ```email fence in a Markdown message, in order, by reading fence lines.
 * Indented fences (inside a list item) lose the opening fence's indentation, as Markdown does.
 * Clients that already hold a Markdown tree can read fences from it instead.
 */
export function emailFenceSources(markdown: string): ReadonlyArray<string> {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const sources: string[] = [];
  let index = 0;
  while (index < lines.length) {
    const open = FENCE_OPEN.exec(lines[index]!);
    if (!open) {
      index += 1;
      continue;
    }
    const [, indent = "", fence = "", info = ""] = open;
    // A backtick fence's info string cannot hold a backtick.
    if (fence.startsWith("`") && info.includes("`")) {
      index += 1;
      continue;
    }
    const marker = fence[0]!;
    const close = new RegExp(`^[ \\t]*\\${marker}{${fence.length},}[ \\t]*$`);
    const body: string[] = [];
    index += 1;
    while (index < lines.length && !close.test(lines[index]!)) {
      const line = lines[index]!;
      body.push(line.startsWith(indent) ? line.slice(indent.length) : line.trimStart());
      index += 1;
    }
    index += 1;
    if (isEmailFenceLanguage(info)) sources.push(body.join("\n"));
  }
  return sources;
}

let lastScan: { markdown: string; drafts: ReadonlyArray<EmailDraft> } | null = null;

/** Every parseable email draft in a message, in order, so a card can tell whether it is last. */
export function emailDraftsInMarkdown(markdown: string): ReadonlyArray<EmailDraft> {
  if (lastScan?.markdown === markdown) return lastScan.drafts;
  const drafts = emailFenceSources(markdown).flatMap((source) => parseEmailBlock(source) ?? []);
  lastScan = { markdown, drafts };
  return drafts;
}

/** The distinct Atlas drafts among `drafts`, in order. */
export function uniqueAtlasDrafts(
  drafts: ReadonlyArray<EmailDraft>,
): ReadonlyArray<AtlasEmailDraft> {
  const seen = new Set<string>();
  return drafts.filter((draft): draft is AtlasEmailDraft => {
    if (!isAtlasDraft(draft)) return false;
    const key = emailCardKey(draft);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** Wire field names, so an `email` block the UI writes parses back to the same draft. */
function emailDraftJson(draft: EmailDraft): Record<string, string | ReadonlyArray<string>> {
  const out: Record<string, string | ReadonlyArray<string>> = {};
  if (draft.title !== null) out.title = draft.title;
  out.subject = draft.subject;
  out.to = draft.to.length === 1 ? draft.to[0]! : draft.to;
  if (draft.cc.length > 0) out.cc = draft.cc;
  if (draft.bcc.length > 0) out.bcc = draft.bcc;
  out.body = draft.body;
  if (draft.thread !== null) out.thread = draft.thread;
  if (draft.threadUrl !== null) out.thread_url = draft.threadUrl;
  if (draft.attachments.length > 0) out.attachments = draft.attachments;
  if (draft.taskId !== null) out.task_id = draft.taskId;
  if (draft.code !== null) out.code = draft.code;
  if (draft.send !== null) out.send = draft.send;
  if (draft.sourceUrl !== null) out.source_url = draft.sourceUrl;
  return out;
}

const FNV_OFFSET_BASIS_32 = 0x811c9dc5;
const FNV_PRIME_32 = 0x01000193;

function fnv1a32(input: string, seed = FNV_OFFSET_BASIS_32, multiplier = FNV_PRIME_32): number {
  let hash = seed >>> 0;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, multiplier) >>> 0;
  }
  return hash >>> 0;
}

export function emailCardKey(draft: EmailDraft): string {
  if (isAtlasDraft(draft)) return `task:${draft.taskId}:${draft.code}`;
  const canonical = JSON.stringify(emailDraftJson(draft));
  return `email:${canonical.length}:${fnv1a32(canonical).toString(36)}:${fnv1a32(canonical, 0x9e3779b9, 0x85ebca6b).toString(36)}`;
}

function fenced(language: string, content: string): string {
  const longestRun = Math.max(2, ...(content.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longestRun + 1);
  return `${fence}${language}\n${content}\n${fence}`;
}

function emailFence(draft: EmailDraft): string {
  return fenced(EMAIL_FENCE_LANGUAGE, JSON.stringify(emailDraftJson(draft), null, 2));
}

function recipients(draft: EmailDraft): string {
  return draft.to.length > 0 ? draft.to.join(", ") : "(no recipient)";
}

export function approvePrompt(draft: AtlasEmailDraft): string {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- agent-facing prompt, stays English
  return `Approved: "${draft.subject}" to ${recipients(draft)}. Run the approved send for task ${draft.taskId} with code ${draft.code} (send_approved.py ${draft.taskId} --approve ${draft.code}); it applies the 10pm-8am Eastern schedule rule. Report sent or scheduled.`;
}

export function approveAllPrompt(drafts: ReadonlyArray<AtlasEmailDraft>): string {
  return [
    "Approved these exact versions; run each through the approved send flow and report sent or scheduled:",
    ...drafts.map(
      (draft) =>
        `- "${draft.subject}" to ${recipients(draft)}: send_approved.py ${draft.taskId} --approve ${draft.code}`,
    ),
  ].join("\n");
}

export function skipPrompt(draft: AtlasEmailDraft): string {
  // oxlint-disable-next-line t3code/no-untranslated-copy -- agent-facing prompt, stays English
  return `Skip for now: "${draft.subject}" (task ${draft.taskId}). Keep it for a later batch.`;
}

export function atlasRevisionPrompt(
  draft: AtlasEmailDraft,
  edited: { readonly subject: string; readonly body: string },
): string {
  return [
    `Revise the draft for task ${draft.taskId} ("${draft.subject}"). Save this exact version in Atlas and show it again with its new approval code. Do not send it.`,
    `Subject: ${edited.subject}`,
    fenced("text", edited.body),
  ].join("\n\n");
}

export function plainRevisionPrompt(
  draft: EmailDraft,
  edited: { readonly subject: string; readonly body: string },
): string {
  return [
    "I edited this email. Show it to me again as an email card for approval. This edit is not an approval; do not send it.",
    emailFence({ ...draft, subject: edited.subject, body: edited.body }),
  ].join("\n\n");
}

export function sendPrompt(draft: EmailDraft): string {
  return [
    "Approved: send this exact email through Superhuman, following your email-sending rules (create it on the right thread; schedule for 8:00 AM Eastern instead of sending between 10pm and 8am unless I say send now; confirm sent or scheduled_for).",
    emailFence(draft),
  ].join("\n\n");
}

/** The prompt a card button posts, and the state every named card takes once it is sent. */
export interface EmailCardAction {
  readonly prompt: string;
  readonly state: EmailCardState;
  readonly keys: ReadonlyArray<string>;
}

export function approveAction(draft: EmailDraft): EmailCardAction {
  return isAtlasDraft(draft)
    ? { prompt: approvePrompt(draft), state: "approved", keys: [emailCardKey(draft)] }
    : { prompt: sendPrompt(draft), state: "sent", keys: [emailCardKey(draft)] };
}

export function approveAllAction(drafts: ReadonlyArray<AtlasEmailDraft>): EmailCardAction {
  return { prompt: approveAllPrompt(drafts), state: "approved", keys: drafts.map(emailCardKey) };
}

export function skipAction(draft: AtlasEmailDraft): EmailCardAction {
  return { prompt: skipPrompt(draft), state: "skipped", keys: [emailCardKey(draft)] };
}

export function editAction(
  draft: EmailDraft,
  edited: { readonly subject: string; readonly body: string },
): EmailCardAction {
  return {
    prompt: isAtlasDraft(draft)
      ? atlasRevisionPrompt(draft, edited)
      : plainRevisionPrompt(draft, edited),
    state: "edit-sent",
    keys: [emailCardKey(draft)],
  };
}

/** The Atlas drafts in a message still waiting for an answer, for its Approve all row. */
export function pendingAtlasDrafts(
  drafts: ReadonlyArray<AtlasEmailDraft>,
  states: Readonly<Record<string, EmailCardState>>,
): ReadonlyArray<AtlasEmailDraft> {
  return drafts.filter((draft) => states[emailCardKey(draft)] === undefined);
}

const EASTERN_OFFSET_HOURS = { standard: -5, daylight: -4 } as const;

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

/** The nth Sunday of a month, as a day of the month (1970-01-01 was a Thursday). */
function nthSunday(year: number, month: number, nth: number): number {
  const firstWeekday = (Math.floor(Date.UTC(year, month, 1) / DAY_MS) + 4) % 7;
  return 1 + ((7 - firstWeekday) % 7) + (nth - 1) * 7;
}

/** The New York hour from US daylight-saving rules, for runtimes without time zone data. */
function easternHourByRule(time: number): number {
  const year = DateTime.getPartUtc(DateTime.makeUnsafe(time), "year");
  // 2:00 local standard time is 07:00 UTC on the second Sunday in March; 2:00 local daylight
  // time is 06:00 UTC on the first Sunday in November.
  const daylightStart = Date.UTC(year, 2, nthSunday(year, 2, 2), 7);
  const daylightEnd = Date.UTC(year, 10, nthSunday(year, 10, 1), 6);
  const offset =
    time >= daylightStart && time < daylightEnd
      ? EASTERN_OFFSET_HOURS.daylight
      : EASTERN_OFFSET_HOURS.standard;
  const utcHour = Math.floor(time / HOUR_MS) % 24;
  return (utcHour + offset + 24) % 24;
}

let easternHourFormat: Intl.DateTimeFormat | null | undefined;

function easternHour(time: number): number {
  if (easternHourFormat === undefined) {
    try {
      easternHourFormat = new Intl.DateTimeFormat("en-US", {
        timeZone: "America/New_York",
        hour: "numeric",
        hourCycle: "h23",
      });
    } catch {
      easternHourFormat = null;
    }
  }
  if (easternHourFormat !== null) {
    try {
      const hour = Number(
        easternHourFormat.formatToParts(time).find((part) => part.type === "hour")?.value,
      );
      if (Number.isInteger(hour) && hour >= 0 && hour < 24) return hour;
    } catch {
      // Falls through to the rule below.
    }
  }
  return easternHourByRule(time);
}

/** 22:00 through 07:59 in New York, when mail waits for 8:00 AM. */
export function isEasternQuietHours(now: Date | number): boolean {
  const hour = easternHour(typeof now === "number" ? now : now.getTime());
  return hour >= 22 || hour < 8;
}

/** For tests: the rule-based hour, without the runtime's time zone data. */
export const easternHourByRuleForTest = easternHourByRule;

/** Authorization covers all of these fields, even when an upstream draft repeats its approval code. */
export function emailVersion(draft: EmailDraft): string {
  return JSON.stringify([
    draft.code,
    draft.thread,
    draft.threadUrl,
    draft.to,
    draft.cc,
    draft.bcc,
    draft.subject,
    draft.body,
    draft.attachments,
    draft.send,
  ]);
}

export function emailRevisionHistory(messages: Iterable<string>): Map<string, EmailDraft[]> {
  const history = new Map<string, EmailDraft[]>();
  for (const text of messages) {
    if (!text.includes("email")) continue;
    for (const draft of emailDraftsInMarkdown(text)) {
      if (!isAtlasDraft(draft)) continue;
      const versions = history.get(draft.taskId) ?? [];
      const last = versions.at(-1);
      if (!last || emailVersion(last) !== emailVersion(draft)) versions.push(draft);
      history.set(draft.taskId, versions);
    }
  }
  return history;
}
