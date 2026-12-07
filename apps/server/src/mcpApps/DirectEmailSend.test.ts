import * as DateTime from "effect/DateTime";
import { describe, expect, it } from "vite-plus/test";
import {
  checkDirectEmailStatus,
  sendDirectEmail,
  type DirectEmailInput,
} from "./DirectEmailSend.ts";

const approved: DirectEmailInput = {
  thread: "thread-one",
  subject: "Re: Samples",
  to: ["buyer@example.com"],
  cc: ["xun@operatingcrew.com"],
  bcc: [],
  body: "Hey,\n\nSamples & cartons are ready.\n\nYan",
};

function mailbox(input: DirectEmailInput = approved) {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const inboxThread = input.thread ?? "new-thread";
  let draft: Record<string, unknown> | undefined;
  let delivered = false;
  let pending = false;
  let scheduled: string | undefined;
  let addedRecipient = false;
  let autoReplyRecipient: string | undefined;
  let ignoreRecipientCorrection = false;
  let unknownSend = false;
  const lastMessage = {
    message_id: "message-one",
    from: input.to[0],
    to: ["yan@operatingcrew.com"],
    cc: [],
    is_draft: false,
  };
  const read = async (name: string, args: Record<string, unknown>) => {
    calls.push([name, args]);
    switch (name) {
      case "list_drafts":
        return { drafts: draft && !delivered ? [draft] : [] };
      case "list_threads":
        return { threads: delivered ? [{ thread_id: inboxThread, subject: input.subject }] : [] };
      case "get_thread":
        return {
          thread_id: inboxThread,
          messages: [
            lastMessage,
            ...(draft && !delivered ? [{ ...draft, is_draft: true }] : []),
            ...(delivered && draft
              ? [{ ...draft, is_draft: false, labels: ["SENT"], sent_at: "2026-12-07T20:00:00Z" }]
              : []),
          ],
          has_draft: !!draft && !delivered,
        };
      case "create_or_update_draft":
        draft = {
          ...args,
          thread_id: inboxThread,
          draft_id: "draft-one",
          in_reply_to_message_id: args.message_id,
          ...(addedRecipient ? { cc: [...input.cc, "another@example.com"] } : {}),
          ...(autoReplyRecipient && (!args.draft_id || ignoreRecipientCorrection)
            ? { to: [autoReplyRecipient, ...input.to] }
            : {}),
        };
        return { draft };
      case "get_draft":
        return { ...draft, ...(scheduled ? { scheduled_for: scheduled } : {}) };
      case "get_draft_send_status":
        return {
          draft_id: "draft-one",
          state: delivered ? "closed" : pending ? "pending" : "idle",
          ...(delivered ? { closed_reason: "delivered", message_id: "draft-one" } : {}),
        };
      case "send_draft":
        if (unknownSend) throw new Error("Lost connection");
        if (typeof args.send_at === "string") {
          scheduled = args.send_at;
          return { success: true, status: "scheduled", scheduled_for: scheduled };
        }
        pending = true;
        return {
          success: true,
          status: "pending_undo",
          sent_at: "2026-12-07T20:00:00Z",
          undo_expires_at: "2026-12-07T20:00:00Z",
        };
      default:
        throw new Error("Unexpected call " + name);
    }
  };
  return {
    read,
    calls,
    clock: {
      now: () => DateTime.toDateUtc(DateTime.makeUnsafe("2026-12-07T19:59:00Z")),
      wait: async () => {
        delivered = true;
        pending = false;
      },
    },
    addUnapprovedRecipient: () => {
      addedRecipient = true;
    },
    injectReplyRecipient: (email: string, ignoreCorrection = false) => {
      autoReplyRecipient = email;
      ignoreRecipientCorrection = ignoreCorrection;
    },
    loseSendResponse: () => {
      unknownSend = true;
    },
    completeSend: () => {
      delivered = true;
      pending = false;
    },
    createExisting: (body: string) => {
      draft = {
        ...input,
        from: "yan@operatingcrew.com",
        draft_id: "draft-one",
        thread_id: inboxThread,
        in_reply_to_message_id: "message-one",
        body,
      };
    },
    writes: () => calls.filter(([name]) => name === "send_draft"),
  };
}

