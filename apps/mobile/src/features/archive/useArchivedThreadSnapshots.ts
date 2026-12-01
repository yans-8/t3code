import { useAtomValue } from "@effect/atom-react";
import {
  type ArchivedSnapshotEntry,
  createArchivedThreadSnapshotsAtomFamily,
  makeArchivedThreadsEnvironmentKey,
} from "@t3tools/client-runtime/state/threads";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import { useMemo } from "react";

import { appAtomRegistry } from "../../state/atom-registry";
import { offlineThreadIndexAtom } from "../../state/client-cache-state";
import { connectedEnvironmentIdsAtom } from "../../state/presentation";
import { orchestrationEnvironment } from "../../state/orchestration";
import { serverEnvironment } from "../../state/server";
import { environmentThreadShells } from "../../state/threads";

function archivedSnapshotAtom(environmentId: EnvironmentId) {
  return orchestrationEnvironment.archivedShellSnapshot({
    environmentId,
    input: {},
  });
}

const browsableArchivedSnapshotAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => {
    if (!get(connectedEnvironmentIdsAtom).includes(environmentId)) {
      const cached = AsyncResult.getOrElse(get(offlineThreadIndexAtom(environmentId)), () => null);
      if (cached) {
        return AsyncResult.success({
          schemaVersion: cached.schemaVersion,
          snapshotSequence: cached.snapshotSequence,
          projects: cached.projects,
          threads: cached.archivedThreads,
        });
      }
    }
    return get(archivedSnapshotAtom(environmentId));
  }),
);

const archivedSnapshotsAtom = createArchivedThreadSnapshotsAtomFamily({
  getSnapshotAtom: browsableArchivedSnapshotAtom,
  hiddenThreadTagsAtom: serverEnvironment.hiddenThreadTagsAtom,
  hiddenThreadKeysAtom: environmentThreadShells.hiddenThreadKeysAtom,
  liveThreadRefsAtom: environmentThreadShells.threadRefsAtom,
  anyEnvironmentHidingAtom: environmentThreadShells.anyEnvironmentHidingAtom,
  labelPrefix: "mobile:archived-thread-snapshots",
});

export function refreshArchivedThreadsForEnvironment(environmentId: EnvironmentId): void {
  appAtomRegistry.refresh(archivedSnapshotAtom(environmentId));
}

export function useArchivedThreadSnapshots(environmentIds: ReadonlyArray<EnvironmentId>): {
  readonly snapshots: ReadonlyArray<ArchivedSnapshotEntry>;
  readonly error: string | null;
  readonly isLoading: boolean;
  readonly refresh: () => void;
} {
  const environmentKey = useMemo(
    () => makeArchivedThreadsEnvironmentKey(environmentIds),
    [environmentIds],
  );
  const result = useAtomValue(archivedSnapshotsAtom(environmentKey));
  const refresh = () => {
    const connected = appAtomRegistry.get(connectedEnvironmentIdsAtom);
    for (const environmentId of environmentIds) {
      if (connected.includes(environmentId)) {
        appAtomRegistry.refresh(archivedSnapshotAtom(environmentId));
      }
    }
  };

  return { ...result, refresh };
}
