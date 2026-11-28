import type { Element as HastElement, Root as HastRoot, RootContent } from "hast";

import { fnv1a32 } from "../../lib/diffRendering";
import { markdownTree } from "../../markdown/wordsHast";
import { hastPlainTextDeep } from "./markdownHast.logic";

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

export const EMAIL_FENCE_LANGUAGE = "email";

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

function isEmailFence(node: HastElement): boolean {
  const className = node.properties.className;
  const classes = Array.isArray(className) ? className.map(String) : [String(className ?? "")];
  return classes.some((name) => name.toLowerCase() === `language-${EMAIL_FENCE_LANGUAGE}`);
}

function collectEmailFences(nodes: ReadonlyArray<RootContent>, out: string[]) {
  for (const node of nodes) {
    if (node.type !== "element") continue;
    const code = node.tagName === "pre" ? node.children[0] : undefined;
    if (code?.type === "element" && code.tagName === "code") {
      if (isEmailFence(code)) out.push(hastPlainTextDeep(code));
      continue;
    }
    collectEmailFences(node.children, out);
  }
}

let lastScan: { markdown: string; drafts: ReadonlyArray<EmailDraft> } | null = null;

/** Every email fence in a message, in order, so a card can tell whether it is the last one. */
export function findEmailDrafts(markdown: string): ReadonlyArray<EmailDraft> {
  if (lastScan?.markdown === markdown) return lastScan.drafts;
  const sources: string[] = [];
  const tree: HastRoot = markdownTree(markdown);
  collectEmailFences(tree.children, sources);
  const drafts = sources.flatMap((source) => parseEmailBlock(source) ?? []);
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

const EASTERN_HOUR = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  hour: "numeric",
  hourCycle: "h23",
});

/** 22:00 through 07:59 in New York, when mail waits for 8:00 AM. */
export function isEasternQuietHours(now: Date | number): boolean {
  const hour = Number(EASTERN_HOUR.formatToParts(now).find((part) => part.type === "hour")?.value);
  return hour >= 22 || hour < 8;
}
