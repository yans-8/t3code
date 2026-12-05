import { scopeThreadRef } from "../environment/index.ts";
import {
  type EnvironmentId,
  type OrchestrationV2ProjectedTurnItem,
  SESSION_COORDINATOR_TAG,
  sessionThreadTag,
  type ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  closedLaneUndo,
  freshAtlasSessionPlatePublished,
  freshAtlasSessionPrompt,
  freshAtlasSessionReadiness,
  freshAtlasSessionRunSettled,
  hasEmailFence,
  hasMarkdownTable,
  isPageMounted,
  laneSlotCount,
  lanesThatLeft,
  listSessionCoordinators,
  listSessionLaneThreads,
  pageIndexFromScroll,
  pickLaneArtifact,
  pinnedCardSummary,
  pullCommits,
  resolvePagerIndex,
  splitEmailFences,
  splitLanes,
  visibleLaneCount,
  windowLastExchange,
} from "./sessionMode.ts";

const ENV = "env-a" as EnvironmentId;
const coordinator = scopeThreadRef(ENV, "coord" as ThreadId);
const tag = sessionThreadTag("coord");

function thread(
  id: string,
  overrides: Partial<{
    environmentId: EnvironmentId;
    createdAt: string;
    archivedAt: string | null;
    deletedAt: string | null;
    settledOverride: "settled" | "active" | null;
    tags: ReadonlyArray<string>;
  }> = {},
) {
  return {
    environmentId: overrides.environmentId ?? ENV,
    id: id as ThreadId,
    createdAt: overrides.createdAt ?? "2026-11-28T12:00:00.000Z",
    archivedAt: overrides.archivedAt ?? null,
    deletedAt: overrides.deletedAt ?? null,
    settledOverride: overrides.settledOverride ?? null,
    source: { tags: overrides.tags ?? [tag] },
  };
}

describe("listSessionLaneThreads", () => {
  it("lists the session's open lanes oldest first", () => {
    const lanes = listSessionLaneThreads(
      [
        thread("late", { createdAt: "2026-11-28T12:05:00.000Z" }),
        thread("early", { createdAt: "2026-11-28T12:01:00.000Z" }),
        thread("b-tie", { createdAt: "2026-11-28T12:03:00.000Z" }),
        thread("a-tie", { createdAt: "2026-11-28T12:03:00.000Z" }),
        thread("settled", { settledOverride: "settled" }),
        thread("active", { settledOverride: "active", createdAt: "2026-11-28T12:06:00.000Z" }),
        thread("archived", { archivedAt: "2026-11-28T12:07:00.000Z" }),
        thread("deleted", { deletedAt: "2026-11-28T12:07:00.000Z" }),
        thread("untagged", { tags: [] }),
        thread("other-session", { tags: [sessionThreadTag("other")] }),
        thread("other-env", { environmentId: "env-b" as EnvironmentId }),
        thread("coord"),
      ],
      coordinator,
    );
    expect(lanes.map((lane) => lane.id)).toEqual(["early", "a-tie", "b-tie", "late", "active"]);
  });
});

describe("visibleLaneCount", () => {
  it("fits lanes of the minimum width, one to three", () => {
    expect(visibleLaneCount(null)).toBe(3);
    expect(visibleLaneCount(200)).toBe(1);
    expect(visibleLaneCount(700)).toBe(2);
    expect(visibleLaneCount(5000)).toBe(3);
  });

  it("fits at most two narrower lanes on an iPad", () => {
    expect(visibleLaneCount(null, "tablet")).toBe(2);
    expect(visibleLaneCount(200, "tablet")).toBe(1);
    // An 820pt iPad in portrait, less the 300pt plate column: one lane; landscape fits two.
    expect(visibleLaneCount(520, "tablet")).toBe(1);
    expect(visibleLaneCount(880, "tablet")).toBe(2);
    expect(visibleLaneCount(5000, "tablet")).toBe(2);
  });
});

