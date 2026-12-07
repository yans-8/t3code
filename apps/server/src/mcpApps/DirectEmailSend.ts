import * as Effect from "effect/Effect";
import * as DateTime from "effect/DateTime";
import { emailBodyToPlainText } from "@t3tools/shared/superhumanReceipt";

export interface DirectEmailInput {
  readonly thread?: string | null;
  readonly subject: string;
  readonly to: readonly string[];
  readonly cc: readonly string[];
  readonly bcc: readonly string[];
  readonly body: string;
}

export interface DirectEmailResult {
  readonly state: "sent" | "scheduled" | "pending" | "held" | "uncertain";
  readonly message?: string;
  readonly sentAt?: string;
  readonly scheduledFor?: string;
  readonly draftId?: string;
  readonly threadId?: string;
}

type Call = (name: string, args: Record<string, unknown>) => Promise<unknown>;
type Data = Record<string, unknown>;
interface Options {
  readonly now?: () => Date;
  readonly wait?: (ms: number) => Promise<void>;
}
interface KnownDraft {
  readonly draftId?: string;
  readonly threadId?: string;
}

const account = "yan@operatingcrew.com";
const xun = "xun@operatingcrew.com";
const held = (message: string): DirectEmailResult => ({ state: "held", message });
const uncertain = (message: string): DirectEmailResult => ({ state: "uncertain", message });
const record = (value: unknown): Data | undefined =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Data)
    : undefined;
const string = (v: unknown) => (typeof v === "string" ? v : undefined);
const time = (v: unknown): string | undefined =>
  typeof v === "string" && Number.isFinite(Date.parse(v)) ? v : undefined;
const address = (v: unknown): string | undefined => {
  const raw = string(v) ?? string(record(v)?.email);
  if (!raw) return undefined;
  const email = (/<([^<>]+)>\s*$/.exec(raw)?.[1] ?? raw).trim().toLowerCase();
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ? email : undefined;
};
const addresses = (v: unknown): string[] | undefined => {
  if (v == null) return [];
  if (!Array.isArray(v) || v.length > 100) return undefined;
  const items = v.map(address);
  if (items.some((item) => item === undefined)) return undefined;
  return items.filter((item): item is string => item !== undefined).sort();
};
const sameAddresses = (left: unknown, right: unknown) => {
  const a = addresses(left);
  const b = addresses(right);
  return a !== undefined && b !== undefined && JSON.stringify(a) === JSON.stringify(b);
};
const noAttachments = (value: unknown) =>
  value == null || (Array.isArray(value) && value.length === 0);
const normalized = (body: string) => body.replace(/\r\n?/g, "\n").trim();

function valid(input: DirectEmailInput) {
  const all = addresses([...input.to, ...input.cc, ...input.bcc]);
  return Boolean(
    all &&
    input.to.length > 0 &&
    all.includes(xun) &&
    !all.includes(account) &&
    new Set(all).size === all.length &&
    input.subject.trim() &&
    input.subject.length <= 1_000 &&
    input.body.trim() &&
    input.body.length <= 65_536 &&
    !/\b(?:attach(?:ed|ment|ing)|enclosed)\b/i.test(input.body) &&
    !/[\r\n]/.test(input.subject) &&
    (!input.thread || /^[\w.-]+$/.test(input.thread)),
  );
}

function plainMatches(html: string, approved: string, sent: boolean) {
  if (emailBodyToPlainText(html) === normalized(approved)) return true;
  // Sent messages may have a mail-client signature or quote appended to the approved text.
  if (!sent) return false;
  const suffix =
    /<(?:div|blockquote)[^>]*\b(?:gmail_signature|gmail_quote|sh-signature|sh-email-signature)\b/i.exec(
      html,
    );
  return Boolean(
    suffix && emailBodyToPlainText(html.slice(0, suffix.index)) === normalized(approved),
  );
}

