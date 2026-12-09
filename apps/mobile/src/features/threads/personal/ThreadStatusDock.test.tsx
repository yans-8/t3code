import { createRoot } from "react-dom/client";
import { act, type ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { ThreadStatusDock } from "./ThreadStatusDock";

vi.mock("react-native", () => ({
  Dimensions: { get: () => ({ width: 390 }) },
  useWindowDimensions: () => ({ width: 390 }),
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
    accessibilityLabel,
    accessible,
  }: {
    children: ReactNode;
    onPress: () => void;
    accessibilityLabel?: string;
    accessible?: boolean;
  }) => (
    <button
      aria-label={accessibilityLabel ?? (accessible === false ? "backdrop" : undefined)}
      onClick={onPress}
    >
      {children}
    </button>
  ),
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("react-native-gesture-handler", () => ({
  GestureDetector: ({ children }: { children: ReactNode }) => <>{children}</>,
  Gesture: {
    Pan: () => {
      const gesture = {
        activeOffsetX: () => gesture,
        activeOffsetY: () => gesture,
        failOffsetX: () => gesture,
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
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("../../../components/ui/GlassSurface", () => ({
  GlassSurface: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../../components/ui/OverlayPortal", () => ({
  OverlayPortal: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("../../../lib/appHaptics", () => ({ selectionAsync: async () => {} }));
const base = {
  done: "Finished the task",
  next: "Review the result",
  approvals: 0,
  questions: 0,
  queued: 0,
  running: { run: false, subagents: 0, backgroundTasks: 0 },
};
it("keeps the status in a small capsule, opens it on request, and only marks an approval", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    const render = (approvals: number) =>
      act(async () =>
        root.render(
          <ThreadStatusDock
            handoff={{ ...base, approvals }}
            agents={null}
            waitingTitle={approvals ? "Approve draft" : null}
            onWaiting={() => {}}
            onOpenAgents={() => {}}
            hideCapsule={false}
            showScrollToEnd={false}
            onScrollToEnd={() => {}}
          />,
        ),
      );
    const capsule = () =>
      container.querySelector<HTMLButtonElement>('button[aria-label^="Where this thread stands"]')!;
    await render(0);
    expect(capsule().getAttribute("aria-label")).toBe("Where this thread stands: Done");
    expect(container.textContent).not.toContain("Finished the task");
    await act(async () => capsule().click());
    expect(container.textContent).toContain("Finished the task");
    await act(async () =>
      container.querySelector<HTMLButtonElement>('button[aria-label="backdrop"]')!.click(),
    );
    expect(container.textContent).not.toContain("Finished the task");
    await render(1);
    expect(capsule().getAttribute("aria-label")).toBe("Where this thread stands: 1 approval");
    expect(container.textContent).not.toContain("Approve draft");
    await act(async () => capsule().click());
    expect(container.textContent).toContain("Approve draft");
    expect(container.textContent).toContain("Finished the task");
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
