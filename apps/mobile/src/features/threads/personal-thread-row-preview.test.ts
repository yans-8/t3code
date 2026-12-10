import { describe, expect, it } from "vite-plus/test";

import {
  resolveThreadRowPreview,
  resolveThreadTileState,
  type ThreadRowPreviewInput,
} from "./personal-thread-row-preview";

const base: ThreadRowPreviewInput = {
  status: "ready",
  needsYouReason: null,
  unread: false,
  goalActive: false,
  lastError: null,
  subagents: 0,
};

describe("resolveThreadTileState", () => {
  it("marks a waiting request as needs you, even while the run is active", () => {
    expect(resolveThreadTileState({ status: "working", needsYouReason: "Approve a command" })).toBe(
      "needsYou",
    );
    expect(resolveThreadTileState({ status: "input", needsYouReason: null })).toBe("needsYou");
  });

  it("rings a running or preparing thread and leaves a resting one plain", () => {
    expect(resolveThreadTileState({ status: "working", needsYouReason: null })).toBe("running");
    expect(resolveThreadTileState({ status: "preparing", needsYouReason: null })).toBe("running");
    expect(resolveThreadTileState({ status: "ready", needsYouReason: null })).toBeNull();
    expect(resolveThreadTileState({ status: "failed", needsYouReason: null })).toBeNull();
  });
});

describe("resolveThreadRowPreview", () => {
  it("leads with what the thread needs from you", () => {
    expect(
      resolveThreadRowPreview({ ...base, status: "approval", needsYouReason: "Approve a command" }),
    ).toEqual({ tone: "needsYou", label: "Approve a command", detail: null });
  });

  it("says a running thread is running and counts its subagents", () => {
    expect(resolveThreadRowPreview({ ...base, status: "working" })).toEqual({
      tone: "running",
      label: "Running",
      detail: null,
    });
    expect(resolveThreadRowPreview({ ...base, status: "working", subagents: 2 })).toMatchObject({
      detail: "2 subagents",
    });
  });

  it("shows a failure's error", () => {
    expect(
      resolveThreadRowPreview({ ...base, status: "failed", lastError: "Provider crashed" }),
    ).toEqual({ tone: "danger", label: "Failed", detail: "Provider crashed" });
  });

  it("leaves a read thread at rest without a second line", () => {
    expect(resolveThreadRowPreview(base)).toEqual({ tone: null, label: null, detail: null });
    expect(resolveThreadRowPreview({ ...base, unread: true })).toMatchObject({
      tone: "done",
      label: "Done",
    });
  });
});
