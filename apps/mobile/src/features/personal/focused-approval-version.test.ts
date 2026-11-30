import {
  MessageId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ProjectedTurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import { expect, it } from "vite-plus/test";

import { discoverFocusedApprovals, latestFocusedApprovalForTask } from "./focused-approval-version";

const threadId = ThreadId.make("acme");
const runId = RunId.make("run-2");
const oldRun = RunId.make("run-1");
const base = {
  id: TurnItemId.make("reply"),
  threadId,
  runId,
  ordinal: 1,
  status: "completed" as const,
  nodeId: null,
  providerThreadId: null,
  providerTurnId: null,
  nativeItemRef: null,
  parentItemId: null,
  title: null,
  startedAt: null,
  completedAt: null,
  updatedAt: DateTime.makeUnsafe("2026-11-29T14:00:00Z"),
};
function row(item: OrchestrationV2ProjectedTurnItem["item"]): OrchestrationV2ProjectedTurnItem {
  return {
    visibility: "local",
    position: 0,
    sourceThreadId: threadId,
    sourceItemId: item.id,
    item,
  };
}
function mail(code = "v1", body = "Samples depart Monday.", run = runId) {
  const text = [
    "Priya asked for the factory date.",
    "```email",
    JSON.stringify({
      task_id: "acme",
      code,
      to: "priya@example.com",
      thread: "mail-acme",
      subject: "Mailer samples",
      body,
    }),
    "```",
  ].join("\n");
  return row({
    ...base,
    type: "assistant_message",
    runId: run,
    messageId: MessageId.make("source"),
    text,
    streaming: false,
  });
}
function command(code: string, output: string) {
  return row({
    ...base,
    type: "command_execution",
    input: "send_approved.py acme --approve " + code,
    output,
    exitCode: 0,
  });
}
it("finds an unread completed mail, preserves its source, and skips an unrelated earlier turn", () => {
  expect(discoverFocusedApprovals([mail()], runId, null)).toMatchObject([
    { sourceText: "Priya asked for the factory date.", draft: { code: "v1" } },
  ]);
  expect(discoverFocusedApprovals([mail("v1", "Older", oldRun)], runId, null)).toEqual([]);
  expect(discoverFocusedApprovals([mail("v1", "Older", oldRun)], runId, "acme")).toHaveLength(1);
});
it("keeps only local finished messages and the latest version of each task", () => {
  const draft = mail("v3");
  const inherited = { ...draft, visibility: "inherited" as const };
  const streaming = row({
    ...base,
    type: "assistant_message",
    messageId: MessageId.make("still-writing"),
    text: "",
    streaming: true,
  });
  const rows = [mail(), mail("v2", "Revised"), inherited, streaming];
  expect(discoverFocusedApprovals(rows, runId, null)).toMatchObject([
    { draft: { code: "v2", body: "Revised" } },
  ]);
  expect(latestFocusedApprovalForTask(rows, "acme")?.draft.code).toBe("v2");
});
it("distinguishes a matching delivered receipt from earlier, ambiguous and failed commands", () => {
  const receipt = JSON.stringify({ state: "sent", draft_id: "mail-draft", thread_id: "mail-acme" });
  expect(discoverFocusedApprovals([mail(), command("v1", receipt)], runId, null)).toEqual([]);
  expect(
    discoverFocusedApprovals([mail(), command("v1", receipt), mail("v2", "Changed")], runId, null),
  ).toHaveLength(1);
  expect(
    discoverFocusedApprovals([mail(), command("v1", receipt), mail("v1", "Changed")], runId, null),
  ).toHaveLength(1);
  expect(
    discoverFocusedApprovals(
      [mail(), command("v1", JSON.stringify({ state: "held" }))],
      runId,
      null,
    ),
  ).toHaveLength(1);
});

it("separates pending confirmations from a decision and an ambiguous send", () => {
  expect(discoverFocusedApprovals([mail()], runId, null)[0]?.reviewState).toBeUndefined();
  expect(discoverFocusedApprovals([mail(), command("v1", "")], runId, null)[0]?.reviewState).toBe(
    "pending",
  );
  expect(
    discoverFocusedApprovals(
      [mail(), command("v1", JSON.stringify({ state: "held" }))],
      runId,
      null,
    )[0]?.reviewState,
  ).toBe("check");
});
