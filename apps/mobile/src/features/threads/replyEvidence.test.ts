import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";
import { evidenceForReply, recordedFilePassage } from "./replyEvidence";
import { readWorkflowEvidenceHref, workflowEvidenceHref } from "../../lib/workflowEvidenceLink";

function row(position: number, fields: object, thread = "ember", run = "r1") {
  return {
    position,
    visibility: "local",
    sourceItemId: String(position),
    sourceThreadId: thread,
    item: { runId: run, ...fields },
  } as OrchestrationV2ProjectedTurnItem;
}
const reply = row(5, { type: "assistant_message" });
const command = row(2, { type: "command_execution", input: "test", output: "original failure" });
const match = row(3, {
  type: "file_search",
  results: [{ fileName: "outbound/invoice.csv", line: 47, preview: "Surcharge,42" }],
});
describe("reply evidence", () => {
  it("resolves only preceding work by its source thread and run", () => {
    const history = [
      command,
      match,
      reply,
      row(1, { type: "file_search" }, "acme"),
      row(4, { type: "file_change" }, "ember", "r2"),
      row(6, { type: "command_execution" }),
    ];
    expect(evidenceForReply(history, reply)).toEqual([command, match]);
    expect(
      recordedFilePassage(history, reply, "/workspace/outbound/invoice.csv", 47, "/workspace")
        ?.text,
    ).toBe("Surcharge,42");
    expect(recordedFilePassage(history, reply, "inbound/invoice.csv", 47)).toBeNull();
    expect(recordedFilePassage(history, reply, "outbound/invoice.csv", 48)).toBeNull();
  });
  it("chooses the hunk containing the requested new line in that exact file", () => {
    const change = row(1, {
      type: "file_change",
      fileName: "outbound/invoice.csv",
      diffStr: "@@ -2 +2 @@\n-a\n+b\n@@ -46 +46,2 @@\n unchanged\n+Surcharge,42",
    });
    expect(recordedFilePassage([change, reply], reply, "outbound/invoice.csv", 47)?.text).toBe(
      "@@ -46 +46,2 @@\n unchanged\n+Surcharge,42",
    );
    expect(recordedFilePassage([change, reply], reply, "outbound/invoice.csv", 48)).toBeNull();
  });
  it("preserves the run, exact step and environment for shareable native links", () => {
    const params = { environmentId: "env", runId: "run/184", step: "test/ship & setup" };
    expect(
      readWorkflowEvidenceHref(
        workflowEvidenceHref(params.environmentId, params.runId, params.step),
      ),
    ).toEqual(params);
    expect(readWorkflowEvidenceHref("t3code://workflows/env/run")).toMatchObject({
      environmentId: "env",
      runId: "run",
    });
    expect(readWorkflowEvidenceHref("https://unrelated.tld/workflows/env/run")).toBeNull();
    expect(readWorkflowEvidenceHref("t3code://workflows/env/run/steps/%")).toBeNull();
  });
});
