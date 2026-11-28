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
