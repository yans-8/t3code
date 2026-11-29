import { describe, expect, it, vi } from "vite-plus/test";
import { act, render } from "../../../test/render";
import { SessionResizeHandle } from "./SessionResizeHandle";

describe("session panel resizing", () => {
  it("moves by pointer and keyboard and respects minimum widths", async () => {
    await using screen = await render(
      <div style={{ display: "flex", width: 800 }}>
        <div style={{ flex: "0 0 400px" }} />
        <SessionResizeHandle label="Resize lanes" minBefore={260} minAfter={260} />
        <div style={{ flex: "1 1 0" }} />
      </div>,
      { router: false },
    );
    const handle = screen.container.querySelector<HTMLElement>('[role="separator"]')!;
    const before = handle.previousElementSibling as HTMLElement;
    const after = handle.nextElementSibling as HTMLElement;
    using _capture = vi.spyOn(handle, "setPointerCapture").mockImplementation(() => {});
    const pointer = { bubbles: true, pointerId: 1, button: 0 };
    await act(() => {
      handle.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, clientX: 400 }));
      handle.dispatchEvent(new PointerEvent("pointermove", { ...pointer, clientX: 460 }));
      handle.dispatchEvent(new PointerEvent("pointerup", { ...pointer, clientX: 460 }));
    });
    expect(before.offsetWidth).toBe(460);
    expect(after.offsetWidth).toBeGreaterThanOrEqual(260);
    await act(() =>
      handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })),
    );
    expect(before.offsetWidth).toBe(440);
    await act(() => {
      handle.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, clientX: 400 }));
      handle.dispatchEvent(new PointerEvent("pointermove", { ...pointer, clientX: -1000 }));
      handle.dispatchEvent(new PointerEvent("pointerup", { ...pointer, clientX: -1000 }));
    });
    expect(before.offsetWidth).toBe(260);
  });
  it("resizes the pinned item vertically", async () => {
    await using screen = await render(
      <div style={{ display: "flex", flexDirection: "column", height: 600 }}>
        <div style={{ flex: "0 0 250px", maxHeight: "50%" }} />
        <SessionResizeHandle horizontal label="Resize pinned item" minBefore={80} minAfter={160} />
        <div style={{ flex: "1 1 0" }} />
      </div>,
      { router: false },
    );
    const handle = screen.container.querySelector<HTMLElement>('[role="separator"]')!;
    const before = handle.previousElementSibling as HTMLElement;
    await act(() =>
      handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true })),
    );
    expect(before.offsetHeight).toBe(270);
    expect(handle.getAttribute("aria-orientation")).toBe("horizontal");
  });
});
