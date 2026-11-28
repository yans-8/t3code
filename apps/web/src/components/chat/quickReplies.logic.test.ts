import { MessageId, RunId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { TimelineEntry } from "../../session-logic";
import {
  asksBeforeOutwardAction,
  autoContinueRunKey,
  canChainAutoContinue,
  isPlainContinuation,
  lastAssistantMessageText,
  MAX_AUTO_CONTINUE_CHAIN,
  quickReplyPrompts,
  readAutoContinueState,
  setAutoContinueChain,
  settleAutoContinueRun,
  subscribeAutoContinue,
} from "./quickReplies.logic";

describe("isPlainContinuation", () => {
  it.each([
    "go",
    "Go.",
    "go ahead",
    "Go ahead!",
    "continue",
    "Continue please",
    "please continue",
    "keep going",
    "Carry on.",
    "yes",
    "Yes please",
    "yes, please go ahead",
    "yep",
    "proceed",
    "do it",
    "Sounds good, go ahead.",
    "ok continue",
    "Okay, continue",
    "  let's go  ",
    "Yeah go for it",
  ])("accepts %j", (text) => {
    expect(isPlainContinuation(text)).toBe(true);
  });

  it.each([
    "",
    "status",
    "yes, and also update the README",
    "continue with the migration",
    "go ahead and send the email",
    "push it",
    "ship it",
    "deploy",
    "no",
    "don't continue",
    "yes but skip the tests",
  ])("rejects %j", (text) => {
    expect(isPlainContinuation(text)).toBe(false);
  });
});

describe("asksBeforeOutwardAction", () => {
  it("blocks a final question about sending", () => {
    expect(asksBeforeOutwardAction("Draft is ready.\n\nShould I send it to Kay now?")).toBe(true);
  });

  it("blocks a final question whose action is named earlier", () => {
    expect(
      asksBeforeOutwardAction(
        "Here is the email draft:\n\nHi Kay, ...\n\nWant me to go ahead with this one?",
      ),
    ).toBe(true);
  });

  it.each([
    "Ready to deploy. Do you want me to continue?",
    "I can merge the PR once checks pass. Shall I?",
    "This will delete 40 files. Confirm and I will proceed.",
    "Buying the label costs $12. Approve to continue.",
    "I'll schedule the post for 8am, ok?",
    "Should I archive the old threads?",
    "Want me to push the branch?",
  ])("blocks %j", (text) => {
    expect(asksBeforeOutwardAction(text)).toBe(true);
  });

  it.each([
    "Tests pass. Next I will refactor the parser.",
    "Should I keep refactoring the parser?",
    "I sent the email earlier.\n\nThe parser refactor is done.",
    "",
  ])("allows %j", (text) => {
    expect(asksBeforeOutwardAction(text)).toBe(false);
  });
});

describe("quickReplyPrompts", () => {
  it("puts the predicted prompt first", () => {
    expect(quickReplyPrompts("Run the tests")).toEqual(["Run the tests", "Go", "Status"]);
  });

  it("shows only the fixed replies without a prediction", () => {
    expect(quickReplyPrompts(null)).toEqual(["Go", "Status"]);
    expect(quickReplyPrompts("   ")).toEqual(["Go", "Status"]);
  });

  it("drops a fixed reply the prediction already is", () => {
    expect(quickReplyPrompts("go.")).toEqual(["go.", "Status"]);
  });
});

describe("lastAssistantMessageText", () => {
  const message = (
    id: string,
    role: "user" | "assistant",
    runId: RunId | null,
    text: string,
  ): TimelineEntry => ({
    id,
    kind: "message",
    createdAt: "2026-11-28T00:00:00.000Z",
    message: {
      id: MessageId.make(id),
      role,
      text,
      runId,
      streaming: false,
      createdAt: "2026-11-28T00:00:00.000Z",
      updatedAt: "2026-11-28T00:00:00.000Z",
    },
  });
  const runA = RunId.make("run-a");
  const runB = RunId.make("run-b");

  it("reads the run's last assistant message", () => {
    const entries = [
      message("1", "assistant", runA, "first"),
      message("2", "assistant", runA, "last"),
      message("3", "user", runB, "next"),
    ];
    expect(lastAssistantMessageText(entries, runA)).toBe("last");
  });

  it("returns null when the run has no assistant message", () => {
    expect(lastAssistantMessageText([message("1", "assistant", runA, "a")], runB)).toBeNull();
  });
});

describe("auto-continue state", () => {
  it("allows at most the maximum chain", () => {
    expect(canChainAutoContinue(0)).toBe(true);
    expect(canChainAutoContinue(MAX_AUTO_CONTINUE_CHAIN - 1)).toBe(true);
    expect(canChainAutoContinue(MAX_AUTO_CONTINUE_CHAIN)).toBe(false);
  });

  it("settles a run once and notifies listeners", () => {
    let notified = 0;
    const unsubscribe = subscribeAutoContinue(() => {
      notified += 1;
    });
    const key = autoContinueRunKey("env", RunId.make("run-settle"));
    settleAutoContinueRun(key);
    settleAutoContinueRun(key);
    unsubscribe();
    expect(readAutoContinueState().settledRuns.has(key)).toBe(true);
    expect(notified).toBe(1);
  });

  it("counts chains per thread and resets", () => {
    setAutoContinueChain("thread-a", 3);
    expect(readAutoContinueState().chains.get("thread-a")).toBe(3);
    expect(readAutoContinueState().chains.has("thread-b")).toBe(false);
    const before = readAutoContinueState();
    setAutoContinueChain("thread-a", 3);
    expect(readAutoContinueState()).toBe(before);
    setAutoContinueChain("thread-a", 0);
    expect(readAutoContinueState().chains.has("thread-a")).toBe(false);
  });
});
