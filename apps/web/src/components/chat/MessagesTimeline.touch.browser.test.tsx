import { EnvironmentId, MessageId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { type LegendListRef } from "@legendapp/list/react";
import { createRef, type ComponentProps } from "react";
import { describe, expect, it, vi } from "vite-plus/test";

import "~/index.css";

import { act, fakeTimers, render } from "../../../test/render";
import { __setClientSettingsForTests, getClientSettings } from "../../hooks/useSettings";
import { MessagesTimeline } from "./MessagesTimeline";

vi.mock(import("~/state/query"), async (original) => ({
  ...(await original()),
  useEnvironmentQuery: (() => ({
    data: null,
    dataUpdatedAt: 0,
    error: null,
    failure: null,
    isPending: false,
    isSuccess: false,
    refresh: () => {},
  })) as never,
}));

const ENVIRONMENT_ID = EnvironmentId.make("environment-local");
const CREATED_AT = "2026-03-17T19:12:28.000Z";

type TimelineProps = ComponentProps<typeof MessagesTimeline>;
type Entry = TimelineProps["timelineEntries"][number];

function baseProps(): Omit<TimelineProps, "timelineEntries"> {
  return {
    isWorking: false,
    listRef: createRef<LegendListRef | null>(),
    latestRun: null,
    turnDiffSummaries: [],
    runs: [],
    routeThreadKey: `environment-local:thread-${Math.random().toString(36).slice(2)}`,
    onOpenThread: () => {},
    onForkFromRun: async () => {},
    supportsConversationRollback: false,
    onRevertToTurnCount: () => {},
    isRevertingCheckpoint: false,
    onImageExpand: () => {},
    activeThreadEnvironmentId: ENVIRONMENT_ID,
    markdownCwd: undefined,
    resolvedTheme: "light",
    timestampFormat: "locale",
    workspaceRoot: undefined,
    anchorMessageId: null,
    onAnchorReady: () => {},
    onAnchorSizeChanged: () => {},
    contentInsetEndAdjustment: 0,
    emptyPlaceholderInset: 0,
    liveFollowEnabled: true,
    onIsAtEndChange: () => {},
  };
}

function message(text: string, role: "user" | "assistant", id: string): Entry {
  return {
    id: `entry-${id}`,
    kind: "message",
    createdAt: CREATED_AT,
    message: {
      id: MessageId.make(id),
      role,
      text,
      runId: null,
      createdAt: CREATED_AT,
      updatedAt: CREATED_AT,
      streaming: false,
    },
  };
}

function thread(turns: number) {
  const userIds = Array.from({ length: turns }, (_, index) => `turn-${index}`);
  const entries = userIds.flatMap((id) => [
    message(`Question ${id}`, "user", id),
    message("Reply.\n\n".repeat(120), "assistant", `${id}-r`),
  ]);
  return { userIds, entries };
}

function withTouchMode(stack: DisposableStack, touchMode: "on" | "off") {
  const previous = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previous));
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, touchMode });
}

async function renderTimeline(entries: ReadonlyArray<Entry>, props = baseProps()) {
  const container = document.createElement("div");
  container.style.cssText = "height: 800px; width: 390px; display: flex; flex-direction: column;";
  const screen = await render(
    <MessagesTimeline {...props} timelineEntries={entries as Entry[]} />,
    { container },
  );
  return { screen, props, container };
}

function pointer(target: Element, type: string, point: { x: number; y: number }) {
  target.dispatchEvent(
    new PointerEvent(type, {
      bubbles: true,
      cancelable: true,
      composed: true,
      pointerId: 7,
      pointerType: "touch",
      isPrimary: true,
      button: type === "pointermove" ? -1 : 0,
      buttons: type === "pointerup" ? 0 : 1,
      clientX: point.x,
      clientY: point.y,
    }),
  );
}

function centerOf(element: Element) {
  const rect = element.getBoundingClientRect();
  return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
}

