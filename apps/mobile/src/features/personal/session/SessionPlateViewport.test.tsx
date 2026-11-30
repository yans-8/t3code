import { act, type CSSProperties, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { SessionPlateViewport } from "./SessionPlateViewport";

vi.mock("react-native", () => ({
  StyleSheet: {
    create: (styles: object) => styles,
  },
  View: (props: { children: ReactNode; pointerEvents: string; style: CSSProperties }) => (
    <div style={props.style} data-pointer-events={props.pointerEvents}>
      {props.children}
    </div>
  ),
}));

it("clips the translated plate to the session while leaving the lane controls tappable", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  try {
    act(() =>
      root.render(
        <SessionPlateViewport>
          <div style={{ transform: "translateY(-500px)" }}>Plate composer</div>
        </SessionPlateViewport>,
      ),
    );
    const viewport = container.querySelector<HTMLDivElement>("[data-pointer-events]")!;
    expect(viewport.style.overflow).toBe("hidden");
    expect(viewport.style.position).toBe("absolute");
    expect([
      viewport.style.top,
      viewport.style.right,
      viewport.style.bottom,
      viewport.style.left,
    ]).toEqual(["0px", "0px", "0px", "0px"]);
    expect(viewport.dataset.pointerEvents).toBe("box-none");
    expect(viewport.textContent).toBe("Plate composer");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
