import { expect } from "e2e";

import { environmentId, runPromise, test, WEB } from "./t3.ts";

test(
  "The sidebar reopens an existing session after a reload",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const project = await t3.project("demo");
    const coordinator = await t3.thread({
      project,
      title: "Atlas",
      messages: ["Prepare the desk"],
      model: "session-plate",
    });
    const sessionPath = `/session/${await runPromise(environmentId(app.baseUrl ?? ""))}/${coordinator.threadId}`;
    await browser.setViewport({ width: 1320, height: 880 });
    await t3.open(sessionPath);
    await expect(screen.getByRole("table")).toBeVisible();
    await screen.getByRole("button", "Exit session mode").tap();

    const shortcut = screen.getByRole("button", "Open in session mode");
    await expect(shortcut).toBeVisible();
    await t3.open(coordinator);
    await expect(shortcut).toBeVisible();
    await app.screenshot("session-shortcut");
    await shortcut.tap();
    await expect(screen.getByRole("table")).toBeVisible();
    await expect(screen.getByRole("button", "Exit session mode")).toBeVisible();
  },
);