describe("laneSlotCount", () => {
  it("gives the tab strip room only when lanes overflow", () => {
    expect(laneSlotCount(2, 700, "desktop")).toBe(2);
    expect(laneSlotCount(3, 1020, "desktop")).toBe(3);
    expect(laneSlotCount(4, 1020, "desktop")).toBe(2);
    expect(laneSlotCount(4, null, "desktop")).toBe(3);
  });

  it("fits two iPad lanes in landscape and one in portrait", () => {
    expect(laneSlotCount(2, 836, "tablet")).toBe(2);
    expect(laneSlotCount(5, 836, "tablet")).toBe(2);
    expect(laneSlotCount(5, 476, "tablet")).toBe(1);
  });
});

describe("phone pager", () => {
  it("follows its lane as others open and close", () => {
    expect(resolvePagerIndex(["a", "b", "c"], { key: "b", index: 1 })).toBe(1);
    expect(resolvePagerIndex(["b", "c"], { key: "b", index: 1 })).toBe(0);
    expect(resolvePagerIndex(["a", "b", "c", "d"], { key: "b", index: 1 })).toBe(1);
  });

  it("moves to the neighbor when its lane closes", () => {
    expect(resolvePagerIndex(["a", "c"], { key: "b", index: 1 })).toBe(1);
    expect(resolvePagerIndex(["a", "b"], { key: "c", index: 2 })).toBe(1);
    expect(resolvePagerIndex([], { key: "a", index: 0 })).toBe(0);
    expect(resolvePagerIndex(["a", "b"], { key: null, index: 0 })).toBe(0);
  });

  it("reads the page from the scroll offset, either direction", () => {
    expect(pageIndexFromScroll(0, 390, 3)).toBe(0);
    expect(pageIndexFromScroll(400, 390, 3)).toBe(1);
    expect(pageIndexFromScroll(-780, 390, 3)).toBe(2);
    expect(pageIndexFromScroll(5000, 390, 3)).toBe(2);
    expect(pageIndexFromScroll(100, 0, 3)).toBe(0);
  });

  it("renders the shown lane and its neighbors", () => {
    expect([0, 1, 2, 3].map((index) => isPageMounted(index, 1))).toEqual([true, true, true, false]);
  });

  it("commits a pull past the threshold in its direction only", () => {
    expect(pullCommits(60, "down")).toBe(true);
    expect(pullCommits(20, "down")).toBe(false);
    expect(pullCommits(-60, "down")).toBe(false);
    expect(pullCommits(-60, "up")).toBe(true);
  });
});

describe("pinnedCardSummary", () => {
  it("uses the email's subject when the caller found one", () => {
    expect(pinnedCardSummary("```email\nTo: a@b.c\n```", "  Re: Mailers ")).toBe("Re: Mailers");
    expect(pinnedCardSummary("Intro line\n\n```email\n{}\n```", "")).toBe("Intro line");
  });

  it("falls back to the first line of prose without markdown", () => {
    expect(pinnedCardSummary("## **Acme** · mailers\n\nMore", null)).toBe("Acme · mailers");
    expect(pinnedCardSummary("\n- `Nudge` Tatiana", null)).toBe("Nudge Tatiana");
    expect(pinnedCardSummary("| # | Item |\n| --- | --- |\n| 1 | Acme |", null)).toBe("# · Item");
    expect(pinnedCardSummary("```json\n{}\n```", null)).toBeNull();
  });
});

