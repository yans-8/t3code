import { describe, expect, it } from "vite-plus/test";

import { deriveReopenHandoff, leadOfMessage, nextStepOfMessage } from "./reopenHandoff.logic";

describe("leadOfMessage", () => {
  it("takes the first sentence as plain text", () => {
    expect(
      leadOfMessage(
        "**Fixed the login redirect.** The callback now keeps the `returnTo` param.\n\nMore.",
      ),
    ).toBe("Fixed the login redirect.");
  });

  it("skips headings without words, code blocks, and list markers", () => {
    expect(
      leadOfMessage("```ts\nconst x = 1;\n```\n\n## Summary\n- Added [tests](a.md) for X"),
    ).toBe("Summary");
    expect(leadOfMessage("---\n\n- Added tests for the parser")).toBe("Added tests for the parser");
  });

  it("caps long leads on a word boundary", () => {
    const lead = leadOfMessage(`${"word ".repeat(80)}end`);
    expect(lead?.length).toBeLessThanOrEqual(200);
    expect(lead?.endsWith("…")).toBe(true);
  });

  it("is null for an empty or symbol-only message", () => {
    expect(leadOfMessage("   \n\n")).toBeNull();
    expect(leadOfMessage("---")).toBeNull();
  });
});

describe("nextStepOfMessage", () => {
  it("reads past a bold lead-in that continues the label", () => {
    expect(
      nextStepOfMessage(
        "All five are live.\n\n**What's next, for the Albo feel:** I'd make a visual card grid.",
      ),
    ).toBe("I'd make a visual card grid.");
    expect(nextStepOfMessage("Deployed.\n\nNext, I'll check the logs.")).toBe(
      "I'll check the logs.",
    );
  });

  it("reads the item under a next steps heading", () => {
    expect(
      nextStepOfMessage("Done with the API.\n\n## Next steps\n\n1. Wire the **UI** to it\n2. Ship"),
    ).toBe("Wire the UI to it");
  });

  it("reads an inline lead-in", () => {
    expect(nextStepOfMessage("Migrated the table.\n\nNext: backfill the old rows.")).toBe(
      "backfill the old rows.",
    );
    expect(nextStepOfMessage("Migrated.\n\n**Remaining:** delete the flag")).toBe(
      "delete the flag",
    );
  });

  it("falls back to a closing question to the user", () => {
    expect(
      nextStepOfMessage("I updated the copy.\n\nIt reads better now. Want me to open a PR?"),
    ).toBe("Want me to open a PR?");
  });

  it("surfaces a restart instruction without a heading", () => {
    expect(nextStepOfMessage("Built and staged.\n\nPlease quit and reopen T3 to install it.")).toBe(
      "Please quit and reopen T3 to install it.",
    );
    expect(leadOfMessage("Yes.\n\nBuilt and staged.")).toBe("Built and staged.");
  });

  it("extracts the real restart instruction with emoji and bold formatting", () => {
    const message =
      "✅ **A faster voice update is queued.** It sets reading speed to **1.5×**.\n\n👆 **Quit T3 with Cmd-Q** to install the combined update. The live voice-mode startup still needs a check.";
    expect(nextStepOfMessage(message)).toBe("Quit T3 with Cmd-Q to install the combined update.");
    expect(nextStepOfMessage("Done.\n\n👆 **Next:** Quit T3 with Cmd-Q.")).toBe(
      "Quit T3 with Cmd-Q.",
    );
  });

  it("is null when the message names no next step", () => {
    expect(nextStepOfMessage("All tests pass.")).toBeNull();
    expect(nextStepOfMessage("Should I continue?")).toBeNull();
  });
});

describe("deriveReopenHandoff", () => {
  it("splits subagents from other background work", () => {
    const handoff = deriveReopenHandoff({
      latestAssistantText: "Shipped it.\n\nNext: watch CI.",
      approvals: 1,
      questions: 0,
      queued: 2,
      runActive: false,
      backgroundTasks: [{ kind: "subagent" }, { kind: "command" }, { kind: "monitor" }],
    });
    expect(handoff).toEqual({
      done: "Shipped it.",
      next: "watch CI.",
      approvals: 1,
      questions: 0,
      queued: 2,
      running: { run: false, subagents: 1, backgroundTasks: 2 },
    });
  });

  it("has no done or next without an assistant message", () => {
    const handoff = deriveReopenHandoff({
      latestAssistantText: null,
      approvals: 0,
      questions: 0,
      queued: 0,
      runActive: true,
      backgroundTasks: [],
    });
    expect(handoff.done).toBeNull();
    expect(handoff.next).toBeNull();
    expect(handoff.running.run).toBe(true);
  });
});
