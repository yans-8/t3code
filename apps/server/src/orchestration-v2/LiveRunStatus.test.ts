import { describe, expect, it } from "@effect/vitest";
import { isLiveRunStatusQuestion, liveRunStatusReply } from "./LiveRunStatus.ts";

describe("live run status", () => {
  it.each([
    "You are running on this now, right? You're not being blocked.",
    "Are you still working on this?",
    "What's the current status?",
    "How’s it going?",
    "Any updates?",
    "Are you blocked?",
  ])("recognizes a status-only question: %s", (question) => {
    expect(isLiveRunStatusQuestion(question)).toBe(true);
  });

  it.each([
    "Are you still working on this? Run the browser tests next.",
    "Status of the Atlas email?",
    "Make status questions show a visible reply.",
    "Add a status check.",
    "Are you blocked by a missing API key?",
  ])("keeps requests about the work on the existing path: %s", (question) => {
    expect(isLiveRunStatusQuestion(question)).toBe(false);
  });

  it("reports active work and user blockers distinctly", () => {
    expect(liveRunStatusReply({ status: "running" }, undefined, false)).toContain("still running");
    expect(liveRunStatusReply({ status: "running" }, { kind: "permission" }, false)).toContain(
      "waiting for your approval",
    );
    expect(liveRunStatusReply({ status: "waiting" }, { kind: "user_input" }, false)).toContain(
      "waiting for your answer",
    );
    expect(liveRunStatusReply({ status: "running" }, undefined, true)).toContain("stopping");
  });
});
