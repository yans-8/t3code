import { describe, expect, it } from "vite-plus/test";
import { changedWords, emailRevision } from "./EmailRevisions";
import { parseEmailBlock } from "./EmailCard.logic";

const earlier = parseEmailBlock(
  JSON.stringify({
    task_id: "acme",
    code: "first",
    thread: "mail",
    to: "sample@example.com",
    subject: "Samples",
    body: "Ships Dec 8.",
  }),
)!;
const later = { ...earlier, code: "second", body: "Ships Dec 9." };

describe("email revision history", () => {
  it("compares full versions and closes earlier approval targets", () => {
    const history = new Map([["task:acme", [earlier, later]]]);
    expect(emailRevision(history, later)).toEqual({
      previous: earlier,
      superseded: false,
      ambiguousCode: false,
    });
    expect(emailRevision(history, earlier).superseded).toBe(true);
    expect(changedWords(earlier.body, later.body)).toEqual({
      before: "Ships Dec ",
      removed: "8.",
      added: "9.",
      after: "",
    });
  });
  it("requires a new approval code when changed mail reuses the previous one", () => {
    const ambiguous = { ...later, code: earlier.code };
    expect(
      emailRevision(new Map([["task:acme", [earlier, ambiguous]]]), ambiguous).ambiguousCode,
    ).toBe(true);
  });
});
