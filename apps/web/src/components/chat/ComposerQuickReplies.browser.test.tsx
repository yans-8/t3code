import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";

import { fakeTimers, render } from "../../../test/render";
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

it("keeps the keyboard hint readable beside or below a long suggested reply", async () => {
  const reply =
    "Fix the response recovery so a short follow-up delivers the waiting answer for the current request without rerunning completed work.";
  const onEdit = vi.fn();
  await using screen = await render(
    <div className="w-[760px] [--chat-composer-drawer-inset:0px]">
      <ComposerQuickReplies replies={[reply]} predicted={reply} onSend={vi.fn()} onEdit={onEdit} />
    </div>,
  );

  const suggestion = screen.getByRole("button", { name: `Insert suggested reply: ${reply}` });
  const hint = screen.getByText("Tab to insert · Esc to dismiss");
  await expect.element(hint).toBeVisible();
  const button = suggestion.element();
  const hintElement = hint.element();
  const text = screen.getByText(reply).element();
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
  expect(hintElement.getBoundingClientRect().left).toBeGreaterThanOrEqual(
    button.getBoundingClientRect().right,
  );

  const wrapper = screen.container.firstElementChild as HTMLElement;
  wrapper.style.width = "320px";
  fullReplyFits();
  const compactHint = hintElement.getBoundingClientRect();
  expect(compactHint.top).toBeGreaterThanOrEqual(button.getBoundingClientRect().bottom);
  expect(compactHint.right).toBeLessThanOrEqual(wrapper.getBoundingClientRect().right);
  expect(compactHint.height).toBeLessThanOrEqual(
    Number.parseFloat(getComputedStyle(hintElement).lineHeight),
  );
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
