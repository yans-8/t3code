import { describe, expect, it } from "vite-plus/test";

import { hasActiveTextSelection, resolveMessageActions } from "./messageActionSheet.logic";

const assistant = {
  role: "assistant" as const,
  streaming: false,
  hasText: true,
  canReplyToResponse: true,
  assistantMessageItem: true,
  canSpeak: true,
  canStar: true,
  onTableRow: false,
};

describe("resolveMessageActions", () => {
  it("offers a settled reply everything its hover row has", () => {
    expect(resolveMessageActions(assistant)).toEqual([
      "copy",
      "reply",
      "pin",
      "read-aloud",
      "star",
      "select",
    ]);
  });

  it("quotes the pressed table row on its own", () => {
    expect(resolveMessageActions({ ...assistant, onTableRow: true }).slice(0, 3)).toEqual([
      "copy",
      "reply",
      "reply-row",
    ]);
  });

  it("leaves pin and read-aloud to assistant replies", () => {
    expect(resolveMessageActions({ ...assistant, role: "user" })).toEqual([
      "copy",
      "reply",
      "star",
      "select",
    ]);
  });

  it("offers only selection while a reply streams", () => {
    expect(resolveMessageActions({ ...assistant, streaming: true })).toEqual(["select"]);
  });

  it("drops actions the thread cannot take", () => {
    expect(
      resolveMessageActions({
        ...assistant,
        canReplyToResponse: false,
        canSpeak: false,
        canStar: false,
      }),
    ).toEqual(["copy", "reply", "select"]);
  });

  it("has nothing to copy, quote or select on an empty message", () => {
    expect(resolveMessageActions({ ...assistant, hasText: false, canStar: false })).toEqual([]);
  });
});

describe("hasActiveTextSelection", () => {
  it("is true only for a non-empty selection", () => {
    expect(hasActiveTextSelection(null)).toBe(false);
    expect(hasActiveTextSelection({ isCollapsed: true })).toBe(false);
    expect(hasActiveTextSelection({ isCollapsed: false })).toBe(true);
  });
});
