import { ShellSnapshotLoader } from "@t3tools/client-runtime/state/shell";
import type {
  EnvironmentId,
  OrchestrationV2ArchivedShellSnapshot,
  OrchestrationV2ThreadShell,
  ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { connectionAtomRuntime } from "../../../connection/runtime";
import { connectedEnvironmentIdsAtom } from "../../../state/presentation";
import { offlineThreadIndexAtom } from "../../../state/client-cache-state";
import { environmentSession } from "../../../state/session";
import { environmentShell } from "../../../state/shell";
import { orchestrationEnvironment } from "../../../state/orchestration";
import { threadEnvironment } from "../../../state/threads";

// A truncated live shell leaves older settled lanes out. Read them once for this connection.
const fullShell = Atom.family((key: string) => {
  const [environmentId] = JSON.parse(key) as [EnvironmentId, number];
  return connectionAtomRuntime.atom((get) => {
    const prepared = Option.getOrNull(
      get(environmentSession.preparedConnectionValueAtom(environmentId)),
    );
    return Effect.gen(function* () {
      if (!prepared) return null;
      const loader = yield* ShellSnapshotLoader.ShellSnapshotLoader;
      const result = Option.getOrNull(yield* loader.load(prepared, { omitIdleSubagents: true }));
      return result && "threads" in result ? result : null;
    });
  });
});

export const sessionPlateInventory = Atom.family((environmentId: EnvironmentId) => {
  let lastArchive: OrchestrationV2ArchivedShellSnapshot | null = null;
  return Atom.make((get) => {
    const shell = get(threadEnvironment.snapshotAtom(environmentId));
    const { removedAt, generation, status } = get(environmentShell.stateValueAtom(environmentId));
    const live = status === "live" && get(connectedEnvironmentIdsAtom).includes(environmentId);
    const archive = live
      ? get(orchestrationEnvironment.archivedShellSnapshot({ environmentId, input: {} }))
      : null;
    const archived = archive && AsyncResult.getOrElse(archive, () => null);
    if (archived) lastArchive = archived;
    const downloaded = live
      ? null
      : AsyncResult.getOrElse(get(offlineThreadIndexAtom(environmentId)), () => null);
    const partial = live && shell?.olderSettled?.counts.some((project) => project.count > 0);
    const full = partial
      ? AsyncResult.getOrElse(
          get(fullShell(JSON.stringify([environmentId, generation]))),
          () => null,
        )
      : null;
    const byId = new Map<ThreadId, OrchestrationV2ThreadShell>();
    const seenAt = new Map<ThreadId, number>();
    const add = (threads: readonly OrchestrationV2ThreadShell[], sequence: number) => {
      for (const lane of threads) {
        if ((removedAt.get(lane.id) ?? -1) > sequence || (seenAt.get(lane.id) ?? -1) > sequence)
          continue;
        seenAt.set(lane.id, sequence);
        byId.set(lane.id, lane);
      }
    };
    if (full)
      add(
        full.threads.filter((lane) => lane.settledOverride === "settled"),
        full.snapshotSequence,
      );
    if (downloaded) add(downloaded.archivedThreads, downloaded.snapshotSequence);
    if (!live && lastArchive) add(lastArchive.threads, lastArchive.snapshotSequence);
    if (shell && !live) add(shell.archivedThreads, shell.snapshotSequence);
    if (archived) add(archived.threads, archived.snapshotSequence);
    if (shell) add(shell.threads, shell.snapshotSequence);
    return {
      lanes: [...byId.values()],
      live,
      complete:
        !!shell &&
        !!archived &&
        archive?._tag === "Success" &&
        !archive.waiting &&
        (!partial || !!full),
    };
  });
});
