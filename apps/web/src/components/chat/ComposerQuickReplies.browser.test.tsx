import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { fakeTimers, render } from "../../../test/render";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { AutoContinueCountdown, ComposerInlineChoices } from "./ComposerQuickReplies";

it("inserts the first choice from its Tab hint, sends the others on click and edits on Shift-click", async () => {
  const onInsert = vi.fn();
  const onSend = vi.fn();
  const onEdit = vi.fn();
  await using _screen = await render(
    <SharedTooltipProvider>
      <ComposerInlineChoices
        choices={["Yes, fix them", "No", "Later"]}
        onInsert={onInsert}
        onSend={onSend}
        onEdit={onEdit}
      />
    </SharedTooltipProvider>,
  );

  // The first choice is the composer's faded placeholder, so only the others are links.
  expect(document.body.textContent).not.toContain("Yes, fix them");
  await page.getByRole("button", { name: "Insert suggested reply" }).click();
  expect(onInsert).toHaveBeenCalledTimes(1);

  await page.getByRole("button", { name: "Send reply: No" }).click();
  expect(onSend).toHaveBeenCalledWith("No");

  await userEvent.keyboard("{Shift>}");
  await page.getByRole("button", { name: "Send reply: Later" }).click();
  await userEvent.keyboard("{/Shift}");
  expect(onEdit).toHaveBeenCalledWith("Later");
  expect(onSend).toHaveBeenCalledTimes(1);
});

it("shows only the Tab hint for a single choice", async () => {
  await using _screen = await render(
    <SharedTooltipProvider>
      <ComposerInlineChoices
        choices={["Run the tests"]}
        onInsert={vi.fn()}
        onSend={vi.fn()}
        onEdit={vi.fn()}
      />
    </SharedTooltipProvider>,
  );
  await expect.element(page.getByRole("button", { name: "Insert suggested reply" })).toBeVisible();
  expect(document.body.textContent).not.toContain(" or ");
  expect(document.querySelectorAll("[aria-label^='Send reply']")).toHaveLength(0);
});

it("counts down once a second and fires when it runs out", async () => {
  using _timers = fakeTimers();
  const onElapsed = vi.fn();
  const onAbandoned = vi.fn();
  await using screen = await render(
    <AutoContinueCountdown onElapsed={onElapsed} onAbandoned={onAbandoned} />,
  );
  expect(screen.container.textContent).toBe("Continuing in 15 s");

  await vi.advanceTimersByTimeAsync(1000);
  await expect.element(screen.getByText("Continuing in 14 s")).toBeInTheDocument();
  expect(onElapsed).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(14_000);
  expect(onElapsed).toHaveBeenCalledTimes(1);
});
