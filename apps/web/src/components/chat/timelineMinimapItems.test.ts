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
      text: "Array[int](0) misses on a cold start.",
      start: 0,
      end: 37,
      prefix: "",
      suffix: "",
      comment: "why *twice*?",
    });
    const file = formatComposerContextReference({
      kind: "file",
      contextId: toComposerContextId("init"),
      label: "__init__.py",
    });
    const preview = resolveTimelineMinimapPreview({
      id: "turn-1",
      rowIndex: 0,
      userText: `${quote}\nWhere do ${file} and [math.ts](src/math.ts) cover this **now**?`,
      assistantText: null,
    });
    expect(preview?.userText).toBe(
      "Array[int](0) misses on a cold start. Comment: why *twice*? Where do __init__.py and math.ts cover this now?",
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
  it("leaves out a GitHub alert marker the message shows as the callout's label", () => {
    const preview = resolveTimelineMinimapPreview({
      id: "turn-1",
      rowIndex: 0,
      userText: "> [!NOTE]\n> Run the tests first.",
      assistantText: "Done.\n\n> [!warning]\n> The cache is cold.\n\n> [!TIP] Keep this.",
    });
    expect(preview?.userText).toBe("Run the tests first.");
    expect(preview?.assistantText).toBe("Done. The cache is cold. [!TIP] Keep this.");
  });
  it("runs the text inside inline HTML together, as the reply shows it", () => {
    const preview = resolveTimelineMinimapPreview({
      id: "turn-1",
      rowIndex: 0,
      userText: null,
      assistantText: "Press <kbd><kbd>Ctrl</kbd>+<kbd>C</kbd></kbd>, then <b>`vp test`.</b>",
    });
    expect(preview?.assistantText).toBe("Press Ctrl+C, then vp test.");
  });
  it("previews Codex citations, follow-ups and templates as the chip and label they show", () => {
    const preview = resolveTimelineMinimapPreview({
      id: "turn-1",
      rowIndex: 0,
      userText:
        'Is <div class="x"> in :codex-file-citation{path="/repo/src/app.ts" line_range_start="12"} or `:codex-file-citation{path="/a.ts"}`?',
      assistantText:
        'See :codex-file-citation{path="/repo/src/app.ts" line_range_start="12"} and :codex-followup[**run** `vp test`]{prompt="Run the tests"}.\n\n::artifact-template{skill_name="artifact-template-hello-world" skill_directory="/skills/hello" display_name="Hello World" artifact_kind="document"}',
    });
    expect(preview?.userText).toBe(
      'Is <div class="x"> in app.ts or :codex-file-citation{path="/a.ts"}?',
    );
    expect(preview?.assistantText).toBe(
      "See app.ts and run vp test. Hello World (Document template)",
    );
  });
});
