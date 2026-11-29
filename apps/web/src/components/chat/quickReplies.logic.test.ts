import { MessageId, RunId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import type { TimelineEntry } from "../../session-logic";
import { lastAssistantMessageText } from "./quickReplies.logic";

describe("lastAssistantMessageText", () => {
  const message = (
    id: string,
    role: "user" | "assistant",
    runId: RunId | null,
    text: string,
  ): TimelineEntry => ({
    id,
    kind: "message",
    createdAt: "2026-11-28T00:00:00.000Z",
    message: {
      id: MessageId.make(id),
      role,
      text,
      runId,
      streaming: false,
      createdAt: "2026-11-28T00:00:00.000Z",
      updatedAt: "2026-11-28T00:00:00.000Z",
    },
  });
  const runA = RunId.make("run-a");
  const runB = RunId.make("run-b");

  it("reads the run's last assistant message", () => {
    const entries = [
      message("1", "assistant", runA, "first"),
      message("2", "assistant", runA, "last"),
      message("3", "user", runB, "next"),
    ];
    expect(lastAssistantMessageText(entries, runA)).toBe("last");
  });

  it("returns null when the run has no assistant message", () => {
    expect(lastAssistantMessageText([message("1", "assistant", runA, "a")], runB)).toBeNull();
  });
});
