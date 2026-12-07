import { createRoot } from "react-dom/client";
import { act, type ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { ThreadReopenCard } from "./ThreadReopenCard";

vi.mock("react-native", () => ({
  Dimensions: { get: () => ({ width: 390 }) },
  useWindowDimensions: () => ({ width: 390 }),
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
  }: {
    children: ReactNode;
    onPress: () => void;
    accessibilityLabel?: string;
  }) => (
    <button aria-label={accessibilityLabel} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("react-native-gesture-handler", () => ({
  GestureDetector: ({ children }: { children: ReactNode }) => <>{children}</>,
  Gesture: {
    Pan: () => {
      const gesture = {
        activeOffsetX: () => gesture,
        activeOffsetY: () => gesture,
        runOnJS: () => gesture,
        onStart: () => gesture,
        onUpdate: () => gesture,
        onEnd: () => gesture,
      };
      return gesture;
    },
  },
}));
vi.mock("react-native-reanimated", () => ({
  default: { View: ({ children }: { children: ReactNode }) => <div>{children}</div> },
  useSharedValue: (value: number) => ({ get: () => value, set: () => {} }),
  useAnimatedStyle: (fn: () => unknown) => fn(),
  interpolate: () => 1,
  withSpring: (v: number) => v,
  withTiming: (v: number) => v,
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
const base = {
  done: "Finished the task",
  next: "Review the result",
  approvals: 0,
  questions: 0,
  queued: 0,
  running: { run: false, subagents: 0, backgroundTasks: 0 },
};
it("collapses routine completions, expands on request, and automatically opens for an approval", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    const render = (approvals: number) =>
      act(async () =>
        root.render(
          <ThreadReopenCard
            handoff={{ ...base, approvals }}
            waitingTitle={approvals ? "Approve draft" : null}
            onWaiting={() => {}}
            onDismiss={() => {}}
          />,
        ),
      );
    await render(0);
    expect(container.textContent).not.toContain("Finished the task");
    const button = () =>
      container.querySelector<HTMLButtonElement>('button[aria-label="Where this thread stands"]')!;
    await act(async () => button().click());
    expect(container.textContent).toContain("Finished the task");
    await act(async () => button().click());
    expect(container.textContent).not.toContain("Finished the task");
    await render(1);
    expect(container.textContent).toContain("Approve draft");
    expect(container.textContent).toContain("Finished the task");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
