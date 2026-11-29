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
    await expect.element(page.getByText("The update is staged.")).toBeVisible();
    await expect.element(page.getByText("Quit T3 to install it.")).toBeVisible();
    expect(page.getByText("Nothing waits on you").elements()).toHaveLength(0);
    expect(page.getByText("Nothing is running").elements()).toHaveLength(0);
  });
});
