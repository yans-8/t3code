import type { LinkPreview } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  emailCardStatesKey,
  pinnedReplyKey,
  readDeviceMarkForTest as read,
  setPinnedReply,
  starredMessagesKey,
  toggleStarredMessage,
  updateEmailCardStates,
} from "./deviceMarks";
import { updateDraftLinkPreviews, withDraftLinkPreviews } from "./linkPreviewDrafts";
import { scrubberMessagesOf } from "./scrubberMessages";
import { readingKeyFor } from "./readingKey";

describe("device marks", () => {
  it("keeps stars, pins and answered email cards per thread on the device", () => {
    toggleStarredMessage("env", "thread", "m1");
    toggleStarredMessage("env", "thread", "m2");
    toggleStarredMessage("env", "thread", "m1");
    expect(read(starredMessagesKey("env", "thread"))).toEqual(["m2"]);
    toggleStarredMessage("env", "thread", "m2");
    expect(read(starredMessagesKey("env", "thread"))).toBeNull();

    setPinnedReply("env:thread", "item-1");
    expect(read(pinnedReplyKey("env:thread"))).toBe("item-1");
    setPinnedReply("env:thread", null);
    expect(read(pinnedReplyKey("env:thread"))).toBeNull();

    updateEmailCardStates("env:thread", (states) => ({ ...states, "task:a:1": "approved" }));
    expect(read(emailCardStatesKey("env:thread"))).toEqual({
      "task:a:1": "approved",
    });
  });
});

describe("scrubberMessagesOf", () => {
  it("ticks the user's messages at their list rows and marks starred ones", () => {
    const rows = [
      { type: "message", id: "r0", message: { id: "u1", role: "user", text: "First\n ask" } },
      { type: "message", id: "r1", message: { id: "a1", role: "assistant", text: "Reply" } },
      { type: "activity-group", id: "r2" },
      { type: "message", id: "r3", message: { id: "u2", role: "user", text: "Second" } },
    ];
    expect(scrubberMessagesOf(rows, new Set(["u2"]))).toEqual([
      { id: "r0", rowIndex: 0, text: "First ask", starred: false },
      { id: "r3", rowIndex: 3, text: "Second", starred: true },
    ]);
  });
});

describe("withDraftLinkPreviews", () => {
  it("adds a ready preview whose link is still in the message", () => {
    const preview: LinkPreview = {
      url: "https://acme.slack.com/archives/C1/p1",
      source: "slack",
      title: "#ops",
      people: [],
      when: null,
      messages: [],
      summary: null,
    };
    updateDraftLinkPreviews("draft", () => [
      { url: preview.url, dismissed: false, token: {}, status: "ready", preview },
      { url: "https://www.linkedin.com/in/x", dismissed: false, token: {}, status: "loading" },
    ]);
    const sent = withDraftLinkPreviews("draft", `See ${preview.url}`);
    expect(sent.startsWith(`See ${preview.url}\n\n<link-preview url="${preview.url}"`)).toBe(true);
    expect(sent).not.toContain("linkedin");
    expect(withDraftLinkPreviews("draft", "No link here")).toBe("No link here");
  });
});

it("keys a reading by its thread so the thread's Stop finds it", () => {
  expect(readingKeyFor("env:thread", "m1").startsWith("env:thread:")).toBe(true);
});
