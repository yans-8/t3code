import {
  CommandId,
  ORCHESTRATION_V2_WS_METHODS,
  sessionThreadTag,
  ThreadId,
  type RuntimeMode,
} from "@t3tools/contracts";
import { expect } from "e2e";
import * as Effect from "effect/Effect";

import { T3_HOME } from "../e2e.config.ts";
import { environmentId, makeState, rpcClient, runPromise, test, WEB } from "./t3.ts";

for (const [width, height] of [
  [1730, 1050],
  [1120, 800],
  [700, 650],
] as const) {
  test(
    `Workbench reviews a revised email and restores the selected words at ${width}px`,
    WEB,
    async ({ t3, app, browser, screen }) => {
      const origin = app.baseUrl ?? "";
      const project = await t3.project("Workbench");
      const coordinator = await t3.thread({
        project,
        title: "Coordinator",
        messages: ["Prepare the plate"],
        model: "session-plate",
      });
      const ember = await t3.thread({
        project,
        title: "Ember",
        model: "invoice-activity",
        messages: ["Reconcile the carrier invoice"],
      });
      const acme = await t3.thread({
        project,
        title: "Acme",
        messages: ["Prepare the sample reply", "Use the shorter revision"],
        model: "session-lane",
      });
      await runPromise(
        Effect.gen(function* () {
          const rpc = yield* rpcClient(T3_HOME, origin);
          for (const lane of [ember, acme])
            yield* rpc[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
              type: "thread.tag.set",
              commandId: CommandId.make(`workbench:${lane.threadId}`),
              threadId: ThreadId.make(lane.threadId),
              tag: sessionThreadTag(ThreadId.make(coordinator.threadId)),
              tagged: true,
            });
        }).pipe(Effect.scoped),
      );
      await browser.setViewport({ width, height });
      await t3.open(`/session/${await runPromise(environmentId(origin))}/${coordinator.threadId}`);
      await screen.getByRole("tab", /^Ember/).tap();
      await browser
        .locator(
          '[role="tabpanel"] [data-slot="scroll-area-viewport"] [data-markdown-details-summary]',
        )
        .tap();
      const passage = "The quoted rate covers the base service charge.";
      const readPosition = async (set: boolean) =>
        browser.evaluate(
          ({ passage, set }) => {
            const card = document.querySelector(
              '[role="tabpanel"] [data-markdown-details-open="true"]',
            );
            const sentence = Array.from(card?.querySelectorAll("p") ?? []).find(
              (el) => el.textContent === passage,
            );
            const viewport = card?.closest<HTMLElement>('[data-slot="scroll-area-viewport"]');
            if (!viewport || !sentence) throw new Error("Missing expanded invoice evidence");
            if (set)
              viewport.scrollTop +=
                sentence.getBoundingClientRect().top - viewport.getBoundingClientRect().top - 24;
            return {
              scroll: viewport.scrollTop,
              offset: sentence.getBoundingClientRect().top - viewport.getBoundingClientRect().top,
              height: viewport.clientHeight,
            };
          },
          { passage, set },
        );
      await expect.poll(async () => (await readPosition(true)).scroll).toBeGreaterThan(0);
      const before = await readPosition(true);
      expect(before.scroll).toBeGreaterThan(0);
      expect(before.offset).toBeGreaterThanOrEqual(0);
      expect(before.offset).toBeLessThan(before.height);
      const editor = browser.locator('[role="tabpanel"] [contenteditable="true"][role="textbox"]');
      await editor.fill("Check the fuel surcharge");
      await browser.evaluate(() => {
        const editor = document.querySelector<HTMLElement>(
          '[role="tabpanel"] [contenteditable="true"][role="textbox"]',
        );
        const text = editor && document.createTreeWalker(editor, NodeFilter.SHOW_TEXT).nextNode();
        if (!editor || !text) throw new Error("Missing Ember composer text");
        editor.focus();
        window.getSelection()?.setBaseAndExtent(text, 10, text, 24);
        const acme = Array.from(document.querySelectorAll<HTMLElement>('[role="tab"]')).find(
          (tab) => tab.textContent?.includes("Acme"),
        );
        if (!acme) throw new Error("No Acme lane");
        acme.focus();
        return true;
      });
      await browser.keyboard.down("Space");
      await expect(browser.locator("[data-thread-peek]")).toBeVisible();
      await browser.keyboard.up("Space");
      await expect(browser.locator("[data-thread-peek]")).toBeHidden();
      await browser.keyboard.press("Enter");
      const sheet = browser.locator("[data-thread-review]");
      await expect(sheet).toBeVisible();
      const card = browser
        .locator('[data-thread-review] [data-email-card]:has-text("Samples ship Dec 8")')
        .last();
      await expect(card).toBeVisible();
      await app.screenshot(`workbench-review-${width}`);
      await card.getByRole("button", "Approve").tap();
      await expect(
        browser
          .locator("[data-thread-review]")
          .getByText(/Approved:.*Mailer samples/)
          .last(),
      ).toBeVisible();
      await sheet.getByRole("button", "Return").tap();
      await expect(editor).toBeFocused();
      const after = await readPosition(false);
      expect(Math.abs(after.offset - before.offset)).toBeLessThanOrEqual(2);
      expect(after.scroll).toBe(before.scroll);
      expect(await browser.evaluate(() => window.getSelection()?.toString() ?? "")).toBe(
        "fuel surcharge",
      );
      await browser.keyboard.type("residential fee");
      await expect(editor).toHaveText("Check the residential fee");
      await app.screenshot(`workbench-return-${width}`);
      await expect(browser.locator('[role="tab"][aria-selected="true"]')).toHaveText("Ember");
    },
  );
}