describe("splitLanes", () => {
  const lanes = ["a", "b", "c", "d", "e"].map((key) => ({ key }));
  const keys = (list: ReadonlyArray<{ key: string }>) => list.map((lane) => lane.key);

  it("shows the first lanes and keeps the rest waiting", () => {
    const split = splitLanes(lanes, 3, null);
    expect(keys(split.visible)).toEqual(["a", "b", "c"]);
    expect(keys(split.waiting)).toEqual(["d", "e"]);
  });

  it("swaps a promoted tab into the last visible slot", () => {
    const split = splitLanes(lanes, 3, "e");
    expect(keys(split.visible)).toEqual(["a", "b", "e"]);
    expect(keys(split.waiting)).toEqual(["c", "d"]);
  });

  it("ignores a promoted lane that is visible or gone", () => {
    expect(keys(splitLanes(lanes, 3, "b").visible)).toEqual(["a", "b", "c"]);
    expect(keys(splitLanes(lanes, 3, "gone").visible)).toEqual(["a", "b", "c"]);
    expect(keys(splitLanes(lanes.slice(0, 2), 3, null).waiting)).toEqual([]);
  });
});

describe("lanesThatLeft", () => {
  it("returns the lanes the next list dropped", () => {
    expect(
      lanesThatLeft([{ key: "a" }, { key: "b" }, { key: "c" }], [{ key: "c" }, { key: "d" }]),
    ).toEqual([{ key: "a" }, { key: "b" }]);
  });
});

describe("closedLaneUndo", () => {
  it("wakes a settled lane and restores an archived or unloaded one", () => {
    const open = { archivedAt: null, deletedAt: null, settledOverride: null };
    expect(closedLaneUndo({ ...open, settledOverride: "settled" })).toBe("unsettle");
    expect(closedLaneUndo({ ...open, archivedAt: "2026-11-28T12:00:00.000Z" })).toBe("unarchive");
    expect(closedLaneUndo(null)).toBe("unarchive");
    expect(closedLaneUndo({ ...open, deletedAt: "2026-11-28T12:00:00.000Z" })).toBeNull();
    expect(closedLaneUndo(open)).toBeNull();
  });
});

describe("markdown detection", () => {
  it("finds a GFM table outside code fences", () => {
    expect(hasMarkdownTable("Plate:\n\n| # | Item |\n| --- | :---: |\n| 1 | Acme |")).toBe(true);
    expect(hasMarkdownTable("a | b\n--- | ---\n1 | 2")).toBe(true);
    expect(hasMarkdownTable("Title | here\n---")).toBe(false);
    expect(hasMarkdownTable("```md\n| a | b |\n| - | - |\n```")).toBe(false);
    expect(hasMarkdownTable("No table, just a | pipe.")).toBe(false);
  });

  it("finds an email fence", () => {
    expect(hasEmailFence('Draft:\n\n```email\n{"to": "a@b.c"}\n```')).toBe(true);
    expect(hasEmailFence("~~~ Email\nTo: a@b.c\n~~~")).toBe(true);
    expect(hasEmailFence("```json\n{}\n```\n> quoted email")).toBe(false);
    expect(hasEmailFence("````md\n```email\n```\n````")).toBe(false);
  });
});

describe("pickLaneArtifact", () => {
  let next = 0;
  const reply = (text: string, extra: Record<string, unknown> = {}) =>
    ({
      item: { type: "assistant_message", id: `item-${next++}`, text, ...extra },
    }) as unknown as OrchestrationV2ProjectedTurnItem;
  const user = (text: string) =>
    ({
      item: { type: "user_message", id: `item-${next++}`, text },
    }) as unknown as OrchestrationV2ProjectedTurnItem;
  const table = "| # | Item |\n| --- | --- |\n| 1 | Acme |";
  const card = '```email\n{"to": "a@b.c", "subject": "Hi"}\n```';

  it("keeps the published plate when a newer reply includes a generic comparison table", () => {
    const published = reply(table);
    const comparison = reply("| Option | Cost |\n| --- | --- |\n| B | 20 |");
    expect(pickLaneArtifact([published, comparison], "plate")).toBe(published.item);
    expect(pickLaneArtifact([comparison], "plate")).toBeNull();
  });

  it("pins the newest plate table, not a newer reply without one", () => {
    const old = reply(table);
    const refreshed = reply(`Updated\n\n${table}`);
    expect(pickLaneArtifact([old, user("refresh"), refreshed], "plate")).toBe(refreshed.item);
    expect(pickLaneArtifact([old, user("drop 4"), reply("Dropped.")], "plate")).toBe(old.item);
    expect(pickLaneArtifact([user("hi"), reply("No table yet.")], "plate")).toBeNull();
  });

  it("pins the newest email card, else the newest reply", () => {
    const first = reply(card);
    const revised = reply(`Revised\n\n${card}`);
    const context = reply("Here is the email you're replying to:\n\n> Hi Yan");
    expect(pickLaneArtifact([first, revised, context], "item")).toBe(revised.item);
    const plain = reply("Situation and plan.");
    expect(pickLaneArtifact([user("go"), plain], "item")).toBe(plain.item);
    expect(pickLaneArtifact([user("go")], "item")).toBeNull();
  });

  it("skips commentary and delivered notes", () => {
    const answer = reply("The answer.");
    expect(
      pickLaneArtifact(
        [answer, reply(card, { phase: "commentary" }), reply("note", { delivery: "async" })],
        "item",
      ),
    ).toBe(answer.item);
  });
});