function matches(input: DirectEmailInput, message: Data, sent: boolean) {
  const body = string(message.body);
  return (
    address(message.from) === account &&
    message.subject === input.subject &&
    sameAddresses(message.to, input.to) &&
    sameAddresses(message.cc, input.cc) &&
    sameAddresses(message.bcc, input.bcc) &&
    noAttachments(message.attachments) &&
    body !== undefined &&
    plainMatches(body, input.body, sent)
  );
}

// On a reply, Superhuman may merge its default recipients into the requested To/Cc
// when it first creates a draft. Only repair our own newly created reply, and only
// when all other approved fields match and no unrelated address was introduced.
function hasReplyRecipientDefaults(input: DirectEmailInput, draft: Data) {
  const to = addresses(draft.to);
  const cc = addresses(draft.cc);
  const intended = addresses([...input.to, ...input.cc]);
  if (!to || !cc || !intended || !sameAddresses(draft.bcc, input.bcc)) return false;
  const actual = new Set([...to, ...cc]);
  const allowed = new Set([...intended, account]);
  return (
    intended.every((email) => actual.has(email)) &&
    [...actual].every((email) => allowed.has(email)) &&
    matches(input, { ...draft, to: input.to, cc: input.cc }, false)
  );
}

function htmlBody(body: string) {
  return body
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/\r\n?/g, "\n")
    .replace(/\n/g, "<br>");
}

const formatter = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function easternParts(date: Date) {
  const part = Object.fromEntries(
    formatter.formatToParts(date).map(({ type, value }) => [type, value]),
  );
  return {
    year: Number(part.year),
    month: Number(part.month),
    day: Number(part.day),
    hour: Number(part.hour),
    minute: Number(part.minute),
  };
}

function quietSendAt(now: Date): string | undefined {
  const { year, month, day, hour } = easternParts(now);
  if (hour >= 8 && hour < 22) return undefined;
  const target = Date.UTC(year, month - 1, day + (hour >= 22 ? 1 : 0), 8);
  const local = easternParts(DateTime.toDateUtc(DateTime.makeUnsafe(target)));
  const apparent = Date.UTC(local.year, local.month - 1, local.day, local.hour, local.minute);
  return DateTime.formatIso(DateTime.makeUnsafe(target + (target - apparent)));
}

async function page(call: Call, name: string, field: string, args: Data) {
  const result: Data[] = [];
  const seen = new Set<string>();
  for (let cursor: string | undefined = undefined, count = 0; count < 8; count++) {
    const response = record(
      await call(name, { ...args, limit: 50, ...(cursor ? { cursor } : {}) }),
    );
    if (!response || !(response[field] === null || Array.isArray(response[field]))) {
      throw new Error("Incomplete mailbox inventory.");
    }
    const values = response[field] ?? [];
    if (!Array.isArray(values)) throw new Error("Invalid mailbox inventory.");
    for (const value of values) {
      const item = record(value);
      if (!item) throw new Error("Invalid mailbox item.");
      result.push(item);
    }
    cursor = string(response.next_cursor);
    if (!cursor) return result;
    if (seen.has(cursor)) throw new Error("Repeated mailbox page.");
    seen.add(cursor);
  }
  throw new Error("Incomplete mailbox inventory.");
}

async function readThread(call: Call, id: string) {
  const thread = record(
    await call("get_thread", {
      thread_id: id,
      include_comments: false,
      include_drafts: true,
      message_limit: 100,
    }),
  );
  if (!thread || thread.thread_id !== id || !Array.isArray(thread.messages)) {
    throw new Error("Unable to read the email thread.");
  }
  const messages = thread.messages.map(record);
  if (messages.some((m) => !m)) throw new Error("Invalid message.");
  return { thread, messages: messages.filter((m): m is Data => m !== undefined) };
}

function sentMatch(input: DirectEmailInput, messages: readonly Data[], threadId: string) {
  const message = messages.findLast((m) => {
    const labels = Array.isArray(m.labels) ? m.labels : [];
    return m.is_draft !== true && labels.includes("SENT") && matches(input, m, true);
  });
  return message
    ? {
        state: "sent" as const,
        threadId,
        ...(time(message.sent_at) ? { sentAt: time(message.sent_at)! } : {}),
      }
    : undefined;
}