test(
  "Next skips the selected Session lane and keeps the other lane's reviewed reply on screen",
  WEB,
  async ({ t3, app, browser, screen }) => {
    const origin = app.baseUrl ?? "";
    const project = await t3.project("Session Next");
    const setMode = (mode: RuntimeMode) =>
      runPromise(
        Effect.gen(function* () {
          const rpc = yield* rpcClient(T3_HOME, origin);
          const previous = (yield* rpc["server.getSettings"]({})).defaultRuntimeMode;
          yield* rpc["server.updateSettings"]({ patch: { defaultRuntimeMode: mode } });
          return previous;
        }).pipe(Effect.scoped),
      );
    const previousMode = await setMode("approval-required");
    const a = await t3
      .thread({
        project,
        title: "Lane A",
        messages: ["Write the file"],
        model: "approval",
      })
      .finally(() => setMode(previousMode));
    const b = await t3.thread({
      project,
      title: "Lane B",
      messages: ["Prepare the sample reply"],
      model: "session-lane",
    });
    const coordinator = await t3.thread({
      project,
      title: "Coordinator",
      messages: ["Prepare the plate"],
      model: "session-plate",
    });
    await t3.open("/settings/general");
    await screen.getByRole("switch", "Next button").check();

    await t3.open(b);
    await expect(screen.getByRole("button", "Approve")).toBeVisible();
    await runPromise(
      Effect.gen(function* () {
        const rpc = yield* rpcClient(T3_HOME, origin);
        yield* rpc[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
          type: "thread.settle",
          commandId: CommandId.make("next:settle-coordinator"),
          threadId: ThreadId.make(coordinator.threadId),
        });
        for (const lane of [a, b])
          yield* rpc[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
            type: "thread.tag.set",
            commandId: CommandId.make(`next:${lane.threadId}`),
            threadId: ThreadId.make(lane.threadId),
            tag: sessionThreadTag(ThreadId.make(coordinator.threadId)),
            tagged: true,
          });
      }).pipe(Effect.scoped),
    );
    await t3.open(`/session/${await runPromise(environmentId(origin))}/${coordinator.threadId}`);
    await screen.getByRole("tab", /^Lane A/).tap();
    const laneEditor = browser.locator(
      '[role="tabpanel"] [contenteditable="true"][role="textbox"]',
    );
    await laneEditor.fill("Compare the carrier quote before approving.");
    await runPromise(
      makeState(T3_HOME).cli([
        "thread",
        "send",
        b.threadId,
        "Show the shorter revision",
        "--wait",
        "--json",
      ]),
    );
    await screen.getByRole("button", /^Next thread that needs you/).tap();
    await expect(browser.locator('[role="tab"][aria-selected="true"]')).toHaveText("Lane B");
    await expect(
      browser.locator('[role="tabpanel"] [data-email-card]:has-text("Samples ship Dec 8")'),
    ).toBeVisible();
    expect(await browser.evaluate(() => location.pathname)).toContain("/session/");
    await screen.getByRole("tab", /^Lane A/).tap();
    await expect(laneEditor).toHaveText("Compare the carrier quote before approving.");
    await expect(laneEditor).toBeFocused();
  },
);
