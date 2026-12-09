import { describe, expect, it } from "vite-plus/test";

import {
  approveAllPrompt,
  approvePrompt,
  atlasRevisionPrompt,
  emailBodyParts,
  emailBodyToPlainText,
  emailCardKey,
  emailRevisionHistory,
  emailVersion,
  emailDraftsInMarkdown,
  isAtlasDraft,
  isEasternQuietHours,
  parseEmailBlock,
  plainRevisionPrompt,
  sendPrompt,
  skipPrompt,
  uniqueAtlasDrafts,
  easternHourByRuleForTest,
  emailFenceSources,
  type AtlasEmailDraft,
} from "./emailCards.ts";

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

function atlasDraft(): AtlasEmailDraft {
  const draft = parseEmailBlock(atlasJson);
  if (draft === null || !isAtlasDraft(draft)) throw new Error("Expected an Atlas draft");
  return draft;
}

it("keeps exact revisions even if the draft repeats the same code", () => {
  const original = JSON.parse(atlasJson);
  const revised = { ...original, attachments: ["revised.pdf"] };
  const fence = (draft: typeof original) => ["```email", JSON.stringify(draft), "```"].join("\n");
  const history = emailRevisionHistory([fence(original), fence(original), fence(revised)]);
  const versions = history.get(original.task_id)!;
  expect(versions).toHaveLength(2);
  expect(versions[0]!.code).toBe(versions[1]!.code);
  expect(emailVersion(versions[0]!)).not.toBe(emailVersion(versions[1]!));
});

describe("parseEmailBlock", () => {
  it("reads the JSON form", () => {
    const draft = atlasDraft();
    expect(draft).toMatchObject({
      title: "Hulken · Packaging · Retail bag: reply to Lili",
      subject: "Retail bag samples",
      to: ["lili@hulken.com"],
      cc: ["xun@operatingcrew.com"],
      bcc: [],
      body: "Hi Lili,\nSamples ship Monday.\nThanks",
      thread: "thr_123",
      threadUrl: "https://mail.superhuman.com/thread/thr_123",
      attachments: ["quote.pdf"],
      taskId: "fa3bae78",
      code: "K7Q2",
      send: "now",
      sourceUrl: null,
    });
  });

  it("reads the header form in any order and case", () => {
    const draft = parseEmailBlock(
      "subject: Follow-up\nTO: kay@example.com\nCc: xun@operatingcrew.com\nThread: abc\n\nHi Kay,\n\nCould you send the invoices?\n",
    );
    expect(draft).toMatchObject({
      subject: "Follow-up",
      to: ["kay@example.com"],
      cc: ["xun@operatingcrew.com"],
      thread: "abc",
      threadUrl: null,
      body: "Hi Kay,\n\nCould you send the invoices?",
      taskId: null,
    });
    expect(draft && isAtlasDraft(draft)).toBe(false);
  });

  it("treats a header thread link as the thread URL", () => {
    expect(
      parseEmailBlock("To: a@b.co\nThread: https://mail.superhuman.com/t/1\n\nHi"),
    ).toMatchObject({ thread: null, threadUrl: "https://mail.superhuman.com/t/1" });
  });

  it("fills missing fields with empty values", () => {
    expect(parseEmailBlock('{"to":"a@b.co"}')).toMatchObject({
      subject: "",
      to: ["a@b.co"],
      cc: [],
      body: "",
      attachments: [],
      title: null,
    });
    expect(parseEmailBlock("Subject: Only a subject")).toMatchObject({
      subject: "Only a subject",
      to: [],
      body: "",
    });
  });

  it("accepts strings or arrays for recipients and ignores wrong types", () => {
    expect(
      parseEmailBlock(
        JSON.stringify({ subject: "s", to: "a@b.co", cc: ["c@d.co", 4, "", null], bcc: { x: 1 } }),
      ),
    ).toMatchObject({ to: ["a@b.co"], cc: ["c@d.co", "4"], bcc: [] });
  });

  it("does not treat a malformed task or code as an Atlas draft", () => {
    const draft = parseEmailBlock(
      JSON.stringify({ subject: "s", to: "a@b.co", task_id: "x; rm -rf ~", code: "1" }),
    );
    expect(draft && isAtlasDraft(draft)).toBe(false);
  });

  it.each([
    "",
    "   ",
    "not an email",
    "{not json",
    "[1, 2]",
    '"just a string"',
    '{"body":"no subject or recipient"}',
    "To: a@b.co\nHello there\n\nBody",
    "Hi Lili,\n\nThanks",
  ])("returns null for %j", (source) => {
    expect(parseEmailBlock(source)).toBeNull();
  });
});

describe("emailBodyToPlainText", () => {
  it("turns breaks into newlines and strips other tags", () => {
    expect(
      emailBodyToPlainText(
        '<p>Hi &amp; welcome</p><p>Line<br>two <a href="x" onclick="evil()">link</a></p><script>x</script>',
      ),
    ).toBe("Hi & welcome\nLine\ntwo link");
  });

  it("keeps comparisons that are not tags", () => {
    expect(emailBodyToPlainText("If a < b and c > d")).toBe("If a < b and c > d");
  });
});

