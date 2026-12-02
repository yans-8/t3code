import { describe, expect, it, vi } from "vite-plus/test";

const disk = vi.hoisted(() => new Map<string, string>());
vi.mock("../../threads/personal/deviceMarks", () => ({
  readDeviceMark: (key: string) => JSON.parse(disk.get(key) ?? "null"),
  writeDeviceMark: (key: string, value: unknown) => disk.set(key, JSON.stringify(value)),
}));

describe("reopening a session after new events", () => {
  it("keeps the coordinator lane and the sentence offset as earlier rows grow", async () => {
    const first = await import("./sessionReadingPosition");
    const rows = new Map([
      ["message-a", { y: 0, height: 100 }],
      ["message-b", { y: 100, height: 400 }],
    ]);
    first.saveLanePosition("env:coordinator", "session", { key: "env:lane-b", index: 1 });
    first.saveSessionPassage("env:lane-b", {
      offset: 159,
      followingEnd: false,
      expanded: true,
      anchor: first.visibleSessionAnchor(rows, 159),
    });
    vi.resetModules();
    const fresh = await import("./sessionReadingPosition");
    expect(fresh.lanePosition("env:coordinator", "session").key).toBe("env:lane-b");
    expect(fresh.lanePosition("other:coordinator", "session").key).toBeNull();
    expect(fresh.lanePosition("env:coordinator", "needs-you").key).toBeNull();
    const saved = fresh.readSessionPassage("env:lane-b")!;
    expect(saved).toMatchObject({
      followingEnd: false,
      expanded: true,
      anchor: { id: "message-b", inset: 59 },
    });
    rows.set("message-b", { y: 185, height: 400 });
    rows.set("new-message", { y: 585, height: 75 });
    expect(rows.get(saved.anchor!.id)!.y + saved.anchor!.inset).toBe(244);
  });
});

it("restores each lane's chosen view and keeps its pin passage separate from Conversation", async () => {
  const lane = "host:restored-lane";
  const other = "second-host:restored-lane";
  const first = await import("./sessionReadingPosition");
  expect(first.readSessionView(lane)).toBe("pinned");
  first.savePinnedOffset(lane, "card-v1", 187);
  first.saveSessionView(lane, "conversation");
  first.saveSessionPassage(lane, { offset: 93, followingEnd: false, expanded: false });
  vi.resetModules();
  const fresh = await import("./sessionReadingPosition");
  expect(fresh.readSessionView(lane)).toBe("conversation");
  expect(fresh.readSessionView(other)).toBe("pinned");
  fresh.saveSessionView(lane, "pinned");
  expect(fresh.readSessionView(lane)).toBe("pinned");
  expect(fresh.readPinnedOffset(lane, "card-v1")).toBe(187);
  expect(fresh.readSessionPassage(lane)?.offset).toBe(93);
  expect(fresh.readPinnedOffset(lane, "card-v2")).toBe(0);
  expect(fresh.readPinnedOffset(other, "card-v1")).toBe(0);
});
