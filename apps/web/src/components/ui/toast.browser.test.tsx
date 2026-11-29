import { describe, expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { render } from "../../../test/render";
import { AnchoredToastProvider, ToastProvider, toastManager } from "./toast";

describe("toastManager", () => {
  it("shows a toast added before any provider mounted", async () => {
    toastManager.add({ type: "info", title: "Raised before the first render" });

    await using _screen = await render(<ToastProvider>{null}</ToastProvider>);

    await expect.element(page.getByText("Raised before the first render")).toBeVisible();
  });

  it("opens an actionable toast from its body without opening it on dismiss", async () => {
    await using _screen = await render(<ToastProvider>{null}</ToastProvider>);
    const activate = vi.fn();
    toastManager.add({ title: "Completed conversation", data: { onActivate: activate } });
    await page.getByText("Completed conversation").click();
    expect(activate).toHaveBeenCalledOnce();
    await page.getByRole("button", { name: "Dismiss notification" }).click();
    expect(activate).toHaveBeenCalledOnce();
  });

  it("exposes one Notifications landmark when both toast providers mount", async () => {
    await using _screen = await render(
      <ToastProvider>
        <AnchoredToastProvider>{null}</AnchoredToastProvider>
      </ToastProvider>,
    );

    const notifications = page.getByRole("region", { name: "Notifications" });
    await expect.element(notifications.first()).toBeInTheDocument();
    expect(
      notifications.elements(),
      "only the corner toast viewport should be a Notifications landmark",
    ).toHaveLength(1);
    await expect.element(notifications).toHaveAttribute("data-slot", "toast-viewport");

    const anchoredViewport = document.querySelector("[data-slot=toast-viewport-anchored]");
    expect(anchoredViewport).toHaveAttribute("aria-live", "polite");
  });
});

describe("toast swipe to dismiss", () => {
  const wheel = (target: Element, deltaX: number, deltaY = 0) =>
    target.dispatchEvent(new WheelEvent("wheel", { deltaX, deltaY, bubbles: true }));

  it("dismisses one toast per horizontal two-finger swipe", async () => {
    await using _screen = await render(<ToastProvider>{null}</ToastProvider>);
    const behind = toastManager.add({ type: "info", title: "Toast behind" });
    toastManager.add({ type: "info", title: "Toast in front" });
    const front = page.getByText("Toast in front");
    await expect.element(front).toBeVisible();

    for (const deltaX of [-20, -25, -30]) wheel(front.element(), deltaX);
    await expect.element(front).not.toBeInTheDocument();

    // The same gesture's momentum lands on the toast that moved up; it stays.
    const next = page.getByText("Toast behind");
    for (const deltaX of [-30, -30, -30]) wheel(next.element(), deltaX);
    await expect.element(next).toBeInTheDocument();
    toastManager.close(behind);
  });

  it("keeps the toast through a vertical scroll that drifts sideways", async () => {
    await using _screen = await render(<ToastProvider>{null}</ToastProvider>);
    const id = toastManager.add({ type: "info", title: "Scrolled toast" });
    const toast = page.getByText("Scrolled toast");
    await expect.element(toast).toBeVisible();

    wheel(toast.element(), 4, 30);
    for (const deltaX of [-30, -30, -30]) wheel(toast.element(), deltaX);
    await expect.element(toast).toBeInTheDocument();
    toastManager.close(id);
  });
});
