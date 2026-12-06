import {
  CommandId,
  ORCHESTRATION_V2_WS_METHODS,
  sessionThreadTag,
  ThreadId,
} from "@t3tools/contracts";
import { expect } from "e2e";
import * as Effect from "effect/Effect";

import { T3_HOME } from "../e2e.config.ts";
import { environmentId, rpcClient, runPromise, test, WEB } from "./t3.ts";

test(
  "Finish archives a Session lane and Undo restores it",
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
      title: "Review purchases",
      messages: ["Review"],
      model: "session-lane",
    });
    await runPromise(
      Effect.gen(function* () {
        const rpc = yield* rpcClient(T3_HOME, origin);
        yield* rpc[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
          type: "thread.tag.set",
          commandId: CommandId.make("scenario:session-finish-archives-lane"),
          threadId: ThreadId.make(lane.threadId),
          tag: sessionThreadTag(ThreadId.make(coordinator.threadId)),
          tagged: true,
        });
      }).pipe(Effect.scoped),
    );

    await browser.setViewport({ width: 1000, height: 800 });
    await t3.open(`/session/${await runPromise(environmentId(origin))}/${coordinator.threadId}`);
    const tab = screen.getByRole("tab", /^Review purchases/);
    await expect(screen.getByRole("table")).toBeVisible();
    await tab.tap();
    await expect(screen.getByRole("button", "Approve")).toBeVisible();
    await expect(
      browser.locator('[data-chat-composer-form] [contenteditable="true"]'),
    ).toBeVisible();
    await screen.getByRole("button", "Finish").tap();
    await expect(tab).toBeHidden();

    const archivedLane = await runPromise(
      Effect.gen(function* () {
        const rpc = yield* rpcClient(T3_HOME, origin);
        const snapshot = yield* rpc[ORCHESTRATION_V2_WS_METHODS.getArchivedShellSnapshot]({});
        return snapshot.threads.find((thread) => thread.id === lane.threadId);
      }).pipe(Effect.scoped),
    );
    expect(archivedLane?.archivedAt).toBeTruthy();
    expect(archivedLane?.settledOverride).not.toBe("settled");

    await screen.getByRole("button", "Undo").tap();
    await expect(tab).toBeVisible();
  },
);
