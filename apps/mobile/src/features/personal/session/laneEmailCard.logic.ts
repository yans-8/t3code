/**
 * The lane's own minimal email card: enough of the web card's parsing and prompts for Approve,
 * Edit and Skip to post the same messages into a lane. The native email card replaces this file
 * and `LaneEmailCard.tsx` when it lands (see `SessionPinnedCard.tsx`).
 */

export interface LaneEmailDraft {
  readonly subject: string;
  readonly to: ReadonlyArray<string>;
  readonly cc: ReadonlyArray<string>;
  readonly body: string;
  /** Atlas drafts carry their task and approval code; Approve runs the approved send. */
  readonly taskId: string | null;
  readonly code: string | null;
  /** The fence's own text, so a plain Approve sends exactly what was shown. */
  readonly source: string;
  /** A JSON fence's fields, kept so an edit sends every other field back unchanged. */
  readonly fields: Readonly<Record<string, unknown>> | null;
}

// task_id and code are pasted into a command line the agent runs.
const COMMAND_TOKEN = /^[A-Za-z0-9_.:-]+$/;

export function isAtlasLaneDraft(
  draft: LaneEmailDraft,
): draft is LaneEmailDraft & { readonly taskId: string; readonly code: string } {
  return (
    draft.taskId !== null &&
    draft.code !== null &&
    COMMAND_TOKEN.test(draft.taskId) &&
    COMMAND_TOKEN.test(draft.code)
  );
}

function stringList(value: unknown): ReadonlyArray<string> {
  if (typeof value === "string") {
    return value
      .split(",")
      .map((entry) => entry.trim())
      .filter((entry) => entry.length > 0);
  }
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function stringField(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

function parseJsonDraft(source: string): LaneEmailDraft | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(source);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  return {
    subject: stringField(record, "subject") ?? "",
    to: stringList(record.to),
    cc: stringList(record.cc),
    body: stringField(record, "body") ?? "",
    taskId: stringField(record, "task_id"),
    code: stringField(record, "code"),
    source,
    fields: record,
  };
}

function parseHeaderDraft(source: string): LaneEmailDraft {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const headers = new Map<string, string>();
  let index = 0;
  for (; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (line.trim().length === 0) break;
    const match = /^([A-Za-z_-]+):\s*(.*)$/.exec(line);
    if (match === null) break;
    headers.set(match[1]!.toLowerCase().replace(/-/g, "_"), match[2]!.trim());
  }
  return {
    subject: headers.get("subject") ?? "",
    to: stringList(headers.get("to") ?? ""),
    cc: stringList(headers.get("cc") ?? ""),
    body: lines
      .slice(index)
      .join("\n")
      .replace(/^\n+|\s+$/g, ""),
    taskId: headers.get("task_id") ?? null,
    code: headers.get("code") ?? null,
    source,
    fields: null,
  };
}

/** Reads an `email` fence: a JSON object, or `To:`/`Subject:` headers, a blank line, the body. */
export function parseLaneEmailDraft(source: string): LaneEmailDraft | null {
  const trimmed = source.trim();
  if (trimmed.length === 0) return null;
  return trimmed.startsWith("{") ? parseJsonDraft(trimmed) : parseHeaderDraft(source);
}

function fenced(language: string, content: string): string {
  const longestRun = Math.max(2, ...(content.match(/`+/g) ?? []).map((run) => run.length));
  const fence = "`".repeat(longestRun + 1);
  return `${fence}${language}\n${content}\n${fence}`;
}

function recipients(draft: LaneEmailDraft): string {
  return draft.to.length > 0 ? draft.to.join(", ") : "(no recipient)";
}

// The prompts below are agent-facing and stay English; they match the web email card's.

export function laneApprovePrompt(draft: LaneEmailDraft): string {
  if (isAtlasLaneDraft(draft)) {
    // oxlint-disable-next-line t3code/no-untranslated-copy -- agent-facing prompt, stays English
    return `Approved: "${draft.subject}" to ${recipients(draft)}. Run the approved send for task ${draft.taskId} with code ${draft.code} (send_approved.py ${draft.taskId} --approve ${draft.code}); it applies the 10pm-8am Eastern schedule rule. Report sent or scheduled.`;
  }
  return [
    "Approved: send this exact email through Superhuman, following your email-sending rules (create it on the right thread; schedule for 8:00 AM Eastern instead of sending between 10pm and 8am unless I say send now; confirm sent or scheduled_for).",
    fenced("email", draft.source.trim()),
  ].join("\n\n");
}

/** Only Atlas drafts can wait for a later batch; a plain draft is approved, edited or ignored. */
export function laneSkipPrompt(draft: LaneEmailDraft): string | null {
  if (!isAtlasLaneDraft(draft)) return null;
  // oxlint-disable-next-line t3code/no-untranslated-copy -- agent-facing prompt, stays English
  return `Skip for now: "${draft.subject}" (task ${draft.taskId}). Keep it for a later batch.`;
}

export function laneRevisionPrompt(
  draft: LaneEmailDraft,
  edited: { readonly subject: string; readonly body: string },
): string {
  if (isAtlasLaneDraft(draft)) {
    return [
      `Revise the draft for task ${draft.taskId} ("${draft.subject}"). Save this exact version in Atlas and show it again with its new approval code. Do not send it.`,
      `Subject: ${edited.subject}`,
      fenced("text", edited.body),
    ].join("\n\n");
  }
  const json = {
    ...(draft.fields ?? {
      to: draft.to.length === 1 ? draft.to[0]! : draft.to,
      ...(draft.cc.length > 0 ? { cc: draft.cc } : {}),
    }),
    subject: edited.subject,
    body: edited.body,
  };
  return [
    "I edited this email. Show it to me again as an email card for approval. This edit is not an approval; do not send it.",
    fenced("email", JSON.stringify(json, null, 2)),
  ].join("\n\n");
}
