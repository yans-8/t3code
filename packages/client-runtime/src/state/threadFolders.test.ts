import { ServerSettings, threadFolderTag } from "@t3tools/contracts";
import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import { splitSharedServerPatch } from "./sharedSettings.ts";
import {
  groupThreadsByFolder,
  MOVE_TO_NEW_FOLDER_ID,
  MOVE_TO_NO_FOLDER_ID,
  moveToFolderItemId,
  moveToFolderMenuState,
  normalizeThreadFolderName,
  parseMoveToFolderChoice,
  planThreadFolderDrop,
  planThreadFolderMove,
  tagsAfterThreadFolderMove,
  threadFolderIdOf,
} from "./threadFolders.ts";

const clients = { id: "f-clients", name: "Clients" };
const hiring = { id: "f-hiring", name: "Hiring" };
const thread = (id: string, tags?: string[]) => ({ id, source: tags ? { tags } : {} });

describe("threadFolderIdOf", () => {
  it("ignores tags of folders that no longer exist and tags that are not folders", () => {
    const ids = new Set([hiring.id]);
    expect(
      threadFolderIdOf(["private", threadFolderTag("gone"), threadFolderTag(hiring.id)], ids),
    ).toBe(hiring.id);
    expect(threadFolderIdOf(["private", threadFolderTag("gone")], ids)).toBeNull();
    expect(threadFolderIdOf(undefined, ids)).toBeNull();
  });
});

describe("planThreadFolderMove", () => {
  it("adds the target and drops every other folder tag, keeping other tags", () => {
    expect(
      planThreadFolderMove(
        ["private", threadFolderTag(clients.id), threadFolderTag("gone")],
        hiring.id,
      ),
    ).toEqual([
      { tag: threadFolderTag(hiring.id), tagged: true },
      { tag: threadFolderTag(clients.id), tagged: false },
      { tag: threadFolderTag("gone"), tagged: false },
    ]);
  });

  it("is empty when the thread is already only in the target", () => {
    expect(planThreadFolderMove(["private", threadFolderTag(hiring.id)], hiring.id)).toEqual([]);
  });

  it("removing from folders leaves non-folder tags alone", () => {
    expect(planThreadFolderMove(["private", threadFolderTag(hiring.id)], null)).toEqual([
      { tag: threadFolderTag(hiring.id), tagged: false },
    ]);
    expect(planThreadFolderMove(undefined, null)).toEqual([]);
  });
});

describe("planThreadFolderDrop", () => {
  const ids = new Set([clients.id, hiring.id]);
  const inClients = thread("a", [threadFolderTag(clients.id)]);
  const inHiring = thread("b", [threadFolderTag(hiring.id)]);
  const loose = thread("c");

  it("moves every dragged thread and remembers the folder it leaves", () => {
    expect(planThreadFolderDrop([inClients, inHiring, loose], ids, hiring.id)).toEqual([
      { thread: inClients, from: clients.id },
      { thread: loose, from: null },
    ]);
  });

  it("is empty when every thread is already in the target", () => {
    expect(planThreadFolderDrop([inHiring], ids, hiring.id)).toEqual([]);
    expect(planThreadFolderDrop([loose], ids, null)).toEqual([]);
  });

  it("takes threads out of their folder for no folder", () => {
    expect(planThreadFolderDrop([inClients, loose], ids, null)).toEqual([
      { thread: inClients, from: clients.id },
    ]);
  });

  it("treats a deleted folder's leftover tag as no folder", () => {
    expect(planThreadFolderDrop([thread("d", [threadFolderTag("gone")])], ids, null)).toEqual([]);
  });
});

describe("tagsAfterThreadFolderMove", () => {
  it("applies the plan, so a move can be undone from the result", () => {
    const moved = tagsAfterThreadFolderMove(["x", threadFolderTag(clients.id)], hiring.id);
    expect(moved).toEqual(["x", threadFolderTag(hiring.id)]);
    expect(tagsAfterThreadFolderMove(moved, clients.id)).toEqual([
      "x",
      threadFolderTag(clients.id),
    ]);
    expect(tagsAfterThreadFolderMove(moved, null)).toEqual(["x"]);
  });
});

describe("groupThreadsByFolder", () => {
  it("lists every folder in order, empty ones too, and keeps thread order", () => {
    const a = thread("a", [threadFolderTag(hiring.id)]);
    const b = thread("b");
    const c = thread("c", [threadFolderTag("gone")]);
    const d = thread("d", [threadFolderTag(hiring.id)]);
    const grouped = groupThreadsByFolder([clients, hiring], [a, b, c, d]);
    expect(grouped.folders.map((entry) => [entry.folder.id, entry.threads])).toEqual([
      [clients.id, []],
      [hiring.id, [a, d]],
    ]);
    expect(grouped.unfiled).toEqual([b, c]);
  });
});

describe("normalizeThreadFolderName", () => {
  it("trims, collapses whitespace and rejects blank names", () => {
    expect(normalizeThreadFolderName("  Client   work \n")).toBe("Client work");
    expect(normalizeThreadFolderName("   ")).toBeNull();
    expect(normalizeThreadFolderName("x".repeat(80))).toHaveLength(64);
  });
});

describe("threadFolders setting", () => {
  it("drops bad entries alone and defaults to none", () => {
    const decode = Schema.decodeUnknownSync(ServerSettings);
    expect(decode({}).threadFolders).toEqual([]);
    expect(
      decode({ threadFolders: [clients, { id: "", name: "x" }, 4, hiring] }).threadFolders,
    ).toEqual([clients, hiring]);
  });

  it("syncs to every linked environment", () => {
    expect(splitSharedServerPatch({ threadFolders: [clients] })).toEqual({
      sharedPatch: { threadFolders: [clients] },
      localPatch: {},
    });
  });
});

describe("moveToFolderMenuState and parseMoveToFolderChoice", () => {
  it("checks the folder every target shares and offers removal when any is filed", () => {
    const state = moveToFolderMenuState(
      [clients, hiring],
      [thread("a", [threadFolderTag(hiring.id)]), thread("b", [threadFolderTag(hiring.id)])],
    );
    expect(state).toMatchObject({ currentFolderId: hiring.id, anyInFolder: true });
    const mixed = moveToFolderMenuState(
      [clients, hiring],
      [thread("a"), thread("b", [threadFolderTag(clients.id)])],
    );
    expect(mixed).toMatchObject({ currentFolderId: null, anyInFolder: true });
    expect(moveToFolderMenuState([clients], [])).toBeNull();
  });

  it("round-trips menu ids", () => {
    expect(parseMoveToFolderChoice(moveToFolderItemId("f-1"))).toEqual({
      kind: "folder",
      folderId: "f-1",
    });
    expect(parseMoveToFolderChoice(MOVE_TO_NEW_FOLDER_ID)).toEqual({ kind: "new" });
    expect(parseMoveToFolderChoice(MOVE_TO_NO_FOLDER_ID)).toEqual({ kind: "none" });
    expect(parseMoveToFolderChoice("rename")).toBeNull();
  });
});
