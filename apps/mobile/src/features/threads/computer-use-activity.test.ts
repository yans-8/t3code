import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { environmentThreadShells } from "../../state/threads";
import { activeComputerUseThreadsAtom } from "./computer-use-activity";

vi.mock("../personal/personal-shell", () => ({ PERSONAL_SHELL: true }));
vi.mock("../../state/presentation", async () => ({
  connectedEnvironmentIdsAtom: (await import("effect/reactivity")).Atom.make([]),
}));
vi.mock("../../state/threads", async () => ({
  environmentThreadShells: {
    quietThreadShellsAtom: (await import("effect/reactivity")).Atom.make([]),
  },
}));

const firstHost = EnvironmentId.make("first");
const secondHost = EnvironmentId.make("second");
const id = ThreadId.make("activity");

it("offers each connected active host and removes a completed or disconnected target", () => {
  const connected = connectedEnvironmentIdsAtom as Atom.Writable<readonly EnvironmentId[]>;
  const shells = environmentThreadShells.quietThreadShellsAtom as unknown as Atom.Writable<
    ReadonlyArray<{
      environmentId: EnvironmentId;
      id: ThreadId;
      title: string;
      computerUseActive?: boolean;
    }>
  >;
  const registry = AtomRegistry.make();
  try {
    const active = { environmentId: firstHost, id, title: "First task", computerUseActive: true };
    const sameIdOnOtherHost = { ...active, environmentId: secondHost, title: "Second task" };
    registry.set(connected, [firstHost, secondHost]);
    registry.set(shells, [active, sameIdOnOtherHost]);
    expect(registry.get(activeComputerUseThreadsAtom)).toEqual([
      { environmentId: firstHost, threadId: id, title: active.title },
      { environmentId: secondHost, threadId: id, title: sameIdOnOtherHost.title },
    ]);

    registry.set(connected, [firstHost]);
    expect(registry.get(activeComputerUseThreadsAtom)).toEqual([
      { environmentId: firstHost, threadId: id, title: active.title },
    ]);

    registry.set(shells, [
      { ...active, computerUseActive: false },
      { environmentId: firstHost, id: ThreadId.make("older-host"), title: "Older host" },
      sameIdOnOtherHost,
    ]);
    expect(registry.get(activeComputerUseThreadsAtom)).toEqual([]);
  } finally {
    registry.dispose();
  }
});
