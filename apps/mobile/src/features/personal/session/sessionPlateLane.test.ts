import * as NodeCrypto from "node:crypto";
import { expect, it } from "vite-plus/test";
import { ThreadId, sessionThreadTag } from "@t3tools/contracts";
import { plateThreadId, resolvePlateLane } from "./sessionPlateLane";

const coordinator = ThreadId.make("coordinator");
const title = "Review quote";
const stable = plateThreadId(coordinator, "Task-123");
const titleId = plateThreadId(coordinator, title);
const legacy = {
  id: ThreadId.make("old"),
  title,
  tags: [sessionThreadTag(coordinator)],
  deletedAt: null,
  archivedAt: null,
  settledOverride: null,
};
const resolve = (lanes: Parameters<typeof resolvePlateLane>[0], unique = true) =>
  resolvePlateLane(lanes, coordinator, stable, title, unique, titleId);

it("retains the original stable IDs across case and Unicode normalization", () => {
  const digest = NodeCrypto.createHash("sha256")
    .update(JSON.stringify(["coordinator", "task-123"]))
    .digest("hex")
    .slice(0, 32);
  expect(plateThreadId(coordinator, " ＴＡＳＫ-123 ")).toBe("plate-" + digest);
});
it("matches the original title-derived ID after the plate adds a task ID", () => {
  expect(resolve([{ ...legacy, id: titleId, title: "Renamed", tags: [] }]).threadId).toBe(titleId);
});
it("requires a unique legacy title on both the plate and the lane list", () => {
  expect(resolve([legacy])).toMatchObject({ action: "open", threadId: legacy.id });
  expect(resolve([legacy], false).action).toBe("unavailable");
  expect(resolve([legacy, { ...legacy, id: ThreadId.make("other") }]).action).toBe("unavailable");
});
it("ignores a title belonging to another row or session", () => {
  expect(
    resolve([
      { ...legacy, tags: [sessionThreadTag(coordinator), "task:plate-different"] },
      { ...legacy, id: ThreadId.make("other"), tags: [sessionThreadTag("other session")] },
    ]).action,
  ).toBe("start");
});
it("prefers an exact tag over a similar legacy title", () => {
  const tagged = {
    ...legacy,
    id: ThreadId.make("tagged"),
    title: "Renamed",
    tags: [...legacy.tags, "task:" + stable],
  };
  expect(resolve([legacy, tagged]).threadId).toBe(tagged.id);
});
