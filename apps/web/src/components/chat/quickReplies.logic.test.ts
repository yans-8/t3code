import { MessageId, RunId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { TimelineEntry } from "../../session-logic";
import {
  asksBeforeOutwardAction,
  latestAssistantReplyText,
  autoContinueRunKey,
  canChainAutoContinue,
  contextualQuickReplies,
  isPlainContinuation,
  lastAssistantMessageText,
  MAX_AUTO_CONTINUE_CHAIN,
  quickReplyPrompts,
  quickReplySendText,
  quickReplyTabText,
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

describe("contextualQuickReplies", () => {
  const idle = { running: false, queuedRuns: 0, backgroundTasks: 0, pendingRequest: false };
  const run = (
    text: string | null,
    options: {
      state?: Partial<typeof idle>;
      predicted?: string | null;
      fallback?: "none" | "classic";
    } = {},
  ) =>
    contextualQuickReplies({
      lastAssistantText: text,
      threadState: { ...idle, ...options.state },
      predicted: options.predicted ?? null,
      fallback: options.fallback ?? "none",
    });

  describe("choicesOnly", () => {
    const choices = (text: string | null, predicted: string | null = null) =>
      contextualQuickReplies({
        lastAssistantText: text,
        threadState: idle,
        predicted,
        fallback: "classic",
        choicesOnly: true,
      });

    it("offers chips when the message asks a question", () => {
      expect(choices("I found two failing tests. Should I fix them?")).toEqual([
        "Yes, fix them",
        "No",
      ]);
    });

    it("drops a row that would hold only the prediction", () => {
      const text =
        "Still open: should 1/2/3 answer when the message box is empty (my recommendation), or should they require Alt?";
      expect(choices(text, "keep bare digits")).toEqual([]);
    });

    it("keeps the prediction first when the message asks a question", () => {
      expect(choices("Want me to run the full test suite?", "Yes, run it all")).toEqual([
        "Yes, run it all",
        "Yes, run the full test suite",
        "No",
      ]);
    });

    it("offers nothing for a numbered recommendation that is not a menu", () => {
      expect(
        choices(
          "My pick:\n1. Show the suggestion as faded text.\n2. Keep the row for real choices.\n3. Drop the generic chips.\n\nReply yes and I'll build it.",
        ),
      ).toEqual([]);
    });

    it("still offers a numbered menu when the message asks you to pick", () => {
      expect(
        choices("A. ghost text\nB. trim the row\nC. fix the arrow\n\nWhich one do you want?"),
      ).toEqual(["Ghost text", "Trim the row", "Fix the arrow"]);
    });

    it.each([
      ["a finished task", "All done. The tests pass and the change is merged."],
      ["a plan", "Here is the plan:\n\n1. Add the column\n2. Backfill it"],
      ["no message", null],
    ])("offers nothing for %s, so the prediction shows as faded text", (_name, text) => {
      expect(choices(text, "Continue")).toEqual([]);
    });
  });

  const cases: ReadonlyArray<readonly [string, string | null, ReadonlyArray<string>]> = [
    ["yes/no question", "I found two failing tests. Should I fix them?", ["Yes, fix them", "No"]],
    [
      "want me to",
      "The migration is ready.\n\nWant me to run the full test suite?",
      ["Yes, run the full test suite", "No"],
    ],
    [
      "long action falls back to plain yes",
      "Want me to rewrite the whole authentication layer to use the new session tokens?",
      ["Yes", "No"],
    ],
    ["go-ahead is dropped from the action", "Want me to go ahead and push?", ["Yes, push", "No"]],
    ["continue is a plain yes", "Want me to continue?", ["Yes", "No"]],
    ["first person action is a plain yes", "Want me to send it to me?", ["Yes", "No"]],
    ["bare question", "That covers the plan. Sound good?", ["Yes", "No"]],
    [
      "explicit ask without a question mark",
      "Let me know if you want me to rerun the suite.",
      ["Yes, rerun the suite", "No"],
    ],
    ["ok to", "Ok to proceed with the rename?", ["Yes", "No"]],
    [
      "question in markdown emphasis",
      "Should I deploy this now? **",
      ["Yes, deploy this now", "No"],
    ],
    ["short choices", "Should I commit or push?", ["Commit", "Push"]],
    [
      "three choices",
      "Do you want me to run lint, typecheck, or both?",
      ["Run lint", "Typecheck", "Both"],
    ],
    [
      "choices too long to offer",
      "Should I refactor the whole settings module first or leave it and only patch the bug?",
      [],
    ],
    ["open question", "What should the new column be called?", []],
    [
      "numbered options",
      "There are three ways to do it:\n\n1. Patch the parser\n2. Rewrite the lexer\n3. Add a shim\n\nWhich one do you prefer?",
      ["Patch the parser", "Rewrite the lexer", "Add a shim"],
    ],
    [
      "loose numbered options with option word",
      "**Option 1:** keep the cache\n\n**Option 2:** drop the cache\n\nPick one and I will start.",
      ["Keep the cache", "Drop the cache"],
    ],
    [
      "lettered options",
      "A) Ship it now\nB) Wait for review\nC) Split the PR\nD) Abandon\n\nChoose one.",
      ["Ship it now", "Wait for review", "Split the PR", "Abandon"],
    ],
    [
      "numbered steps with a yes/no question",
      "Steps:\n1. Update the schema\n2. Backfill rows\n\nShould I proceed?",
      ["Yes", "No"],
    ],
    [
      "numbered instructions followed by a reference to an option",
      "1. Shut down the Mac.\n2. Open Disk Utility.\n3. Run First Aid.\n\nIf it fails, leave the **Erase** option alone. Tell me what First Aid reported.",
      [],
    ],
    [
      "numbered instructions followed by another instruction",
      "1. Shut down the Mac.\n2. Start in Recovery.\n\nChoose Disk Utility from the sidebar.",
      [],
    ],
    ["plan proposal", "Here's the plan: split the file, move the tests, update imports.", ["Go"]],
    ["next I'll", "The audit is clean. Next I'll wire the settings row and add tests.", ["Go"]],
    [
      "offer to proceed",
      "I can migrate the remaining routes if you want. Nothing else depends on it.",
      ["Go"],
    ],
    ["completed work", "Done. The settings row is live and `pnpm test` passes.", []],
    [
      "completed work without lead",
      "I've updated the parser and fixed the two failing cases. All 14 tests pass.",
      [],
    ],
    [
      "question wins over done",
      "Done with the refactor. Want me to open the pull request?",
      ["Yes, open the pull request", "No"],
    ],
    [
      "question only counts in the final paragraph",
      "Should I fix the lint errors?\n\nMoving on to the docs now.",
      [],
    ],
    [
      "email card",
      "Here is the draft.\n\n```email\nTo: a@b.co\nSubject: Hi\n\nBody\n```\n\nWant me to send it?",
      [],
    ],
    ["non-English text", "これで完了しました。続けますか？", []],
    ["empty text", "", []],
    ["null text", null, []],
    ["unrecognized note", "The build uses esbuild under the hood.", []],
  ];

  it.each(cases)("%s", (_name, text, expected) => {
    expect(run(text)).toEqual(expected);
  });

  it("keeps the predicted prompt first and drops chips it duplicates", () => {
    expect(run("Should I fix them?", { predicted: "Fix the tests" })).toEqual([
      "Fix the tests",
      "Yes, fix them",
      "No",
    ]);
    expect(run("Should I fix them?", { predicted: "yes" })).toEqual(["yes", "Yes, fix them", "No"]);
    expect(run("Want me to continue?", { predicted: "Go" })).toEqual(["Go", "Yes", "No"]);
    expect(run("Here's the plan: do it.", { predicted: "go" })).toEqual(["go"]);
  });

  it("caps the row at four chips", () => {
    expect(
      run("Do you want me to run lint, typecheck, or both?", {
        predicted: "Run it",
        state: { backgroundTasks: 1 },
      }),
    ).toEqual(["Run it", "Run lint", "Typecheck", "Both"]);
  });

  it("shows only the predicted prompt with an email card or a pending request", () => {
    const card = "```email\nTo: x@y.co\n```";
    expect(run(card, { predicted: "Looks good" })).toEqual(["Looks good"]);
    expect(run("Should I proceed?", { state: { pendingRequest: true } })).toEqual([]);
    expect(run("Should I proceed?", { state: { pendingRequest: true }, predicted: "Yes" })).toEqual(
      ["Yes"],
    );
  });

  it("shows Status only while a run, queued run or background task is live", () => {
    expect(run("Here's the plan: do it.", { state: { running: true } })).toEqual(["Status"]);
    expect(run("Done. Tests pass.", { state: { queuedRuns: 1 } })).toEqual(["Status"]);
    expect(run("All set, the deploy is out.", { state: { backgroundTasks: 2 } })).toEqual([
      "Status",
    ]);
    expect(run("I started the build. Waiting on CI to finish.")).not.toContain("Status");
    expect(run("Should I merge when it is green?", { state: { backgroundTasks: 1 } })).toEqual([
      "Yes, merge when it is green",
      "No",
      "Status",
    ]);
    expect(run("Done. Tests pass.")).not.toContain("Status");
  });

  it("falls back to Go and Status only in classic mode", () => {
    expect(run("The build uses esbuild.", { fallback: "classic" })).toEqual(["Go", "Status"]);
    expect(run("The build uses esbuild.", { fallback: "none" })).toEqual([]);
    expect(run(null, { fallback: "classic", predicted: "go" })).toEqual(["go", "Status"]);
    expect(
      run("The build uses esbuild.", { fallback: "classic", state: { running: true } }),
    ).toEqual(["Go", "Status"]);
  });

  it("maps the Next chip to a full question and leaves others alone", () => {
    expect(quickReplySendText("Next")).toBe("What's next?");
    expect(quickReplySendText("Summarize")).toBe("Summarize");
    expect(quickReplySendText("Yes")).toBe("Yes");
  });

  it("offers the first quick reply for Tab when enabled, ready, and not dismissed", () => {
    const base = {
      enabled: true,
      ready: true,
      autoContinueActive: false,
      dismissed: false,
      replies: ["Yes", "No"],
    };
    expect(quickReplyTabText(base)).toBe("Yes");
    expect(quickReplyTabText({ ...base, replies: ["Next", "Summarize"] })).toBe("What's next?");
    expect(quickReplyTabText({ ...base, dismissed: true })).toBeNull();
    expect(quickReplyTabText({ ...base, autoContinueActive: true })).toBeNull();
    expect(quickReplyTabText({ ...base, enabled: false })).toBeNull();
    expect(quickReplyTabText({ ...base, ready: false })).toBeNull();
    expect(quickReplyTabText({ ...base, replies: [] })).toBeNull();
  });
});

describe("latestAssistantReplyText", () => {
  const message = (text: string, extra: Record<string, unknown> = {}) =>
    ({ item: { type: "assistant_message", text, ...extra } }) as never;
  it("returns the newest final assistant reply, skipping commentary and other items", () => {
    expect(
      latestAssistantReplyText([
        message("first"),
        message("Want me to push?"),
        message("thinking aloud", { phase: "commentary" }),
        { item: { type: "tool_call" } } as never,
      ]),
    ).toBe("Want me to push?");
  });
  it("is null when the thread has no reply yet", () => {
    expect(latestAssistantReplyText([])).toBeNull();
  });
});