describe("listSessionCoordinators", () => {
  const shell = (
    id: string,
    overrides: Partial<{
      environmentId: EnvironmentId;
      updatedAt: string;
      archivedAt: string | null;
      deletedAt: string | null;
      settledOverride: "settled" | "active" | null;
      tags: ReadonlyArray<string>;
    }> = {},
  ) => ({
    ...thread(id, { ...overrides, tags: overrides.tags ?? [] }),
    updatedAt: overrides.updatedAt ?? "2026-11-28T12:00:00.000Z",
  });

  it("lists threads that lanes name as their session, newest activity first", () => {
    const summaries = listSessionCoordinators([
      shell("old-coord", { updatedAt: "2026-11-20T09:00:00.000Z" }),
      shell("old-lane", {
        tags: [sessionThreadTag("old-coord")],
        settledOverride: "settled",
        updatedAt: "2026-11-21T09:00:00.000Z",
      }),
      shell("new-coord", { updatedAt: "2026-11-27T09:00:00.000Z" }),
      shell("new-lane", {
        tags: ["atlas:1", sessionThreadTag("new-coord")],
        updatedAt: "2026-11-28T09:00:00.000Z",
      }),
      shell("plain"),
      shell("archived-coord", { archivedAt: "2026-11-28T10:00:00.000Z" }),
      shell("archived-lane", { tags: [sessionThreadTag("archived-coord")] }),
      shell("other-env-lane", {
        environmentId: "env-b" as EnvironmentId,
        tags: [sessionThreadTag("plain")],
      }),
    ]);
    expect(
      summaries.map((summary) => [
        summary.thread.id,
        summary.openLaneCount,
        summary.lastActivityAt,
      ]),
    ).toEqual([
      ["new-coord", 1, "2026-11-28T09:00:00.000Z"],
      ["old-coord", 0, "2026-11-21T09:00:00.000Z"],
    ]);
  });
});

describe("splitEmailFences", () => {
  it("cuts prose from email fences and keeps other fences in the prose", () => {
    expect(
      splitEmailFences('Draft:\n```email\n{"to": "x"}\n```\n```json\n{}\n```\n~~~email\nTo: y'),
    ).toEqual([
      { kind: "markdown", text: "Draft:", line: 0 },
      { kind: "email", body: '{"to": "x"}', line: 1 },
      { kind: "markdown", text: "```json\n{}\n```", line: 4 },
      { kind: "email", body: "To: y", line: 7 },
    ]);
    expect(splitEmailFences("Only prose")).toEqual([
      { kind: "markdown", text: "Only prose", line: 0 },
    ]);
  });
});

