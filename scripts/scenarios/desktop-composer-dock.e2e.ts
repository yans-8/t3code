/// <reference lib="dom" />
import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "The desktop transcript stays above the composer when an attachment is added",
  WEB,
  async ({ app, browser, screen, t3 }) => {
    const project = await t3.project("Operating Crew");
    const thread = await t3.thread({
      project,
      title: "Atlas deal plans — nine updates for review",
      messages: ["Reconcile the carrier invoice"],
      model: "invoice-activity",
    });
    await browser.setViewport({ width: 1120, height: 680 });
    await t3.open(thread);
    await expect(browser.locator('svg[data-thread-title-icon="deals"]')).toBeVisible();
    await browser.locator("[data-markdown-details-summary]").tap();
    await browser.locator("[data-scroll-lock]").tap();
    const composer = screen.getByRole("textbox", /Message/);
    await composer.tap();
    await browser.keyboard.type("Check the residential fee.");
    await browser.evaluate(() => {
      const clipboardData = new DataTransfer();
      clipboardData.items.add(
        new File(["invoice"], "invoice-evidence.txt", { type: "text/plain" }),
      );
      document.activeElement?.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
      );
      return null;
    });
    await expect(screen.getByText("invoice-evidence.txt", { exact: true })).toBeVisible();
    const bounds = await browser.evaluate(() => {
      function rect(selector: string) {
        const el = document.querySelector(selector);
        if (!el) throw new Error("Missing " + selector);
        return el.getBoundingClientRect();
      }
      return {
        transcriptBottom: rect("[data-assistant-citation-viewport]").bottom,
        dockTop: rect("[data-chat-composer-overlay]").top,
        controlsBottom: rect("[data-scroll-to-end]").bottom,
        editorTop: rect("[data-testid=composer-editor]").top,
      };
    });
    expect(bounds.transcriptBottom).toBeLessThanOrEqual(bounds.dockTop + 1);
    expect(bounds.controlsBottom).toBeLessThanOrEqual(bounds.editorTop + 1);
    await app.screenshot("desktop-composer-dock");

    const toggle = screen.getByRole("button", { name: "Toggle main sidebar", exact: true });
    await expect(toggle).toBeVisible();
    const togglePosition = await browser.evaluate(() => {
      const control = document.querySelector("[data-sidebar-control] button");
      const sidebar = document.querySelector("[data-app-sidebar]");
      if (!control || !sidebar) throw new Error("Missing sidebar or toggle");
      const sidebarEdge = sidebar.getBoundingClientRect().right;
      const controlEdge = control.getBoundingClientRect().right;
      return sidebarEdge - controlEdge;
    });
    expect(togglePosition).toBeGreaterThanOrEqual(0);
    expect(togglePosition).toBeLessThan(24);

    await toggle.tap();
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await toggle.tap();
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
  },
);
