import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { fakeTimers, render } from "../../../test/render";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { AutoContinueCountdown, ComposerQuickReplies } from "./ComposerQuickReplies";

it("sends on click and edits on Shift-click", async () => {
  const onSend = vi.fn();
  const onEdit = vi.fn();
  await using _screen = await render(
    <ComposerQuickReplies
      replies={["Run the tests", "Go", "Status"]}
      predicted="Run the tests"
      onSend={onSend}
      onEdit={onEdit}
    />,
  );

  await page.getByRole("button", { name: "Go" }).click();
  expect(onSend).toHaveBeenCalledWith("Go");

  await userEvent.keyboard("{Shift>}");
  await page.getByRole("button", { name: "Status" }).click();
  await userEvent.keyboard("{/Shift}");
  expect(onEdit).toHaveBeenCalledWith("Status");
  expect(onSend).toHaveBeenCalledTimes(1);
});

it("shows a long proposed reply in full and reveals the keyboard hint on demand", async () => {
  const reply =
    "Fix the response recovery so a short follow-up delivers the waiting answer for the current request without rerunning completed work.";
  const onEdit = vi.fn();
  await using screen = await render(
    <div className="w-[760px] [--chat-composer-drawer-inset:0px]">
      <SharedTooltipProvider>
        <ComposerQuickReplies
          replies={[reply]}
          predicted={reply}
          onSend={vi.fn()}
          onEdit={onEdit}
        />
      </SharedTooltipProvider>
    </div>,
  );

  const suggestion = screen.getByRole("button", { name: `Insert suggested reply: ${reply}` });
  const help = screen.getByRole("button", { name: "Suggested reply shortcuts" });
  const hint = page.getByText("Tab to insert · Esc to dismiss", { exact: true });
  await expect.element(help).toBeVisible();
  await expect.element(hint).not.toBeInTheDocument();
  const button = suggestion.element();
  const helpElement = help.element();
  const text = screen.getByText(reply).element();
  const boundsWithinRow = () => {
    const bounds = button.getBoundingClientRect();
    const row = screen.getByRole("group", { name: "Quick replies" }).element();
    const origin = row.getBoundingClientRect();
    return [bounds.x - origin.x, bounds.y - origin.y, bounds.width, bounds.height];
  };
  const initialBounds = boundsWithinRow();
  await userEvent.hover(suggestion);
  await vi.waitFor(() => {
    const highlight = getComputedStyle(button, "::before");
    expect(highlight.opacity).toBe("1");
    expect(highlight.top).toBe("2px");
    expect(highlight.right).toBe("2px");
    expect(highlight.bottom).toBe("2px");
    expect(highlight.transitionDuration).toBe("0.12s");
  });
  expect(boundsWithinRow()).toEqual(initialBounds);
  const fullReplyFits = () => {
    const range = document.createRange();
    range.selectNodeContents(text);
    const lines = [...range.getClientRects()];
    expect(lines.length).toBeGreaterThan(1);
    const bounds = button.getBoundingClientRect();
    for (const line of lines) {
      expect(line.right).toBeLessThanOrEqual(bounds.right);
      expect(line.bottom).toBeLessThanOrEqual(bounds.bottom);
    }
  };
  fullReplyFits();
  expect(helpElement.getBoundingClientRect().left).toBeGreaterThanOrEqual(
    button.getBoundingClientRect().right,
  );

  const wrapper = screen.container.firstElementChild as HTMLElement;
  wrapper.style.width = "320px";
  fullReplyFits();
  expect(helpElement.getBoundingClientRect().right).toBeLessThanOrEqual(
    wrapper.getBoundingClientRect().right,
  );
  await userEvent.hover(help);
  await expect.element(hint).toBeVisible();
  await suggestion.click();
  expect(onEdit).toHaveBeenCalledExactlyOnceWith(reply);
});

it("edits instead of sending after a long press", async () => {
  using _timers = fakeTimers();
  const onSend = vi.fn();
  const onEdit = vi.fn();
  await using screen = await render(
    <ComposerQuickReplies replies={["Go"]} predicted={null} onSend={onSend} onEdit={onEdit} />,
  );
  const button = screen.getByRole("button", { name: "Go" }).element();
  button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
  vi.advanceTimersByTime(500);
  button.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0 }));
  button.dispatchEvent(new MouseEvent("click", { bubbles: true }));

  expect(onEdit).toHaveBeenCalledWith("Go");
  expect(onSend).not.toHaveBeenCalled();
});

it("shows the Tab shortcut hint for rule-based quick replies when Tab insert is active", async () => {
  await using screen = await render(
    <SharedTooltipProvider>
      <ComposerQuickReplies
        replies={["Yes", "No"]}
        predicted={null}
        canTabInsert
        onSend={vi.fn()}
        onEdit={vi.fn()}
        onDismiss={vi.fn()}
      />
    </SharedTooltipProvider>,
  );

  const help = screen.getByRole("button", { name: "Suggested reply shortcuts" });
  await expect.element(help).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Dismiss suggested reply" }))
    .not.toBeInTheDocument();
  await userEvent.hover(help);
  await expect
    .element(page.getByText("Tab to insert · Esc to dismiss", { exact: true }))
    .toBeVisible();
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
