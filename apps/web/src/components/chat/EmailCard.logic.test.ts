import { describe, expect, it } from "vite-plus/test";

import { findEmailDrafts } from "./EmailCard.logic";

const atlasJson = JSON.stringify({
  title: "Hulken · Packaging · Retail bag: reply to Lili",
  subject: "Retail bag samples",
  to: ["lili@hulken.com"],
  cc: "xun@operatingcrew.com",
  body: "Hi Lili,<br>Samples ship Monday.<br/><b>Thanks</b>",
  thread: "thr_123",
  thread_url: "https://mail.superhuman.com/thread/thr_123",
  attachments: ["quote.pdf"],
  task_id: "fa3bae78",
  code: "K7Q2",
  send: "now",
  source_url: "javascript:alert(1)",
});

describe("findEmailDrafts", () => {
  it("lists every email fence in order and skips other code", () => {
    const markdown = [
      "Two drafts:",
      "```email",
      atlasJson,
      "```",
      "```json",
      '{"subject":"not a card","to":"x@y.z"}',
      "```",
      "- item",
      "",
      "  ```email",
      "  To: kay@example.com",
      "  Subject: Second",
      "",
      "  Hi",
      "  ```",
      "```email",
      "garbage",
      "```",
    ].join("\n");
    expect(findEmailDrafts(markdown).map((draft) => draft.subject)).toEqual([
      "Retail bag samples",
      "Second",
    ]);
  });
});
