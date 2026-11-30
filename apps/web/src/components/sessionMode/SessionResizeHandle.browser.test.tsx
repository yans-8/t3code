import { describe, expect, it, vi } from "vite-plus/test";
import { act, render } from "../../../test/render";
import { SessionResizeHandle } from "./SessionResizeHandle";

describe("session panel resizing", () => {
  it("restores the session size and clamps it to the new window", async () => {
    const storageKey = "test-session-width";
    window.localStorage.setItem(storageKey, "620");
    try {
      await using screen = await render(
        <div style={{ display: "flex", width: 800 }}>
          <div style={{ flex: "0 0 400px" }} />
          <SessionResizeHandle
            label="Resize lanes"
            minBefore={260}
            minAfter={260}
            storageKey={storageKey}
          />
          <div style={{ flex: "1 1 0" }} />
        </div>,
        { router: false },
      );
      const handle = screen.container.querySelector<HTMLElement>('[role="separator"]')!;
      const before = handle.previousElementSibling as HTMLElement;
      const after = handle.nextElementSibling as HTMLElement;
      const maxWidth = 800 - handle.offsetWidth - 260;
      expect(before.offsetWidth).toBe(maxWidth);
      expect(after.offsetWidth).toBe(260);
      await act(() =>
        handle.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true })),
      );
      expect(window.localStorage.getItem(storageKey)).toBe(String(maxWidth - 20));
    } finally {
      window.localStorage.removeItem(storageKey);
    }
  });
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
  it("restores automatic pinned item sizing on double-click and after reopening", async () => {
    const storageKey = "test-session-height-reset";
    const lane = (
      <div style={{ display: "flex", flexDirection: "column", height: 600 }}>
        <style>{`
          [data-test-pinned-item] { flex-shrink: 0; max-height: 50%; }
          [data-test-pinned-item] + [role="separator"] { flex: 0 0 4px; }
          [data-test-pinned-item] + [role="separator"] + div { flex: 1 1 0; }
        `}</style>
        <div data-test-pinned-item="">
          <div style={{ height: 120 }} />
        </div>
        <SessionResizeHandle
          horizontal
          label="Resize pinned item"
          minBefore={80}
          minAfter={160}
          storageKey={storageKey}
        />
        <div />
      </div>
    );
    window.localStorage.setItem(storageKey, "320");
    try {
      {
        await using screen = await render(lane, { router: false });
        const handle = screen.container.querySelector<HTMLElement>('[role="separator"]')!;
        const before = handle.previousElementSibling as HTMLElement;
        const content = before.firstElementChild as HTMLElement;
        expect(before.offsetHeight).toBe(320);

        await screen.getByRole("separator").dblClick();

        expect(window.localStorage.getItem(storageKey)).toBeNull();
        expect(before.offsetHeight).toBe(120);
        content.style.height = "400px";
        expect(before.offsetHeight).toBe(300);
      }
      await using reopened = await render(lane, { router: false });
      const handle = reopened.container.querySelector<HTMLElement>('[role="separator"]')!;
      expect((handle.previousElementSibling as HTMLElement).offsetHeight).toBe(120);
    } finally {
      window.localStorage.removeItem(storageKey);
    }
  });
  it("keeps the coordinator chat visible when a long plate is dragged", async () => {
    await using screen = await render(
      <div style={{ display: "flex", flexDirection: "column", height: 600 }}>
        <div
          style={{
            display: "flex",
            minHeight: 0,
            maxHeight: "55%",
            flexShrink: 0,
            flexDirection: "column",
          }}
        >
          <div style={{ flexShrink: 0, height: 32 }}>Plate</div>
          <div style={{ minHeight: 0, flex: "1 1 0%", overflowY: "auto" }}>
            <div style={{ height: 1800 }}>Long plate</div>
          </div>
        </div>
        <SessionResizeHandle horizontal label="Resize plate" minBefore={80} minAfter={160} />
        <div style={{ flex: "1 1 0", minHeight: 0 }}>Chat composer</div>
      </div>,
      { router: false },
    );
    const handle = screen.container.querySelector<HTMLElement>('[role="separator"]')!;
    const plate = handle.previousElementSibling as HTMLElement;
    const chat = handle.nextElementSibling as HTMLElement;
    using _capture = vi.spyOn(handle, "setPointerCapture").mockImplementation(() => {});
    const pointer = { bubbles: true, pointerId: 1, button: 0 };
    await act(() => {
      handle.dispatchEvent(new PointerEvent("pointerdown", { ...pointer, clientY: 330 }));
      handle.dispatchEvent(new PointerEvent("pointermove", { ...pointer, clientY: 430 }));
      handle.dispatchEvent(new PointerEvent("pointerup", { ...pointer, clientY: 430 }));
    });
    expect(plate.offsetHeight).toBeLessThanOrEqual(436);
    expect(chat.offsetHeight).toBeGreaterThanOrEqual(160);
    expect(chat.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      screen.container.firstElementChild!.getBoundingClientRect().bottom + 1,
    );
  });
});
