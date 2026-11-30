import {
  CommandId,
  ORCHESTRATION_V2_WS_METHODS,
  sessionThreadTag,
  ThreadId,
} from "@t3tools/contracts";
import { expect } from "e2e";
import * as Effect from "effect/Effect";

import { T3_HOME } from "../e2e.config.ts";
import { rpcClient, runPromise, test, WEB } from "./t3.ts";

test("The sidebar nests existing lanes under their session", WEB, async ({ t3, app, screen }) => {
  const project = await t3.project("demo");
  const coordinator = await t3.thread({
    project,
    title: "Atlas",
    messages: ["Prepare the desk"],
    model: "session-plate",
  });
  const lane = await t3.thread({
    project,
    title: "Venchi — Chocolate gift purchase",
    messages: ["Review the gift order"],
    model: "session-lane",
  });
  await runPromise(
    Effect.gen(function* () {
      const rpc = yield* rpcClient(T3_HOME, app.baseUrl ?? "");
      yield* rpc[ORCHESTRATION_V2_WS_METHODS.dispatchCommand]({
        type: "thread.tag.set",
        commandId: CommandId.make("scenario:session-sidebar-lanes"),
        threadId: ThreadId.make(lane.threadId),
        tag: sessionThreadTag(coordinator.threadId),
        tagged: true,
      });
    }).pipe(Effect.scoped),
  );

  await t3.open(coordinator);
  const coordinatorRow = screen.getByRole("button", /^Atlas(?:,|$)/);
  const laneRow = screen.getByRole("button", /^Venchi — Chocolate gift purchase(?:,|$)/);
  const disclosure = screen.getByRole("button", "Session lanes for Atlas");
  await expect(laneRow).toBeVisible();
  await app.screenshot("session-sidebar-lanes");
  await disclosure.tap();
  await expect(laneRow).not.toBeVisible();
  await expect(screen.getByText("Prepare the desk")).toBeVisible();
  await disclosure.tap();
  await laneRow.tap();
  await expect(screen.getByText("Review the gift order")).toBeVisible();
  await coordinatorRow.tap();
  await expect(screen.getByText("Prepare the desk")).toBeVisible();
  await screen.getByRole("button", "Open in session mode").tap();
  await expect(screen.getByRole("table")).toBeVisible();
});
