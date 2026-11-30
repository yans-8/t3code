import {
  CommandId,
  ORCHESTRATION_V2_WS_METHODS,
  sessionThreadTag,
  ThreadId,
} from "@t3tools/contracts";
import { expect } from "e2e";
import * as Effect from "effect/Effect";

import { T3_HOME } from "../e2e.config.ts";
import { environmentId, makeState, rpcClient, runPromise, test, WEB } from "./t3.ts";

test(
  "Session Mode separates General, Plate, and task conversations",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const origin = app.baseUrl ?? "";
    const project = await t3.project("demo");
    const coordinator = await t3.thread({
      project,
      title: "Atlas",
      messages: ["Prepare the desk"],
      model: "session-plate",
    });
    const lane = await t3.thread({
      project,
      title: "Baby purchases",
      messages: ["Review the purchases"],
      model: "session-lane",
    });
    await runPromise(
      Effect.gen(function* () {
        const rpc = yield* rpcClient(T3_HOME, origin);
        yield* rpc[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
          type: "thread.tag.set",
          commandId: CommandId.make("scenario:session-top-tabs"),
          threadId: ThreadId.make(lane.threadId),
          tag: sessionThreadTag(ThreadId.make(coordinator.threadId)),
          tagged: true,
        });
      }).pipe(Effect.scoped),
    );

    await t3.open("/settings/general");
    await screen.getByRole("switch", "In-app notifications").check();
    await browser.setViewport({ width: 1320, height: 880 });
    await t3.open(`/session/${await runPromise(environmentId(origin))}/${coordinator.threadId}`);
    await expect(screen.getByRole("table")).toBeVisible();
    await expect(screen.getByRole("tab", "General")).toBeVisible();
    await expect(screen.getByRole("heading", "Open lanes")).toBeHidden();
    await app.screenshot("session-plate-tabs");

    await runPromise(
      makeState(T3_HOME).cli([
        "thread",
        "send",
        lane.threadId,
        "Check the second bundle",
        "--wait",
        "--json",
      ]),
    );
    const toast = browser.locator('[data-slot="toast-description"]:has-text("Baby purchases")');
    await expect(toast).toBeVisible();
    await toast.tap();
    await expect(screen.getByText("Check the second bundle")).toBeVisible();
    await expect(browser.locator('[role="tab"][aria-selected="true"]')).toHaveText(
      "Baby purchases",
    );

    await screen.getByRole("tab", "General").tap();
    await expect(screen.getByText("Prepare the desk")).toBeVisible();
    await screen.getByRole("textbox").fill("Bring up the introduction email");
    await screen.getByRole("tab", "Baby purchases").tap();
    await expect(screen.getByText("Check the second bundle")).toBeVisible();
    await screen.getByRole("textbox").fill("Compare the bundles");
    await app.screenshot("session-lane-tabs");

    const activeTab = browser.locator('[role="tab"][aria-selected="true"]');
    await browser.keyboard.press("Control+Tab");
    await expect(activeTab).toHaveText("General");
    await expect(screen.getByRole("textbox")).toHaveText("Bring up the introduction email");
    await browser.keyboard.press("Control+Shift+Tab");
    await expect(activeTab).toHaveText("Baby purchases");
    await expect(screen.getByRole("textbox")).toHaveText("Compare the bundles");
    await browser.keyboard.press("Control+Shift+Tab");
    await expect(activeTab).toHaveText("Plate");
    await expect(screen.getByRole("table")).toBeVisible();
    await browser.keyboard.press("Control+Tab");
    await expect(activeTab).toHaveText("Baby purchases");
  },
);