async function status(call: Call, draftId: string, threadId: string | undefined) {
  const result = record(
    await call("get_draft_send_status", {
      draft_id: draftId,
      ...(threadId ? { thread_id: threadId } : {}),
    }),
  );
  if (!result || result.draft_id !== draftId) throw new Error("Invalid send status.");
  return result;
}

function disposition(
  result: Data,
  draftId: string,
  threadId?: string,
): DirectEmailResult | undefined {
  if (
    result.state === "closed" &&
    result.closed_reason === "delivered" &&
    string(result.message_id)
  ) {
    return { state: "sent", draftId, ...(threadId ? { threadId } : {}) };
  }
  if (result.state === "pending")
    return { state: "pending", draftId, ...(threadId ? { threadId } : {}) };
  return undefined;
}

async function readDraft(call: Call, id: string) {
  const draft = record(await call("get_draft", { draft_id: id }));
  if (!draft || draft.draft_id !== id || !string(draft.thread_id))
    throw new Error("Invalid draft.");
  return draft;
}

async function inspect(input: DirectEmailInput, call: Call) {
  const drafts = await page(
    call,
    "list_drafts",
    "drafts",
    input.thread ? { thread_id: input.thread } : {},
  );
  let reply: { readonly latestId: string; readonly thread: Data } | undefined;
  if (input.thread) {
    const { thread, messages } = await readThread(call, input.thread);
    const delivered = sentMatch(input, messages, input.thread);
    if (delivered) return { result: delivered };
    const latest = messages.findLast(
      (m) => m.is_draft !== true && !(Array.isArray(m.labels) && m.labels.includes("DRAFT")),
    );
    const latestId = string(latest?.message_id);
    if (!latest || !latestId)
      return { result: held("The reply thread has no verifiable latest message.") };
    const allowed = new Set([
      address(latest.from),
      ...(addresses(latest.to) ?? []),
      ...(addresses(latest.cc) ?? []),
      xun,
    ]);
    if (![...input.to, ...input.cc, ...input.bcc].every((v) => allowed.has(address(v)))) {
      return {
        result: held(
          "An approved recipient is not on the current conversation. Review it before sending.",
        ),
      };
    }
    reply = { latestId, thread };
  } else {
    const threads = await page(call, "list_threads", "threads", {
      subject_contains: input.subject,
    });
    for (const candidate of threads) {
      if (candidate.subject !== input.subject) continue;
      const id = string(candidate.thread_id);
      if (!id) throw new Error("Invalid conversation.");
      const { messages } = await readThread(call, id);
      const sent = sentMatch(input, messages, id);
      if (sent) return { result: sent };
    }
  }
  const candidates = drafts.filter((draft) =>
    input.thread ? draft.thread_id === input.thread : draft.subject === input.subject,
  );
  let existing: Data | undefined;
  for (const candidate of candidates) {
    const id = string(candidate.draft_id);
    if (!id) throw new Error("Invalid draft identity.");
    const draft = await readDraft(call, id);
    if (!matches(input, draft, false)) {
      if (input.thread || sameAddresses(draft.to, input.to)) {
        return {
          result: held(
            "An existing draft differs from the approved email. Review it in Superhuman.",
          ),
        };
      }
      continue;
    }
    const threadId = string(draft.thread_id)!;
    const scheduled = time(draft.scheduled_for);
    if (scheduled)
      return {
        result: { state: "scheduled" as const, draftId: id, threadId, scheduledFor: scheduled },
      };
    const current = await status(call, id, threadId);
    const outcome = disposition(current, id, threadId);
    if (outcome) return { result: outcome };
    if (current.state !== "idle" || existing) {
      return { result: uncertain("The matching draft's state is ambiguous. Check Superhuman.") };
    }
    if (reply && (threadId !== input.thread || draft.in_reply_to_message_id !== reply.latestId)) {
      return {
        result: held(
          "The existing reply is bound to an earlier message. Review the current conversation.",
        ),
      };
    }
    existing = draft;
  }
  if (reply?.thread.has_draft && !existing) {
    return {
      result: held("Superhuman reports another draft on the thread. Review it before sending."),
    };
  }
  if (reply && Array.isArray(reply.thread.labels) && reply.thread.labels.includes("SCHEDULED")) {
    return { result: held("The thread already has scheduled mail. Review it before sending.") };
  }
  return { reply, existing };
}

