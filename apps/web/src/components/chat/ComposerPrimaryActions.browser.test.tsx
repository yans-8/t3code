import "~/index.css";

import type { ComponentProps } from "react";
import { expect, it, vi } from "vite-plus/test";
import { act, fakeTimers, render } from "../../../test/render";

vi.mock("~/hooks/useSettings", () => ({
  useEnvironmentIdentificationMode: () => "none",
  useClientSettings: () => false,
}));
vi.mock("../SidebarStageBackdrop", () => ({
  StageBackdropButtonArt: () => null,
  useSidebarStageBackdropVariant: () => null,
}));

import { ComposerStopAction, ComposerPrimaryActions } from "./ComposerPrimaryActions";

function setup() {
  return {
    compact: true,
    canOperateThread: true,
    pendingAction: null,
    isRunning: true,
    canResume: false,
    isSendBusy: false,
    sendDisabledReason: null,
    isEnvironmentUnavailable: false,
    isPreparingWorktree: false,
    hasSendableContent: false,
    onPreviousPendingQuestion: vi.fn(),
    onResume: vi.fn(),
    onSubmitMessage: vi.fn(),
  } satisfies ComponentProps<typeof ComposerPrimaryActions>;
}

it.each(["resume", "draft", "question"] as const)(
  "keeps Stop separate from the composer action (%s)",
  async (mode) => {
    const props = setup();
    const submit = vi.fn();
    const onInterrupt = vi.fn();
    const pendingAction =
      mode === "question"
        ? {
            questionIndex: 0,
            isLastQuestion: true,
            canAdvance: true,
            isResponding: false,
            isComplete: true,
          }
        : null;
    const view = (
      canInterrupt = true,
      overrides: Partial<ComponentProps<typeof ComposerPrimaryActions>> = {},
    ) => (
      <form
        style={{ display: "flex", flexDirection: "column", alignItems: "flex-end", width: "400px" }}
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <ComposerStopAction
          canOperateThread
          canInterrupt={canInterrupt}
          runId="run"
          onInterrupt={onInterrupt}
        />
        <ComposerPrimaryActions {...props} pendingAction={pendingAction} {...overrides} />
      </form>
    );
    await using screen = await render(view());
    using _timers = fakeTimers();
    const stop = screen
      .getByRole("button", { name: "Stop generation" })
      .element() as HTMLButtonElement;
    await screen.rerender(view(true, { hasSendableContent: true }));
    expect(screen.getByRole("button", { name: "Stop generation" }).element()).toBe(stop);
    const { x, y, width, height } = stop.getBoundingClientRect();
    const target = () =>
      document.elementFromPoint(x + width / 2, y + height / 2)?.closest("button");
    await act(() => stop.click());
    await act(() =>
      (
        screen.getByRole("button", { name: "Stopping", exact: true }).element() as HTMLButtonElement
      ).click(),
    );
    expect(screen.getByRole("button", { name: "Stopping", exact: true }).element()).toBeDisabled();
    expect(onInterrupt).toHaveBeenCalledTimes(1);
    await screen.rerender(
      view(false, {
        isRunning: false,
        canResume: true,
        hasSendableContent: mode === "draft",
      }),
    );
    const action = { resume: "Resume thread", draft: "Submit message", question: "Submit" }[mode];
    expect(screen.getByRole("button", { name: "Stop generation" }).query()).toBeNull();
    expect(target()).not.toBe(screen.getByRole("button", { name: action, exact: true }).element());
    expect(stop).toBeDisabled();
    await act(() => {
      for (let i = 0; i < 20; i++) target()?.click();
    });
    await act(() => vi.advanceTimersByTime(499));
    await act(() => target()?.click());
    expect(props.onResume).not.toHaveBeenCalled();
    expect(props.onSubmitMessage).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTime(1));
    expect(screen.getByRole("button", { name: "Stopped", exact: true }).query()).toBeNull();
    await act(() =>
      (
        screen.getByRole("button", { name: action, exact: true }).element() as HTMLButtonElement
      ).click(),
    );
    expect(
      { resume: props.onResume, draft: props.onSubmitMessage, question: submit }[mode],
    ).toHaveBeenCalledTimes(1);
    await screen.rerender(view());
    expect(screen.getByRole("button", { name: "Stop generation" }).element()).toBeEnabled();
  },
);

it("allows retry after ten seconds and keeps a late stop from reaching another action", async () => {
  const onInterrupt = vi.fn();
  const action = (canInterrupt: boolean) => (
    <ComposerStopAction
      canOperateThread
      canInterrupt={canInterrupt}
      runId="run"
      onInterrupt={onInterrupt}
    />
  );
  await using screen = await render(action(true));
  using _timers = fakeTimers();
  await act(() =>
    (
      screen.getByRole("button", { name: "Stop generation" }).element() as HTMLButtonElement
    ).click(),
  );
  await act(() => vi.advanceTimersByTime(9_999));
  expect(screen.getByRole("button", { name: "Stopping", exact: true }).element()).toBeDisabled();
  await act(() => vi.advanceTimersByTime(1));
  await act(() =>
    (
      screen.getByRole("button", { name: "Stop generation" }).element() as HTMLButtonElement
    ).click(),
  );
  await screen.rerender(action(false));
  expect(screen.getByRole("button", { name: "Stopped", exact: true }).element()).toBeDisabled();
  expect(onInterrupt).toHaveBeenCalledTimes(2);
});

it("keeps Stop pending across a permission failure", async () => {
  const onInterrupt = vi.fn();
  const action = (canOperateThread: boolean) => (
    <ComposerStopAction
      canOperateThread={canOperateThread}
      canInterrupt={canOperateThread}
      runId="run"
      onInterrupt={onInterrupt}
    />
  );
  await using screen = await render(action(true));
  await act(() =>
    (
      screen.getByRole("button", { name: "Stop generation" }).element() as HTMLButtonElement
    ).click(),
  );
  await screen.rerender(action(false));
  await screen.rerender(action(true));
  await expect
    .element(screen.getByRole("button", { name: "Stopping", exact: true }))
    .toBeDisabled();
  expect(onInterrupt).toHaveBeenCalledTimes(1);
});

it("keeps a pending stop when the run id clears and resets it for a different run", async () => {
  const onInterrupt = vi.fn();
  const action = (runId: string | null) => (
    <ComposerStopAction canOperateThread canInterrupt runId={runId} onInterrupt={onInterrupt} />
  );
  await using screen = await render(action("first"));
  await act(() =>
    (
      screen.getByRole("button", { name: "Stop generation" }).element() as HTMLButtonElement
    ).click(),
  );
  await screen.rerender(action(null));
  expect(screen.getByRole("button", { name: "Stopping", exact: true }).element()).toBeDisabled();
  await screen.rerender(action("second"));
  expect(screen.getByRole("button", { name: "Stop generation" }).element()).toBeEnabled();
});
