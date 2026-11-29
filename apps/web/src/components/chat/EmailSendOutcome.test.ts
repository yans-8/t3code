import { describe, expect, it } from "vite-plus/test";

import { isAtlasDraft, parseEmailBlock } from "./EmailCard.logic";
import { isApprovedEmailCommand, readEmailSendOutcome } from "./EmailSendOutcome";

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
    ).toEqual({ state: "scheduled", date: new Date("2026-11-30T13:00:00Z") });
    expect(readEmailSendOutcome('{"state":"uncertain","reason":"Check mailbox"}', draft)).toEqual({
      state: "uncertain",
      reason: "Check mailbox",
    });
  });
});