describe("windowLastExchange", () => {
  type Entry = { readonly id: string; readonly role: "user" | "assistant" | "work" };
  const entries: Entry[] = [
    { id: "u1", role: "user" },
    { id: "a1", role: "assistant" },
    { id: "w1", role: "work" },
    { id: "u2", role: "user" },
    { id: "a2", role: "assistant" },
    { id: "pin", role: "assistant" },
  ];
  const window = (expanded: boolean, list: ReadonlyArray<Entry> = entries) =>
    windowLastExchange(list, {
      id: (entry) => entry.id,
      isMessage: (entry) => entry.role !== "work",
      isUserMessage: (entry) => entry.role === "user",
      hiddenIds: new Set(["pin"]),
      expanded,
    });

  it("keeps the last exchange and counts the earlier messages", () => {
    const cut = window(false);
    expect(cut.entries.map((entry) => entry.id)).toEqual(["u2", "a2"]);
    expect(cut.earlierCount).toBe(2);
  });

  it("keeps everything but the hidden entries when expanded or with nothing earlier", () => {
    expect(window(true).entries.map((entry) => entry.id)).toEqual(["u1", "a1", "w1", "u2", "a2"]);
    expect(window(false, entries.slice(0, 3)).earlierCount).toBe(0);
  });
});

describe("fresh Atlas session", () => {
  const reply = (text: string, extra: Record<string, unknown> = {}) =>
    ({
      item: { type: "assistant_message", id: text, text, ...extra },
    }) as unknown as OrchestrationV2ProjectedTurnItem;

  it("asks for the current Plate only, naming the lanes it will inherit", () => {
    const prompt = freshAtlasSessionPrompt("  start atlas in session mode  ", "coord");
    expect(prompt.startsWith("start atlas in session mode\n\nLoad the current Atlas Plate.")).toBe(
      true,
    );
    expect(prompt).toContain("open lanes tagged session:coord ");
    expect(prompt).toContain("start your reply with <!-- t3:plate-empty -->");
    expect(freshAtlasSessionPrompt("   ", "coord").startsWith("Start Atlas in Session mode.")).toBe(
      true,
    );
  });

  it("needs a live, tagged coordinator that is not working", () => {
    const coordinator = (overrides: Record<string, unknown> = {}) => ({
      archivedAt: null,
      deletedAt: null,
      runtime: null,
      source: { tags: [SESSION_COORDINATOR_TAG] },
      ...overrides,
    });
    expect(freshAtlasSessionReadiness(coordinator())).toBe("ready");
    expect(
      freshAtlasSessionReadiness(coordinator({ runtime: { status: "running" } } as never)),
    ).toBe("busy");
    expect(freshAtlasSessionReadiness(coordinator({ source: { tags: [] } }))).toBe("unavailable");
    expect(
      freshAtlasSessionReadiness(coordinator({ archivedAt: "2026-12-01T00:00:00.000Z" })),
    ).toBe("unavailable");
    expect(freshAtlasSessionReadiness(null)).toBe("unavailable");
  });

  it("waits until the opening run stops", () => {
    expect(freshAtlasSessionRunSettled(undefined)).toBe(false);
    expect(freshAtlasSessionRunSettled("starting")).toBe(false);
    expect(freshAtlasSessionRunSettled("running")).toBe(false);
    expect(freshAtlasSessionRunSettled("completed")).toBe(true);
    expect(freshAtlasSessionRunSettled("failed")).toBe(true);
  });

  it("accepts a Plate table or an empty-Plate reply, not commentary", () => {
    expect(
      freshAtlasSessionPlatePublished([reply("| # | Item |\n| --- | --- |\n| 1 | Acme |")]),
    ).toBe(true);
    expect(freshAtlasSessionPlatePublished([reply("<!-- t3:plate-empty -->\nNothing open.")])).toBe(
      true,
    );
    expect(
      freshAtlasSessionPlatePublished([
        reply("<!-- t3:plate-empty -->", { phase: "commentary" }),
        reply("Loading the Plate."),
      ]),
    ).toBe(false);
  });
});
