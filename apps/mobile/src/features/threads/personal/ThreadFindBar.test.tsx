import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { createRoot } from "react-dom/client";
import { act, type ReactNode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { ThreadFindBar } from "./ThreadFindBar";

const { jump, finish } = vi.hoisted(() => ({ jump: vi.fn(), finish: vi.fn() }));
vi.mock("../threadMessageJump", () => ({
  requestThreadMessageJump: jump,
  finishThreadMessageJump: finish,
}));
vi.mock("../../../state/orchestration", () => ({
  orchestrationEnvironment: { threadFind: (request: unknown) => request },
}));
vi.mock("../../../state/query", () => ({
  useEnvironmentQuery: (request: { input: { index: number } } | null) => ({
    successResult: request
      ? {
          value: {
            totalMatches: 2,
            activeIndex: request.input.index,
            match: { entryId: ["first", "second"][request.input.index], occurrence: 0 },
          },
        }
      : null,
  }),
}));
vi.mock("react-native", () => ({
  Keyboard: { dismiss: vi.fn() },
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  TextInput: ({
    onChangeText,
    onSubmitEditing,
  }: {
    onChangeText: (q: string) => void;
    onSubmitEditing: () => void;
  }) => (
    <input
      onInput={(event) => onChangeText(event.currentTarget.value)}
      onKeyDown={(event) => {
        if (event.key === "Enter") onSubmitEditing();
      }}
    />
  ),
}));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../../components/ui/IconButton", () => ({
  IconButton: ({
    accessibilityLabel,
    disabled,
    onPress,
  }: {
    accessibilityLabel: string;
    disabled: boolean;
    onPress: () => void;
  }) => <button aria-label={accessibilityLabel} disabled={disabled} onClick={onPress} />,
}));
it("finds messages across pages, wraps previous and next, and restores the prior reading position", async () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  const restore = vi.fn();
  const close = vi.fn();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  try {
    await act(async () =>
      root.render(
        <ThreadFindBar
          environmentId={EnvironmentId.make("host")}
          threadId={ThreadId.make("thread")}
          threadKey="host:thread"
          feed={[]}
          top={0}
          captureReturn={() => restore}
          onClose={close}
        />,
      ),
    );
    expect(jump).not.toHaveBeenCalled();
    const input = container.querySelector("input")!;
    await act(async () => {
      input.value = "notes";
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () =>
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })),
    );
    expect(jump).toHaveBeenLastCalledWith("host:thread", "first");
    const press = async (label: string) =>
      act(async () =>
        container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!.click(),
      );
    await press("Previous match");
    expect(jump).toHaveBeenLastCalledWith("host:thread", "second");
    await press("Next match");
    expect(jump).toHaveBeenLastCalledWith("host:thread", "first");
    await press("Close find and return to reading");
    expect(finish).toHaveBeenCalledWith("host:thread");
    expect(restore).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  }
});
