import "~/index.css";

import {
  EnvironmentId,
  MessageId,
  type OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import { page, userEvent } from "vite-plus/test/browser";
import { describe, expect, it, vi } from "vite-plus/test";
import { render } from "../../../test/render";
import { makeStreamingTimelineFixture } from "../../test-fixtures";
import { SessionLane } from "./SessionLane";

const state = vi.hoisted(() => ({
  rows: [] as OrchestrationV2ProjectedTurnItem[],
  listeners: new Set<() => void>(),
}));
vi.mock("../../state/entities", async (original) => {
  const { useSyncExternalStore } = await import("react");
  const subscribe = (listener: () => void) => {
    state.listeners.add(listener);
    return () => {
      state.listeners.delete(listener);
    };
  };
  const snapshot = () => state.rows;
  const useRows = () => useSyncExternalStore(subscribe, snapshot);
  return {
    ...(await original<typeof import("../../state/entities")>()),
    useThreadVisibleTurnItems: useRows,
    useTimelineVisibleTurnItems: useRows,
    useQuietThreadVisibleTurnItems: useRows,
    useQuietThreadShell: () => null,
  };
});
vi.mock("../ChatView", () => ({ default: () => null }));

describe("pinned mail delivery evidence", () => {
  it("keeps held and revised mail visible and collapses only matching sent or scheduled mail", async () => {
    const fixture = makeStreamingTimelineFixture();
    const ref = { environmentId: EnvironmentId.make("fixture"), threadId: fixture.threadId };
    const view = () => <SessionLane threadRef={ref} onDone={vi.fn()} className="h-[700px]" />;
    const viewport = { width: window.innerWidth, height: window.innerHeight };
    await page.viewport(1440, 900);
    await using _viewport = {
      [Symbol.asyncDispose]: () => page.viewport(viewport.width, viewport.height),
    };
    function add(item: OrchestrationV2ProjectedTurnItem["item"]) {
      state.rows = [
        ...state.rows,
        {
          item,
          sourceItemId: item.id,
          sourceThreadId: ref.threadId,
          position: state.rows.length,
          visibility: "local",
        },
      ];
    }
    function reply(code: string, body: string) {
      add({
        ...fixture.base("reply-" + code, fixture.runId, state.rows.length),
        type: "assistant_message",
        messageId: MessageId.make("message-" + code),
        streaming: false,
        text:
          "```email\n" +
          JSON.stringify({
            task_id: "acme",
            code,
            thread: "mail",
            to: "priya@example.com",
            subject: "Samples",
            body,
          }) +
          "\n```",
      });
    }
    function command(code: string, output: object) {
      add({
        ...fixture.base("command-" + state.rows.length, fixture.runId, state.rows.length),
        type: "command_execution",
        input: "python3 send_approved.py acme --approve " + code,
        output: JSON.stringify(output),
      });
    }
    state.rows.length = 0;
    reply("first", "Ship December 8.");
    command("first", { state: "held", reason: "Review shipping date." });
    await using screen = await render(view());
    await expect.element(screen.getByText("Send held")).toBeVisible();
    await expect.element(screen.getByText("Ship December 8.")).toBeVisible();
    const divider = screen.getByRole("separator", { name: "Resize pinned item and conversation" });
    await expect.element(divider).toHaveAttribute("aria-orientation", "vertical");
    const pin = divider.element().previousElementSibling!;
    const width = pin.getBoundingClientRect().width;
    expect(width / pin.parentElement!.clientWidth).toBeCloseTo(0.6);
    (divider.element() as HTMLElement).focus();
    await userEvent.keyboard("{ArrowLeft}");
    expect(pin.getBoundingClientRect().width).toBeCloseTo(width - 20, 0);
    await page.viewport(1100, 800);
    await expect.element(divider).toHaveAttribute("aria-orientation", "horizontal");
    expect(pin.getBoundingClientRect().width).toBeCloseTo(pin.parentElement!.clientWidth, 0);
    expect(pin.getBoundingClientRect().height).toBeLessThanOrEqual(350);

    reply("second", "Ship December 9.");
    command("first", { state: "sent", draft_id: "older", thread_id: "mail" });
    for (const listener of state.listeners) listener();
    await expect.element(screen.getByText("Compare with previous draft")).toBeVisible();
    expect(screen.container.querySelector("mark")?.textContent).toBe("9.");
    expect(screen.getByRole("button", { name: "View receipt" }).elements()).toHaveLength(0);
    command("second", {
      state: "scheduled",
      scheduled_for: "2026-12-08T13:00:00Z",
      thread_id: "mail",
    });
    for (const listener of state.listeners) listener();
    await expect.element(screen.getByRole("button", { name: "View receipt" })).toBeVisible();
    await expect.element(screen.getByText(/Scheduled for .* ET/)).toBeVisible();
    command("second", { state: "sent", draft_id: "new", thread_id: "mail" });
    for (const listener of state.listeners) listener();
    await expect.element(screen.getByText("Sent", { exact: true })).toBeVisible();
    await screen.getByRole("button", { name: "View receipt" }).click();
    await expect.element(screen.getByText(/Confirmed by send_approved/)).toBeVisible();
  });
});