describe("direct approved Superhuman sends", () => {
  it("verifies the exact reply and does not resend after delivery", async () => {
    const mail = mailbox();
    expect(await sendDirectEmail(approved, mail.read, mail.clock)).toEqual({
      state: "sent",
      draftId: "draft-one",
      threadId: "thread-one",
      sentAt: "2026-12-07T20:00:00Z",
    });
    expect(mail.calls.find(([name]) => name === "create_or_update_draft")?.[1]).toMatchObject({
      thread_id: "thread-one",
      message_id: "message-one",
      to: approved.to,
      cc: approved.cc,
      body: "Hey,<br><br>Samples &amp; cartons are ready.<br><br>Yan",
    });
    expect((await sendDirectEmail(approved, mail.read, mail.clock)).state).toBe("sent");
    expect(mail.writes()).toHaveLength(1);
  });

  it("schedules for the correct Eastern date, including the DST transition", async () => {
    for (const [now, next] of [
      ["2026-12-07T03:00:00Z", "2026-12-07T13:00:00.000Z"],
      ["2026-12-07T12:00:00Z", "2026-12-07T13:00:00.000Z"],
      ["2026-03-08T03:00:00Z", "2026-03-08T12:00:00.000Z"],
    ]) {
      const mail = mailbox();
      const result = await sendDirectEmail(approved, mail.read, {
        now: () => DateTime.toDateUtc(DateTime.makeUnsafe(now!)),
        wait: async () => {
          throw new Error("Scheduled sends must not wait.");
        },
      });
      expect(result).toMatchObject({ state: "scheduled", scheduledFor: next });
      expect(mail.writes()).toHaveLength(1);
      expect((await sendDirectEmail(approved, mail.read, mail.clock)).state).toBe("scheduled");
      expect(mail.writes()).toHaveLength(1);
    }
  });

  it("holds a mismatched draft or unexpectedly changed recipients instead of sending", async () => {
    const mail = mailbox();
    mail.createExisting("Not the approved body.");
    expect((await sendDirectEmail(approved, mail.read, mail.clock)).state).toBe("held");
    expect(mail.writes()).toHaveLength(0);
    const altered = mailbox();
    altered.addUnapprovedRecipient();
    expect((await sendDirectEmail(approved, altered.read, altered.clock)).state).toBe("held");
    expect(altered.writes()).toHaveLength(0);
  });

  it.each(["yan@operatingcrew.com", "xun@operatingcrew.com"])(
    "corrects a freshly created reply with injected default recipient %s",
    async (extra) => {
      const mail = mailbox();
      mail.injectReplyRecipient(extra);
      expect((await sendDirectEmail(approved, mail.read, mail.clock)).state).toBe("sent");
      const updates = mail.calls.filter(([name]) => name === "create_or_update_draft");
      expect(updates).toHaveLength(2);
      expect(updates[1]?.[1]).toMatchObject({
        draft_id: "draft-one",
        thread_id: "thread-one",
        message_id: "message-one",
        to: approved.to,
        cc: approved.cc,
        bcc: approved.bcc,
        body: "Hey,<br><br>Samples &amp; cartons are ready.<br><br>Yan",
      });
      expect(mail.writes()).toHaveLength(1);
    },
  );

  it("holds if the provider still injects a recipient after correction", async () => {
    const mail = mailbox();
    mail.injectReplyRecipient("yan@operatingcrew.com", true);
    expect((await sendDirectEmail(approved, mail.read, mail.clock)).state).toBe("held");
    expect(mail.calls.filter(([name]) => name === "create_or_update_draft")).toHaveLength(2);
    expect(mail.writes()).toHaveLength(0);
  });

  it("does not mark an undo-window send as sent and can check that same draft without writing", async () => {
    const mail = mailbox();
    const result = await sendDirectEmail(approved, mail.read, {
      ...mail.clock,
      wait: async () => {},
    });
    expect(result).toMatchObject({ state: "pending", draftId: "draft-one" });
    expect((await sendDirectEmail(approved, mail.read, mail.clock)).state).toBe("pending");
    mail.completeSend();
    expect(await checkDirectEmailStatus(approved, mail.read, result)).toMatchObject({
      state: "sent",
    });
    expect(mail.writes()).toHaveLength(1);
  });

  it("holds an uncertain transport response with its draft identity and offers a read-only status check", async () => {
    const mail = mailbox();
    mail.loseSendResponse();
    const result = await sendDirectEmail(approved, mail.read, mail.clock);
    expect(result).toMatchObject({
      state: "uncertain",
      threadId: "thread-one",
      draftId: "draft-one",
    });
    expect(await checkDirectEmailStatus(approved, mail.read, result)).toMatchObject({
      state: "held",
    });
    expect(mail.writes()).toHaveLength(1);
  });

  it("creates one new mail and finds its verified delivery on repeated approval", async () => {
    const input = { ...approved, thread: null };
    const mail = mailbox(input);
    expect((await sendDirectEmail(input, mail.read, mail.clock)).state).toBe("sent");
    expect(mail.calls.find(([name]) => name === "create_or_update_draft")?.[1]).toMatchObject({
      type: "new",
    });
    expect((await sendDirectEmail(input, mail.read, mail.clock)).state).toBe("sent");
    expect(mail.writes()).toHaveLength(1);
  });
});
