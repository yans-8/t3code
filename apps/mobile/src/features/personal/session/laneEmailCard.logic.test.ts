import { describe, expect, it } from "vite-plus/test";

import {
  laneApprovePrompt,
  laneRevisionPrompt,
  laneSkipPrompt,
  parseLaneEmailDraft,
} from "./laneEmailCard.logic";

const atlasSource = JSON.stringify({
  subject: "Re: Mailers",
  to: "kay@example.com",
  body: "Hi Kay",
  task_id: "abc-123",
  code: "K7Q",
  thread: "thread-1",
});

describe("parseLaneEmailDraft", () => {
  it("reads JSON fences and header fences", () => {
    expect(parseLaneEmailDraft(atlasSource)).toMatchObject({
      subject: "Re: Mailers",
      to: ["kay@example.com"],
      taskId: "abc-123",
      code: "K7Q",
    });
    expect(
      parseLaneEmailDraft("To: a@b.c, d@e.f\nSubject: Samples\nCc: x@y.z\n\nHi there\n\nThanks"),
    ).toMatchObject({
      subject: "Samples",
      to: ["a@b.c", "d@e.f"],
      cc: ["x@y.z"],
      body: "Hi there\n\nThanks",
      taskId: null,
    });
    expect(parseLaneEmailDraft("  ")).toBeNull();
    expect(parseLaneEmailDraft("{not json")).toBeNull();
  });
});

describe("lane email prompts", () => {
  it("runs the approved send for an Atlas draft and keeps it for later on Skip", () => {
    const draft = parseLaneEmailDraft(atlasSource)!;
    expect(laneApprovePrompt(draft)).toContain("send_approved.py abc-123 --approve K7Q");
    expect(laneSkipPrompt(draft)).toBe(
      'Skip for now: "Re: Mailers" (task abc-123). Keep it for a later batch.',
    );
    expect(laneRevisionPrompt(draft, { subject: "Re: Mailers", body: "Hi Kay," })).toContain(
      "Revise the draft for task abc-123",
    );
  });

  it("sends a plain draft exactly and sends an edit back for approval", () => {
    const draft = parseLaneEmailDraft(
      '{"subject": "Hi", "to": "a@b.c", "thread": "t", "body": "x"}',
    )!;
    expect(laneSkipPrompt(draft)).toBeNull();
    expect(laneApprovePrompt(draft)).toContain('```email\n{"subject": "Hi"');
    const revision = laneRevisionPrompt(draft, { subject: "Hello", body: "y" });
    expect(revision).toContain("This edit is not an approval");
    expect(revision).toContain('"thread": "t"');
    expect(revision).toContain('"subject": "Hello"');
  });
});
