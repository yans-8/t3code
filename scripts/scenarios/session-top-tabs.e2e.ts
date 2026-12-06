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
  "Session Mode keeps its lane rail beside an aligned draft and conversation",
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
    const navigation = screen.getByRole("tablist", "Session lanes");
    await expect(navigation).toHaveAttribute("aria-orientation", "vertical");
    await expect(screen.getByRole("heading", "Open lanes")).toBeHidden();
    await app.screenshot("session-plate-rail");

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
    await expect(screen.getByRole("button", "Approve")).toBeVisible();
    const checkAlignment = async () => {
      const alignment = await browser.evaluate(() => {
        const card = document.querySelector('[role="tabpanel"] [data-email-card]');
        const composer = document.querySelector('[role="tabpanel"] [data-chat-composer-stack]');
        const viewport = card?.closest('[data-slot="scroll-area-viewport"]');
        if (!card || !composer || !viewport)
          throw new Error("The lane draft and composer must both be visible");
        const draftBounds = card.getBoundingClientRect();
        const chatBounds = composer.getBoundingClientRect();
        return {
          edgeDifference: Math.max(
            Math.abs(draftBounds.left - chatBounds.left),
            Math.abs(draftBounds.right - chatBounds.right),
          ),
          scrollRange: viewport.scrollHeight - viewport.clientHeight,
        };
      });
      expect(alignment.edgeDifference).toBeLessThan(1);
      return alignment.scrollRange;
    };
    expect(await checkAlignment()).toBe(0);
    await app.screenshot("session-draft-and-chat");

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
    await browser.keyboard.press("ArrowUp");
    await expect(activeTab).toHaveText("Plate");
    await browser.keyboard.press("ArrowDown");
    await expect(activeTab).toHaveText("Baby purchases");

    await browser.setViewport({ width: 900, height: 800 });
    await checkAlignment();
    await browser.setViewport({ width: 700, height: 460 });
    await expect(navigation).toHaveAttribute("aria-orientation", "horizontal");
    expect(await checkAlignment()).toBeGreaterThan(0);
    await browser.keyboard.press("ArrowLeft");
    await expect(activeTab).toHaveText("Plate");
    await browser.keyboard.press("ArrowRight");
    await expect(screen.getByRole("textbox")).toHaveText("Compare the bundles");
  },
);