export async function checkDirectEmailStatus(
  input: DirectEmailInput,
  call: Call,
  known: KnownDraft = {},
): Promise<DirectEmailResult> {
  if (!valid(input)) return held("The approved envelope is not eligible for direct sending.");
  try {
    // A previously verified draft identity is authoritative even while mailbox search catches up.
    if (known.draftId) {
      const current = await status(call, known.draftId, known.threadId);
      const outcome = disposition(current, known.draftId, known.threadId);
      if (outcome) return outcome;
      const draft = await readDraft(call, known.draftId);
      if (!matches(input, draft, false))
        return uncertain("The draft changed. Review it in Superhuman.");
      const scheduled = time(draft.scheduled_for);
      if (scheduled)
        return {
          state: "scheduled",
          draftId: known.draftId,
          threadId: string(draft.thread_id)!,
          scheduledFor: scheduled,
        };
      if (current.state === "idle") return held("The exact draft is still unsent.");
    }
    const found = await inspect(input, call);
    if (found.result) return found.result;
    if (found.existing) return held("The exact draft is still unsent.");
    return uncertain("No verified send receipt found. Check Superhuman before retrying.");
  } catch {
    return uncertain("Superhuman could not verify the current email status.");
  }
}

export async function sendDirectEmail(
  input: DirectEmailInput,
  call: Call,
  options: Options = {},
): Promise<DirectEmailResult> {
  if (!valid(input)) return held("The approved envelope is not eligible for direct sending.");
  const now = options.now ?? (() => DateTime.toDateUtc(DateTime.nowUnsafe()));
  const wait = options.wait ?? ((ms) => Effect.runPromise(Effect.sleep(ms)));
  let draftId: string | undefined;
  let threadId: string | undefined;
  let mutationStarted = false;
  let verifiedExact = false;
  try {
    const found = await inspect(input, call);
    if (found.result) return found.result;
    if (found.existing) {
      draftId = string(found.existing.draft_id);
      threadId = string(found.existing.thread_id);
    } else {
      mutationStarted = true;
      const created = record(
        await call("create_or_update_draft", {
          from: account,
          to: input.to,
          cc: input.cc,
          bcc: input.bcc,
          subject: input.subject,
          body: htmlBody(input.body),
          ...(input.thread && found.reply
            ? { type: "reply", thread_id: input.thread, message_id: found.reply.latestId }
            : { type: "new" }),
        }),
      );
      const draft = record(created?.draft);
      draftId = string(draft?.draft_id);
      threadId = string(draft?.thread_id);
      if (!draftId || !threadId)
        return uncertain("The draft creation was not confirmed. Check Superhuman.");
    }
    if (!draftId || !threadId) return uncertain("The exact draft could not be identified.");
    let draft = await readDraft(call, draftId);
    // Creation can inject the reply sender (Yan or a Cc'd team member) into To.
    // The update path honors explicit recipient lists. Do not repair an existing
    // draft or any body/attachment/unknown-recipient drift.
    if (
      !found.existing &&
      input.thread &&
      found.reply &&
      threadId === input.thread &&
      draft.thread_id === threadId &&
      draft.in_reply_to_message_id === found.reply.latestId &&
      !draft.scheduled_for &&
      !matches(input, draft, false) &&
      hasReplyRecipientDefaults(input, draft)
    ) {
      const beforeUpdate = await status(call, draftId, threadId);
      if (beforeUpdate.state !== "idle")
        return { ...uncertain("The newly created draft is not idle."), draftId, threadId };
      const updated = record(
        await call("create_or_update_draft", {
          type: "reply",
          draft_id: draftId,
          thread_id: threadId,
          message_id: found.reply.latestId,
          from: account,
          to: input.to,
          cc: input.cc,
          bcc: input.bcc,
          subject: input.subject,
          body: htmlBody(input.body),
        }),
      );
      const saved = record(updated?.draft);
      if (saved?.draft_id !== draftId || saved.thread_id !== threadId)
        return { ...uncertain("The recipient correction was not confirmed."), draftId, threadId };
      draft = await readDraft(call, draftId);
    }
    if (
      !matches(input, draft, false) ||
      draft.thread_id !== threadId ||
      (input.thread &&
        (draft.thread_id !== input.thread ||
          draft.in_reply_to_message_id !== found.reply?.latestId)) ||
      draft.scheduled_for
    ) {
      return {
        ...held("The saved draft differs from the approved email. Review it in Superhuman."),
        draftId,
        threadId,
      };
    }
    verifiedExact = true;
    // Refetch the reply thread just before the irreversible call, rather than rely on the first read.
    if (input.thread && found.reply) {
      const { messages } = await readThread(call, input.thread);
      const sent = sentMatch(input, messages, input.thread);
      if (sent) return sent;
      const latest = messages.findLast(
        (m) => m.is_draft !== true && !(Array.isArray(m.labels) && m.labels.includes("DRAFT")),
      );
      if (latest?.message_id !== found.reply.latestId) {
        return {
          ...held("A newer email arrived on this thread. Review the reply again."),
          draftId,
          threadId,
        };
      }
    }
    const before = await status(call, draftId, threadId);
    const current = disposition(before, draftId, threadId);
    if (current) return current;
    if (before.state !== "idle")
      return { ...uncertain("The draft is not in a verified idle state."), draftId, threadId };
    const scheduledFor = quietSendAt(now());
    mutationStarted = true;
    const sent = record(
      await call("send_draft", {
        draft_id: draftId,
        ...(scheduledFor ? { send_at: scheduledFor } : {}),
      }),
    );
    if (scheduledFor) {
      const actual = time(sent?.scheduled_for);
      if (
        sent?.success === true &&
        sent.status === "scheduled" &&
        actual !== undefined &&
        Date.parse(actual) === Date.parse(scheduledFor)
      ) {
        return { state: "scheduled", draftId, threadId, scheduledFor: actual };
      }
      const saved = await readDraft(call, draftId);
      const savedTime = time(saved.scheduled_for);
      if (
        matches(input, saved, false) &&
        savedTime &&
        Date.parse(savedTime) === Date.parse(scheduledFor)
      ) {
        return { state: "scheduled", draftId, threadId, scheduledFor: savedTime };
      }
      return {
        ...uncertain("Superhuman did not confirm the scheduled send time."),
        draftId,
        threadId,
      };
    }
    // Superhuman's ordinary send has an undo window. Wait once to avoid claiming success while it is pending.
    const undoUntil = time(sent?.undo_expires_at);
    if (undoUntil) {
      const remaining = Math.max(0, Date.parse(undoUntil) - now().getTime() + 1_000);
      if (remaining <= 90_000) await wait(remaining);
    }
    const after = await status(call, draftId, threadId);
    const outcome = disposition(after, draftId, threadId);
    if (outcome?.state === "sent") {
      const sentAt = time(sent?.sent_at);
      return { ...outcome, ...(sentAt ? { sentAt } : {}) };
    }
    if (outcome) return outcome;
    return {
      ...uncertain("Superhuman did not confirm delivery. Check the mailbox before retrying."),
      draftId,
      threadId,
    };
  } catch {
    return {
      ...(mutationStarted
        ? uncertain(
            "Superhuman did not confirm the email operation. Check the mailbox before retrying.",
          )
        : held("Superhuman could not verify the current mailbox state. No send was attempted.")),
      ...(verifiedExact && draftId ? { draftId } : {}),
      ...(verifiedExact && threadId ? { threadId } : {}),
    };
  }
}
