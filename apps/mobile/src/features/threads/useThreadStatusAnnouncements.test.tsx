import { RunId, type OrchestrationV2RunStatus } from "@t3tools/contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

const signals = vi.hoisted(() => ({
  platform: { OS: process.env.T3_MOBILE_TEST_PLATFORM === "android" ? "android" : "ios" },
  focused: true,
  appActive: true,
  haptic: vi.fn(),
  speak: vi.fn(),
}));

vi.mock("@react-navigation/native", () => ({ useIsFocused: () => signals.focused }));
vi.mock("react-native", () => ({
  AccessibilityInfo: { announceForAccessibilityWithOptions: signals.speak },
  Platform: signals.platform,
}));
vi.mock("../../lib/appState", () => ({ useAppActive: () => signals.appActive }));
vi.mock("../../lib/appHaptics", () => ({
  NotificationFeedbackType: { Warning: "warning", Error: "error", Success: "success" },
  notificationAsync: signals.haptic,
}));

import { useThreadStatusAnnouncements } from "./useThreadStatusAnnouncements";

type Frame = Parameters<typeof useThreadStatusAnnouncements>[0];

function Announcer(input: Frame) {
  useThreadStatusAnnouncements(input);
  return null;
}

const idle: Frame = {
  threadKey: "environment:thread",
  subject: "Inbox",
  connected: true,
  detailBehind: false,
  approvalRequestId: null,
  userInputRequestId: null,
  shellRequestId: null,
  shellPendingUserInput: false,
  working: false,
  run: null,
};

function run(id: string, status: OrchestrationV2RunStatus) {
  return { runId: RunId.make(id), status };
}

function withAnnouncer(test: (render: (frame: Partial<Frame>) => void) => void) {
  const globals: typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean } = globalThis;
  const previous = globals.IS_REACT_ACT_ENVIRONMENT;
  globals.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement("div"));
  try {
    test((frame) => act(() => root.render(<Announcer {...idle} {...frame} />)));
  } finally {
    act(() => root.unmount());
    if (previous === undefined) delete globals.IS_REACT_ACT_ENVIRONMENT;
    else globals.IS_REACT_ACT_ENVIRONMENT = previous;
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  signals.focused = true;
  signals.appActive = true;
});

const ios = signals.platform.OS === "ios";

it("announces work and stops aloud, with iOS feedback for each fresh approval, input and result", () => {
  withAnnouncer((render) => {
    const working = { working: true, run: run("one", "running") };
    const approval = { ...working, approvalRequestId: "approval" };
    const input = { ...working, userInputRequestId: "question" };
    const done = { run: run("one", "completed") };
    render({});
    render(working);
    expect(signals.haptic).not.toHaveBeenCalled();
    render(approval);
    render(working);
    render(input);
    render(working);
    // The card can reappear for the same request. It is still the same haptic event.
    render(input);
    render(done);
    render({ ...done, subject: "Inbox one" });
    render({ working: true, run: run("two", "running") });
    render({ run: run("two", "failed") });
    render(working);
    render(done);
    render({ working: true, run: run("three", "running") });
    render({ run: run("three", "interrupted") });

    expect(signals.haptic.mock.calls).toEqual(
      ios ? [["warning"], ["warning"], ["success"], ["error"]] : [],
    );
    expect(signals.speak).toHaveBeenCalledWith("Working: Inbox", { queue: true });
    expect(signals.speak).toHaveBeenCalledWith("Needs approval: Inbox", { queue: true });
    expect(signals.speak).toHaveBeenCalledWith("Needs your input: Inbox", { queue: true });
    expect(signals.speak).toHaveBeenCalledWith("Done: Inbox", { queue: true });
    expect(signals.speak).toHaveBeenCalledWith("Failed: Inbox", { queue: true });
    expect(signals.speak).toHaveBeenCalledWith("Stopped: Inbox", { queue: true });
  });
});

it("keeps cached and hydrated frames silent and remembers request IDs after refocus", () => {
  withAnnouncer((render) => {
    const history = { run: run("old", "completed") };
    render({ ...history, connected: false });
    render({ ...history, detailBehind: true });
    render(history);
    expect(signals.haptic).not.toHaveBeenCalled();
    expect(signals.speak).not.toHaveBeenCalled();

    const working = { working: true, run: run("live", "running") };
    const input = {
      ...working,
      shellRequestId: "shell-only",
      shellPendingUserInput: true,
    };
    render(working);
    render(input);
    expect(signals.haptic.mock.calls).toEqual(ios ? [["warning"]] : []);

    signals.focused = false;
    render(input);
    signals.focused = true;
    render(working);
    render(input);
    signals.appActive = false;
    render({ run: run("live", "failed") });
    signals.appActive = true;
    render({ run: run("live", "failed") });
    expect(signals.haptic.mock.calls).toEqual(ios ? [["warning"]] : []);
  });
});
