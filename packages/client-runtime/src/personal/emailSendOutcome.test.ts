import { describe, expect, it } from "vite-plus/test";
import { ThreadId, TurnItemId, type OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import { superhumanEvidence } from "@t3tools/shared/superhumanReceipt";
import * as DateTime from "effect/DateTime";

import { isAtlasDraft, parseEmailBlock } from "./emailCards.ts";
import {
  collectSuperhumanReceipts,
  isApprovedEmailCommand,
  readAtlasCommandOutcome,
  readEmailSendOutcome,
  receiptForEmail,
} from "./emailSendOutcome.ts";

const draft = parseEmailBlock(
  JSON.stringify({
    task_id: "task-one",
    code: "12345678",
    thread: "work-thread",
    subject: "Example",
    to: ["person@example.com"],
    body: "Approved message.",
  }),
);
if (!draft || !isAtlasDraft(draft)) throw new Error("Invalid fixture.");

describe("email send results", () => {
  it("associates a command with the exact task and edition", () => {
    expect(
      isApprovedEmailCommand(
        'python3 "folder with spaces/send_approved.py" task-one --approve 12345678',
        draft,
      ),
    ).toBe(true);
    expect(
      isApprovedEmailCommand("python3 send_approved.py task-one --approve 123456780", draft),
    ).toBe(false);
    expect(
      isApprovedEmailCommand("python3 send_approved.py task-two --approve 12345678", draft),
    ).toBe(false);
  });

  it("separates a failed approval command from a pending or confirmed delivery", () => {
    const sent = '{"state":"sent","draft_id":"draft","thread_id":"work-thread"}';
    expect(readAtlasCommandOutcome({ status: "running", output: sent }, draft)).toBeNull();
    expect(readAtlasCommandOutcome({ status: "completed", output: sent }, draft)).toEqual({
      state: "sent",
    });
    for (const status of ["interrupted", "failed", "cancelled"] as const) {
      expect(readAtlasCommandOutcome({ status, output: sent }, draft)).toEqual({
        state: "uncertain",
        reason: null,
      });
    }
    expect(
      readAtlasCommandOutcome({ status: "completed", exitCode: 1, output: sent }, draft),
    ).toEqual({ state: "uncertain", reason: null });
    expect(
      readAtlasCommandOutcome(
        {
          status: "completed",
          outputIndicatesFailure: true,
          output: '{"state":"held","reason":"Changed recipient"}',
        },
        draft,
      ),
    ).toEqual({ state: "held", reason: "Changed recipient" });
  });

  it("only shows a completed send from a matching command result", () => {
    expect(readEmailSendOutcome("Approved, I'll send it now.", draft)).toBeNull();
    expect(
      readEmailSendOutcome('{"state":"sent","draft_id":"draft","thread_id":"another"}', draft),
    ).toBeNull();
    expect(
      readEmailSendOutcome('{"state":"sent","draft_id":"draft","thread_id":"work-thread"}', draft),
    ).toEqual({ state: "sent" });
    expect(
      readEmailSendOutcome('{"state":"scheduled","scheduled_for":"invalid"}', draft),
    ).toBeNull();
    expect(
      readEmailSendOutcome('{"state":"scheduled","scheduled_for":"2026-11-30T13:00:00Z"}', draft),
    ).toEqual({ state: "scheduled", date: DateTime.makeUnsafe("2026-11-30T13:00:00Z") });
    expect(readEmailSendOutcome('{"state":"uncertain","reason":"Check mailbox"}', draft)).toEqual({
      state: "uncertain",
      reason: "Check mailbox",
    });
  });
});

const linkId = "account";
const draftId = "draft";
const emailThreadId = "mail-thread";
const reviewed = parseEmailBlock(
  JSON.stringify({
    subject: "Reviewed note",
    body: "The approved text.",
    to: ["person@example.com"],
    attachments: ["quote.pdf"],
    thread: emailThreadId,
  }),
)!;

function mailItem(
  tool: string,
  id: string,
  input: Record<string, unknown>,
  result: Record<PropertyKey, unknown>,
): OrchestrationV2ProjectedTurnItem {
  const toolName = `codex_apps.superhuman_mail.${tool}`;
  const threadId = ThreadId.make("chat");
  const itemId = TurnItemId.make(id);
  const wireReceipt = superhumanEvidence(toolName, input, result);
  return {
    position: 0,
    visibility: "local",
    sourceThreadId: threadId,
    sourceItemId: itemId,
    item: {
      id: itemId,
      threadId,
      runId: null,
      nodeId: null,
      providerThreadId: null,
      providerTurnId: null,
      nativeItemRef: null,
      parentItemId: null,
      ordinal: 1,
      status: "completed",
      title: null,
      startedAt: null,
      completedAt: null,
      updatedAt: DateTime.makeUnsafe("2026-11-29T20:00:00Z"),
      type: "dynamic_tool",
      toolName,
      input,
      output: wireReceipt === undefined ? undefined : { superhumanReceipt: wireReceipt },
    },
  };
}

function savedDraft(id = draftId, body = "<p>The approved text.</p>") {
  return mailItem(
    "create_or_update_draft",
    id,
    { link_id: linkId },
    {
      draft: {
        draft_id: id,
        thread_id: emailThreadId,
        subject: reviewed.subject,
        body,
        to: [{ email: "person@EXAMPLE.COM" }],
        attachments: [{ name: "quote.pdf" }],
      },
    },
  );
}

const pendingSend = mailItem(
  "send_draft",
  "send",
  { link_id: linkId, draft_id: draftId },
  {
    success: true,
    message_id: "message",
    status: "pending_undo",
    undo_token: "undo",
  },
);
const delivered = mailItem(
  "get_draft_send_status",
  "delivered",
  { link_id: linkId, draft_id: draftId },
  { state: "closed", closed_reason: "delivered", draft_id: draftId, message_id: "message" },
);

describe("Superhuman receipts", () => {
  it("matches a verified send while keeping pending, unrelated, changed, or ambiguous drafts open", () => {
    const draftItem = savedDraft();
    expect(
      JSON.stringify(draftItem.item.type === "dynamic_tool" && draftItem.item.output),
    ).not.toMatch(/approved text|person@|quote\.pdf|mail-thread/);
    expect(
      receiptForEmail(collectSuperhumanReceipts([draftItem, pendingSend]), reviewed),
    ).toBeNull();
    const receipts = collectSuperhumanReceipts([draftItem, pendingSend, delivered]);
    expect(receiptForEmail(receipts, reviewed)).toEqual({ state: "sent" });
    expect(receiptForEmail(receipts, { ...reviewed, attachments: [] })).toBeNull();
    expect(receiptForEmail(receipts, { ...reviewed, thread: "other-thread" })).toBeNull();
    expect(
      receiptForEmail(
        collectSuperhumanReceipts([draftItem, delivered, savedDraft("second")]),
        reviewed,
      ),
    ).toBeNull();
    expect(
      receiptForEmail(
        collectSuperhumanReceipts([draftItem, delivered, savedDraft(draftId, "Changed.")]),
        reviewed,
      ),
    ).toBeNull();
  });

  it("keeps older hosts and errored projections unconfirmed", () => {
    if (delivered.item.type !== "dynamic_tool") throw new Error("Invalid fixture.");
    const older = { ...delivered, item: { ...delivered.item, output: { messageId: "message" } } };
    const error = {
      ...delivered,
      item: { ...delivered.item, output: { ...(delivered.item.output as object), isError: true } },
    };
    expect(receiptForEmail(collectSuperhumanReceipts([savedDraft(), older]), reviewed)).toBeNull();
    expect(receiptForEmail(collectSuperhumanReceipts([savedDraft(), error]), reviewed)).toBeNull();
  });

  it("shows explicit scheduling and clears a cancelled or unrelated send", () => {
    const schedule = mailItem(
      "send_draft",
      "schedule",
      { link_id: linkId, draft_id: draftId },
      {
        success: true,
        message_id: "message",
        status: "scheduled",
        scheduled_for: "2026-11-30T13:00:00Z",
      },
    );
    const idle = mailItem(
      "get_draft_send_status",
      "idle",
      { link_id: linkId, draft_id: draftId },
      { state: "idle", draft_id: draftId },
    );
    const other = mailItem(
      "send_draft",
      "wrong",
      { link_id: "other-account", draft_id: draftId },
      {
        success: true,
        message_id: "message",
        status: "sent",
      },
    );
    expect(receiptForEmail(collectSuperhumanReceipts([savedDraft(), schedule]), reviewed)).toEqual({
      state: "scheduled",
      date: DateTime.makeUnsafe("2026-11-30T13:00:00Z"),
    });
    expect(
      receiptForEmail(collectSuperhumanReceipts([savedDraft(), schedule, idle]), reviewed),
    ).toBeNull();
    expect(receiptForEmail(collectSuperhumanReceipts([savedDraft(), other]), reviewed)).toBeNull();
  });
});
