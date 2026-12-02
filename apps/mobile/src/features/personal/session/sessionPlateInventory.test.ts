import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { sessionPlateInventory } from "./sessionPlateInventory";

const state = vi.hoisted(async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const host = "desk";
  const older = { id: "old", title: "Old", archivedAt: null, settledOverride: "settled" };
  const archived = { id: "closed", title: "Closed", archivedAt: "yesterday" };
  const snapshot = {
    threads: [{ ...older, title: "Current", settledOverride: null }],
    archivedThreads: [],
    olderSettled: { counts: [{ count: 1 }] },
    snapshotSequence: 12,
  };
  return {
    host,
    older,
    archived,
    shell: Atom.make(snapshot),
    status: Atom.make({ status: "live", generation: 1, removedAt: new Map<string, number>() }),
    connected: Atom.make([host]),
    archive: Atom.make(AsyncResult.success({ threads: [archived], snapshotSequence: 10 })),
    downloaded: Atom.make(
      AsyncResult.success({ archivedThreads: [archived], snapshotSequence: 5 }),
    ),
    full: Atom.make(
      AsyncResult.success({
        threads: [older, { ...older, id: "older-only" }],
        snapshotSequence: 9,
      }),
    ),
  };
});
vi.mock("../../../connection/runtime", async () => ({
  connectionAtomRuntime: { atom: () => awaited.full },
}));
vi.mock("../../../state/session", () => ({ environmentSession: {} }));
vi.mock("../../../state/client-cache-state", () => ({
  offlineThreadIndexAtom: () => awaited.downloaded,
}));
vi.mock("../../../state/presentation", async () => ({
  connectedEnvironmentIdsAtom: (await state).connected,
}));
vi.mock("../../../state/orchestration", () => ({
  orchestrationEnvironment: { archivedShellSnapshot: () => awaited.archive },
}));
vi.mock("../../../state/shell", () => ({
  environmentShell: { stateValueAtom: () => awaited.status },
}));
vi.mock("../../../state/threads", () => ({
  threadEnvironment: { snapshotAtom: () => awaited.shell },
}));
const awaited = await state;

it("uses the current shell over older reads and honors removals after disconnect", () => {
  const registry = AtomRegistry.make();
  const atom = sessionPlateInventory(EnvironmentId.make(awaited.host));
  const release = registry.mount(atom);
  try {
    const live = registry.get(atom);
    expect(live.complete).toBe(true);
    expect(live.lanes.map((lane) => lane.title)).toEqual(["Current", "Old", "Closed"]);
    registry.set(awaited.status, {
      status: "cached",
      generation: 1,
      removedAt: new Map([[ThreadId.make("closed"), 11]]),
    });
    expect(registry.get(atom)).toMatchObject({
      complete: false,
      live: false,
      lanes: [{ title: "Current" }],
    });
  } finally {
    release();
    registry.dispose();
  }
});
