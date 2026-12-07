import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";

export type SuperhumanEvidence =
  | {
      readonly kind: "draft";
      readonly key: string;
      readonly threadKey: string;
      readonly fingerprint?: string;
      readonly written?: true;
    }
  | { readonly kind: "scheduled"; readonly key: string; readonly date: string }
  | { readonly kind: "delivered"; readonly key: string }
  | { readonly kind: "pending"; readonly key: string; readonly undoKey?: string }
  | { readonly kind: "reset"; readonly key: string }
  | { readonly kind: "undo"; readonly undoKey: string };

const TOOL =
  /^(?:codex_apps\.superhuman_mail\.|mcp__codex_apps__superhuman_mail_|mcp__superhuman_mail__)(create_or_update_draft|get_draft|get_draft_send_status|send_draft|undo_send)$/;

export function isSuperhumanReceiptTool(name: string | null) {
  return name !== null && TOOL.test(name);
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

function record(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function digest(value: unknown): string {
  return bytesToHex(sha256(utf8ToBytes(JSON.stringify(value))));
}

export function superhumanThreadKey(thread: string): string {
  return digest(thread);
}

export function readProjectedSuperhumanEvidence(value: unknown): SuperhumanEvidence | undefined {
  const output = record(value);
  const receipt = output?.isError === true ? undefined : record(output?.superhumanReceipt);
  if (!receipt) return undefined;
  const { kind, key, threadKey, fingerprint, undoKey, date } = receipt;
  if (kind === "undo" && typeof undoKey === "string") return { kind, undoKey };
  if (typeof key !== "string") return undefined;
  if (kind === "draft" && typeof threadKey === "string") {
    return {
      kind,
      key,
      threadKey,
      ...(typeof fingerprint === "string" ? { fingerprint } : {}),
      ...(receipt.written === true ? { written: true as const } : {}),
    };
  }
  if (kind === "scheduled" && typeof date === "string" && Number.isFinite(Date.parse(date))) {
    return { kind, key, date };
  }
  if (kind === "pending") return { kind, key, ...(typeof undoKey === "string" ? { undoKey } : {}) };
  if (kind === "delivered" || kind === "reset") return { kind, key };
  return undefined;
}

function stringList(value: unknown, field: "email" | "name"): string[] | undefined {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.length > 100) return undefined;
  const result: string[] = [];
  for (const entry of value) {
    const text = typeof entry === "string" ? entry : record(entry)?.[field];
    if (typeof text !== "string" || text.length > 512) return undefined;
    const normalized = text.trim();
    if (!normalized || (field === "email" && !/^[^\s@<>]+@[^\s@<>]+$/.test(normalized))) {
      return undefined;
    }
    const at = normalized.lastIndexOf("@");
    result.push(
      field === "email"
        ? normalized.slice(0, at + 1) + normalized.slice(at + 1).toLowerCase()
        : normalized,
    );
  }
  return result.sort();
}

export function emailEnvelopeFingerprint(value: {
  readonly subject?: unknown;
  readonly body?: unknown;
  readonly to?: unknown;
  readonly cc?: unknown;
  readonly bcc?: unknown;
  readonly attachments?: unknown;
}): string | undefined {
  const { subject, body } = value;
  if (
    typeof subject !== "string" ||
    subject.length > 1_000 ||
    typeof body !== "string" ||
    body.length > 65_536 ||
    /<img\b/i.test(body)
  )
    return undefined;
  const to = stringList(value.to, "email");
  const cc = stringList(value.cc, "email");
  const bcc = stringList(value.bcc, "email");
  const attachments = stringList(value.attachments, "name");
  if (!to?.length || !cc || !bcc || !attachments) return undefined;
  return digest([subject.trim(), emailBodyToPlainText(body), to, cc, bcc, attachments]);
}

export function superhumanEvidence(
  toolName: string | null,
  rawInput: unknown,
  data: Record<PropertyKey, unknown> | undefined,
): SuperhumanEvidence | undefined {
  const tool = toolName === null ? undefined : TOOL.exec(toolName)?.[1];
  const input = record(rawInput);
  const link = input?.link_id;
  if (!tool || !input || typeof link !== "string" || !link || link.length > 256 || !data) {
    return undefined;
  }
  if (tool === "undo_send") {
    return data.success === true &&
      typeof input.undo_token === "string" &&
      input.undo_token.length <= 512
      ? { kind: "undo", undoKey: digest([link, input.undo_token]) }
      : undefined;
  }
  const draft = tool === "create_or_update_draft" ? record(data.draft) : data;
  const draftId = tool === "create_or_update_draft" ? draft?.draft_id : input.draft_id;
  if (typeof draftId !== "string" || !draftId || draftId.length > 256) return undefined;
  const key = digest([link, draftId]);
  if (tool === "create_or_update_draft" || tool === "get_draft") {
    if (
      !draft ||
      draft.draft_id !== draftId ||
      typeof draft.thread_id !== "string" ||
      draft.thread_id.length > 256
    ) {
      return undefined;
    }
    const fingerprint = emailEnvelopeFingerprint(draft);
    return {
      kind: "draft",
      key,
      threadKey: superhumanThreadKey(draft.thread_id),
      ...(fingerprint ? { fingerprint } : {}),
      ...(tool === "create_or_update_draft" ? { written: true as const } : {}),
    };
  }
  if (tool === "get_draft_send_status") {
    if (data.draft_id !== draftId) return undefined;
    if (
      data.state === "closed" &&
      data.closed_reason === "delivered" &&
      typeof data.message_id === "string"
    ) {
      return { kind: "delivered", key };
    }
    if (data.state === "idle" || data.state === "closed") return { kind: "reset", key };
    return undefined;
  }
  if (
    data.success !== true ||
    data.conflict === true ||
    typeof data.message_id !== "string" ||
    !data.message_id
  ) {
    return undefined;
  }
  if (typeof data.scheduled_for === "string" && Number.isFinite(Date.parse(data.scheduled_for))) {
    return { kind: "scheduled", key, date: data.scheduled_for };
  }
  if (data.status === "sent" && !data.undo_token) return { kind: "delivered", key };
  if (data.status === "pending_undo") {
    const undo = data.undo_token;
    return {
      kind: "pending",
      key,
      ...(typeof undo === "string" && undo.length <= 512 ? { undoKey: digest([link, undo]) } : {}),
    };
  }
  return undefined;
}

/** Work email cards whose reviewed envelope is sufficient for the direct sender. */
export function directEmailEnvelope(draft: {
  readonly subject: string;
  readonly body: string;
  readonly to: readonly string[];
  readonly cc: readonly string[];
  readonly bcc: readonly string[];
  readonly attachments: readonly string[];
  readonly thread: string | null;
  readonly threadUrl: string | null;
  readonly taskId: string | null;
  readonly code: string | null;
}) {
  if (
    draft.taskId !== null ||
    draft.code !== null ||
    draft.attachments.length ||
    draft.bcc.length ||
    !draft.cc.includes("xun@operatingcrew.com") ||
    /\b(?:attached|attaching|enclosed|attachment)\b/i.test(draft.body) ||
    !emailEnvelopeFingerprint(draft)
  )
    return null;
  let thread = draft.thread;
  if (draft.threadUrl !== null) {
    const match =
      /^https:\/\/mail\.superhuman\.com\/(?:[^/?#]+\/)?thread\/([a-zA-Z0-9_-]+)\/?(?:[?#].*)?$/.exec(
        draft.threadUrl,
      );
    if (!match || (thread !== null && thread !== match[1])) return null;
    thread = match[1]!;
  }
  if (thread !== null && !/^[a-zA-Z0-9_-]{1,128}$/.test(thread)) return null;
  return {
    thread,
    subject: draft.subject,
    body: draft.body,
    to: draft.to,
    cc: draft.cc,
    bcc: draft.bcc,
  };
}