describe("emailBodyParts", () => {
  it("bolds markdown and strong headers, strips markers and turns <br> into newlines", () => {
    expect(emailBodyParts("Hi Ana,\n\n**Pricing**\nA<br>B <strong>Next steps</strong>")).toEqual([
      { text: "Hi Ana,\n\n", bold: false },
      { text: "Pricing", bold: true },
      { text: "\nA", bold: false },
      { text: "\n", bold: false },
      { text: "B ", bold: false },
      { text: "Next steps", bold: true },
    ]);
  });

  it("leaves a lone marker as plain text", () => {
    expect(emailBodyParts("a lone **marker stays")).toEqual([
      { text: "a lone **marker stays", bold: false },
    ]);
  });
});

describe("emailDraftsInMarkdown", () => {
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
    expect(
      emailDraftsInMarkdown(markdown).map((draft: { readonly subject: string }) => draft.subject),
    ).toEqual(["Retail bag samples", "Second"]);
  });
});

describe("emailCardKey", () => {
  it("keys Atlas drafts by task and code and others by content", () => {
    expect(emailCardKey(atlasDraft())).toBe("task:fa3bae78:K7Q2");
    const plain = parseEmailBlock("To: a@b.co\nSubject: Hi\n\nBody");
    const same = parseEmailBlock('{"to":"a@b.co","subject":"Hi","body":"Body"}');
    const other = parseEmailBlock("To: a@b.co\nSubject: Hi\n\nOther body");
    if (!plain || !same || !other) throw new Error("Expected drafts");
    expect(emailCardKey(plain)).toBe(emailCardKey(same));
    expect(emailCardKey(plain)).not.toBe(emailCardKey(other));
  });
});

describe("prompts", () => {
  it("builds the Atlas approve, approve all, and skip messages", () => {
    const draft = atlasDraft();
    expect(approvePrompt(draft)).toBe(
      'Approved: "Retail bag samples" to lili@hulken.com. Run the approved send for task fa3bae78 with code K7Q2 (send_approved.py fa3bae78 --approve K7Q2); it applies the 10pm-8am Eastern schedule rule. Report sent or scheduled.',
    );
    expect(approveAllPrompt([draft, { ...draft, taskId: "b2", code: "Z9" }])).toBe(
      [
        "Approved these exact versions; run each through the approved send flow and report sent or scheduled:",
        '- "Retail bag samples" to lili@hulken.com: send_approved.py fa3bae78 --approve K7Q2',
        '- "Retail bag samples" to lili@hulken.com: send_approved.py b2 --approve Z9',
      ].join("\n"),
    );
    expect(skipPrompt(draft)).toBe(
      'Skip for now: "Retail bag samples" (task fa3bae78). Keep it for a later batch.',
    );
  });

  it("fences an edited body longer than any backticks inside it", () => {
    const prompt = atlasRevisionPrompt(atlasDraft(), {
      subject: "New subject",
      body: "Use ```code``` here",
    });
    expect(prompt).toBe(
      [
        'Revise the draft for task fa3bae78 ("Retail bag samples"). Save this exact version in Atlas and show it again with its new approval code. Do not send it.',
        "Subject: New subject",
        "````text\nUse ```code``` here\n````",
      ].join("\n\n"),
    );
  });

  it("sends plain edits and sends back as email blocks that parse to the same draft", () => {
    const draft = parseEmailBlock("To: a@b.co\nCc: c@d.co\nSubject: Hi\n\nBody");
    if (!draft) throw new Error("Expected a draft");
    const edited = { subject: "Hi again", body: "New body" };
    for (const [prompt, expected] of [
      [plainRevisionPrompt(draft, edited), { ...draft, ...edited }],
      [sendPrompt(draft), draft],
    ] as const) {
      expect(emailDraftsInMarkdown(prompt)).toEqual([expected]);
    }
    expect(sendPrompt(draft).startsWith("Approved: send this exact email through Superhuman")).toBe(
      true,
    );
    expect(plainRevisionPrompt(draft, edited)).toContain("do not send it");
  });
});

describe("emailFenceSources", () => {
  it("reads tilde fences and info strings with extra words", () => {
    expect(emailFenceSources("~~~Email draft\nTo: a@b.co\n~~~\n```email\nx\n```")).toEqual([
      "To: a@b.co",
      "x",
    ]);
  });

  it("does not end a fence on a shorter closing run", () => {
    expect(emailFenceSources("````email\nTo: a@b.co\n```\nstill body\n````")).toEqual([
      "To: a@b.co\n```\nstill body",
    ]);
  });
});

describe("isEasternQuietHours", () => {
  it.each([
    ["2026-11-28T02:59:00Z", false],
    ["2026-11-28T03:00:00Z", true],
    ["2026-11-28T12:59:00Z", true],
    ["2026-11-28T13:00:00Z", false],
    ["2026-07-01T11:59:00Z", true],
    ["2026-07-01T12:00:00Z", false],
    ["2026-07-02T01:59:00Z", false],
    ["2026-07-02T02:00:00Z", true],
  ])("at %s is %s", (iso, expected) => {
    expect(isEasternQuietHours(Date.parse(iso))).toBe(expected);
    const hour = easternHourByRuleForTest(Date.parse(iso));
    expect(hour >= 22 || hour < 8).toBe(expected);
  });
});

describe("uniqueAtlasDrafts", () => {
  it("keeps the first of each Atlas draft and drops plain ones", () => {
    const atlas = atlasDraft();
    const plain = parseEmailBlock("To: a@b.co\nSubject: Hi\n\nBody");
    if (!plain) throw new Error("Expected a draft");
    const other = { ...atlas, code: "Z9" };
    expect(uniqueAtlasDrafts([atlas, plain, atlas, other])).toEqual([atlas, other]);
  });
});