describe("MessagesTimeline touch mode", () => {
  it("shows the scrubber instead of the minimap, and only from four of your messages", async () => {
    using stack = new DisposableStack();
    withTouchMode(stack, "on");
    {
      const { screen, container } = await renderTimeline(thread(3).entries);
      await using _screen = screen;
      await vi.waitFor(() =>
        expect(container.querySelector("[data-message-id='turn-0']")).not.toBeNull(),
      );
      expect(container.querySelector("[data-testid=touch-message-scrubber]")).toBeNull();
    }
    const { screen, container } = await renderTimeline(thread(5).entries);
    await using _screen = screen;
    await vi.waitFor(() =>
      expect(container.querySelectorAll("[data-scrubber-tick]")).toHaveLength(5),
    );
    expect(container.querySelector("[data-testid=timeline-minimap]")).toBeNull();
  });

  it("lands on the tapped message and on the nearest one after a drag", async () => {
    using stack = new DisposableStack();
    withTouchMode(stack, "on");
    const { userIds, entries } = thread(5);
    const { screen, props, container } = await renderTimeline(entries);
    await using _screen = screen;
    const scrubber = await vi.waitFor(() => {
      const element = container.querySelector("[data-testid=touch-message-scrubber]");
      expect(element).not.toBeNull();
      return element!;
    });
    const viewport = props.listRef.current!.getScrollableNode()!;
    const userAtTop = () =>
      userIds.find((id) => {
        const row = container.querySelector(`[data-message-id="${id}"]`);
        if (!row) return false;
        const offset = row.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
        return offset >= 0 && offset < 100;
      });
    const tick = (index: number) =>
      centerOf(container.querySelector(`[data-scrubber-tick="${index}"]`)!);

    await act(() => {
      pointer(scrubber, "pointerdown", tick(0));
      pointer(scrubber, "pointerup", tick(0));
    });
    // A tap travels there with the smooth scroll, which can take over a second.
    await vi.waitFor(() => expect(userAtTop()).toBe("turn-0"), { timeout: 3000 });

    await act(() => {
      pointer(scrubber, "pointerdown", tick(0));
    });
    // Halfway between the third and fourth ticks, just past the middle: lands on the fourth.
    const between = { x: tick(2).x, y: tick(2).y + (tick(3).y - tick(2).y) * 0.6 };
    for (const point of [{ x: tick(1).x, y: tick(1).y }, between]) {
      await act(() => pointer(scrubber, "pointermove", point));
    }
    expect(viewport.scrollTop).toBeGreaterThan(0);
    await act(() => pointer(scrubber, "pointerup", between));
    await vi.waitFor(() => expect(userAtTop()).toBe("turn-3"), { timeout: 3000 });
  });

  it("opens a message's actions on a still long-press, and not after a move", async () => {
    using stack = new DisposableStack();
    withTouchMode(stack, "on");
    const { container, screen } = await renderTimeline(thread(1).entries);
    await using _screen = screen;
    const reply = await vi.waitFor(() => {
      const element = container.querySelector(
        "[data-message-id='turn-0-r'] [data-thread-find-text]",
      );
      expect(element).not.toBeNull();
      return element!;
    });
    const sheet = () => document.querySelector("[data-testid=message-action-sheet]");
    const start = centerOf(reply);

    const click = new MouseEvent("click", { bubbles: true, cancelable: true });
    {
      using _timers = fakeTimers();
      await act(() => pointer(reply, "pointerdown", start));
      await act(() => pointer(reply, "pointermove", { x: start.x, y: start.y + 20 }));
      await act(() => vi.advanceTimersByTime(600));
      await act(() => pointer(reply, "pointerup", { x: start.x, y: start.y + 20 }));
      expect(sheet()).toBeNull();

      await act(() => pointer(reply, "pointerdown", start));
      await act(() => vi.advanceTimersByTime(450));
      await act(() => pointer(reply, "pointerup", start));
      reply.dispatchEvent(click);
    }
    expect(click.defaultPrevented).toBe(true);
    await vi.waitFor(() => expect(sheet()).not.toBeNull());
    const labels = [...sheet()!.querySelectorAll("[role=menuitem]")].map(
      (item) => item.textContent,
    );
    expect(labels).toEqual(expect.arrayContaining(["Copy", "Reply", "Star", "Select text"]));
  });

  it("leaves the Mac's timeline alone when touch mode is off", async () => {
    using stack = new DisposableStack();
    withTouchMode(stack, "off");
    const { container, screen } = await renderTimeline(thread(5).entries);
    await using _screen = screen;
    const reply = await vi.waitFor(() => {
      const element = container.querySelector(
        "[data-message-id='turn-4-r'] [data-thread-find-text]",
      );
      expect(element).not.toBeNull();
      return element!;
    });
    {
      using _timers = fakeTimers();
      await act(() => pointer(reply, "pointerdown", centerOf(reply)));
      await act(() => vi.advanceTimersByTime(600));
      await act(() => pointer(reply, "pointerup", centerOf(reply)));
    }
    expect(document.querySelector("[data-testid=message-action-sheet]")).toBeNull();
    expect(container.querySelector("[data-testid=touch-message-scrubber]")).toBeNull();
  });
});
