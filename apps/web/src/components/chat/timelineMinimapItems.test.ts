import { describe, expect, it } from "vite-plus/test";
import { EnvironmentId, MessageId, ThreadId } from "@t3tools/contracts";
import { serializeAssistantCitation } from "@t3tools/shared/assistantCitations";
import {
  formatComposerContextReference,
  toComposerContextId,
} from "@t3tools/shared/composerContextReferences";

import type { MessagesTimelineRow } from "./MessagesTimeline.logic";
import {
  deriveFavoriteRowIndices,
  deriveTimelineMinimapItems,
  resolveTimelineMinimapPreview,
} from "./timelineMinimapItems";

function messageRow(id: string, role: "user" | "assistant", text = id): MessagesTimelineRow {
  const at = "2026-10-01T00:00:00Z";
  return {
    kind: "message",
    id,
    createdAt: at,
    showAssistantMeta: false,
    showAssistantCopyButton: false,
    assistantCopyStreaming: false,
    message: {
      id: MessageId.make(id),
      role,
      text,
      runId: null,
      streaming: false,
      createdAt: at,
      updatedAt: at,
    },
  };
}

describe("message favorites on the minimap", () => {
  const rows = [
    messageRow("u1", "user"),
    messageRow("a1", "assistant"),
    messageRow("u2", "user"),
    messageRow("a2", "assistant"),
    messageRow("a3", "assistant"),
  ];

  it("leaves items unmarked without favorites", () => {
    expect(deriveTimelineMinimapItems(rows).map((item) => item.favoriteRowIndex)).toEqual([
      undefined,
      undefined,
    ]);
  });

  it("points a turn's strip at its first starred message, user or assistant", () => {
    const items = deriveTimelineMinimapItems(rows, new Set(["a3", "a2", "u1"]));
    expect(items.map((item) => [item.id, item.favoriteRowIndex])).toEqual([
      ["u1", 0],
      ["u2", 3],
    ]);
  });

  it("keeps a starred reply within its own turn", () => {
    const items = deriveTimelineMinimapItems(rows, new Set(["a1"]));
    expect(items.map((item) => item.favoriteRowIndex)).toEqual([1, undefined]);
  });

  it("lists every starred row in order for jumping", () => {
    expect(deriveFavoriteRowIndices(rows, new Set(["a3", "u1", "missing"]))).toEqual([0, 4]);
    expect(deriveFavoriteRowIndices(rows, new Set())).toEqual([]);
  });
});

describe("resolveTimelineMinimapPreview", () => {
  it("previews a quote, a context chip and a file link in the user's message as their text", () => {
    const quote = serializeAssistantCitation({
      version: 1,
      environmentId: EnvironmentId.make("env-1"),
      threadId: ThreadId.make("thread-1"),
      messageId: MessageId.make("assistant-1"),
      text: "The cache misses on a cold start.",
      start: 0,
      end: 33,
      prefix: "",
      suffix: "",
    });
    const file = formatComposerContextReference({
      kind: "file",
      contextId: toComposerContextId("readme"),
      label: "README.md",
    });
    const preview = resolveTimelineMinimapPreview({
      id: "turn-1",
      rowIndex: 0,
      userText: `${quote}\nWhere do ${file} and [math.ts](src/math.ts) cover this?`,
      assistantText: null,
    });
    expect(preview?.userText).toBe(
      "The cache misses on a cold start. Where do README.md and math.ts cover this?",
    );
  });
  it("keeps single tildes as the user message bubble shows them", () => {
    const preview = resolveTimelineMinimapPreview({
      id: "turn-1",
      rowIndex: 0,
      userText: "Deploy takes 2~3 days, review 4~5 days",
      assistantText: null,
    });
    expect(preview?.userText).toBe("Deploy takes 2~3 days, review 4~5 days");
  });
});
