import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const state = vi.hoisted(() => ({ focused: false, active: false }));
vi.mock("@react-navigation/native", () => ({ useIsFocused: () => state.focused }));
vi.mock("../../lib/appState", () => ({ useAppActive: () => state.active }));

import { AskT3AutoDictation } from "./AskT3AutoDictation";

it("waits for an unlocked focused app and microphone readiness, then starts once", () => {
  const root = createRoot(document.createElement("div"));
  const start = vi.fn();
  const consume = vi.fn();
  const render = (ready: boolean) =>
    act(() =>
      root.render(
        <StrictMode>
          <AskT3AutoDictation
            canStart={ready}
            hasExistingContent={false}
            onConsume={consume}
            onStart={start}
          />
        </StrictMode>,
      ),
    );
  try {
    state.focused = false;
    state.active = false;
    render(true);
    state.focused = true;
    render(true);
    expect(start).not.toHaveBeenCalled();
    state.active = true;
    render(false);
    expect(start).not.toHaveBeenCalled();
    render(true);
    expect(start).toHaveBeenCalledOnce();
    expect(consume).toHaveBeenCalledOnce();
    state.active = false;
    render(true);
    state.active = true;
    render(true);
    expect(start).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
  }
});

it("never starts if the user has already typed or begun dictation", () => {
  const root = createRoot(document.createElement("div"));
  const start = vi.fn();
  const consume = vi.fn();
  state.active = true;
  state.focused = true;
  try {
    act(() =>
      root.render(
        <AskT3AutoDictation
          canStart={false}
          hasExistingContent
          onConsume={consume}
          onStart={start}
        />,
      ),
    );
    act(() =>
      root.render(
        <AskT3AutoDictation
          canStart
          hasExistingContent={false}
          onConsume={consume}
          onStart={start}
        />,
      ),
    );
    expect(consume).toHaveBeenCalledOnce();
    expect(start).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
  }
});
