import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { ThreadReopenHandoff } from "./ThreadReopenHandoff";

describe("thread handoff", () => {
  it("shows the next step without asserting an empty status", async () => {
    await using _screen = await render(
      <ThreadReopenHandoff
        handoff={{
          done: "The update is staged.",
          next: "Quit T3 to install it.",
          approvals: 0,
          questions: 0,
          queued: 0,
          running: { run: false, subagents: 0, backgroundTasks: 0 },
        }}
        onDismiss={vi.fn()}
      />,
    );
    await expect.element(page.getByText("Quit T3 to install it.")).toBeVisible();
    expect(page.getByText("The update is staged.").elements()).toHaveLength(0);
    expect(page.getByText("Nothing waits on you").elements()).toHaveLength(0);
    expect(page.getByText("Nothing is running").elements()).toHaveLength(0);
  });

  it("returns to the dated original reply when resuming another day", async () => {
    const open = vi.fn();
    await using _screen = await render(
      <ThreadReopenHandoff
        resultDate="Yesterday, 4:30 PM"
        handoff={{
          done: "Two invoices matched.",
          next: "Review the surcharges.",
          approvals: 0,
          questions: 0,
          queued: 0,
          running: { run: false, subagents: 0, backgroundTasks: 0 },
        }}
        onOpenReply={open}
        onDismiss={vi.fn()}
      />,
    );
    await expect.element(page.getByText("Two invoices matched.")).toBeVisible();
    await page.getByRole("button", { name: "View source" }).click();
    expect(open).toHaveBeenCalledWith("Two invoices matched.");
  });
  it("leaves a completion-only reply in the conversation", async () => {
    await using screen = await render(
      <ThreadReopenHandoff
        handoff={{
          done: "The update is installed.",
          next: null,
          approvals: 0,
          questions: 0,
          queued: 0,
          running: { run: false, subagents: 0, backgroundTasks: 0 },
        }}
        onDismiss={vi.fn()}
        onOpenReply={vi.fn()}
      />,
    );
    expect(screen.container.querySelector("[data-chat-reopen-handoff]")).toBeNull();
  });
});
