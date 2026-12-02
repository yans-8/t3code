import {
  ORCHESTRATION_CACHE_SCHEMA_VERSION,
  Persistence,
  makeStoredShellSnapshotEncoder,
} from "@t3tools/client-runtime/platform";
import { enabledEnvironmentIds } from "@t3tools/client-runtime/state/connections";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { ShellSnapshotLoader } from "@t3tools/client-runtime/state/shell";
import { ThreadSnapshotLoader } from "@t3tools/client-runtime/state/threads";
import {
  isOlderSettledThreadShell,
  ORCHESTRATION_V2_WS_METHODS,
  type OrchestrationV2ShellSnapshot,
} from "@t3tools/contracts";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { Atom, AtomRegistry } from "effect/reactivity";

import { environmentCatalog } from "../connection/catalog";
import { connectionAtomRuntime } from "../connection/runtime";
import { MobileDatabase } from "../persistence/mobile-database";
import { writeDeviceMark } from "../features/threads/personal/deviceMarks";
import {
  OFFLINE_INDEX_CACHE_KEY,
  clientCacheSummaryAtom,
  offlineThreadIndexAtom,
} from "./client-cache-state";
import { connectedEnvironmentIdsAtom } from "./presentation";
import { environmentSession } from "./session";

export type OfflineThreadDownloadScope = "last-3-hours" | "recent" | "all";

interface OfflineThreadDownloadRequest {
  readonly scope: OfflineThreadDownloadScope;
  readonly signal?: AbortSignal;
}

const THREAD_WINDOW_MS = {
  "last-3-hours": 3 * 60 * 60 * 1_000,
  recent: 7 * 24 * 60 * 60 * 1_000,
} as const;
export const LAST_OFFLINE_SYNC_KEY = "client-storage.last-offline-sync";
const OfflineSyncSummary = Schema.Struct({
  completedAt: Schema.Number,
  updated: Schema.Int,
  ready: Schema.Int,
  missing: Schema.Int,
  unavailableEnvironments: Schema.Int,
});
const isOfflineSyncSummary = Schema.is(OfflineSyncSummary);
export function decodeOfflineSyncSummary(value: unknown) {
  return isOfflineSyncSummary(value) ? value : null;
}

const encodeIndex = makeStoredShellSnapshotEncoder();
const loadArchivedShell = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "mobile:offline-thread-download:archive",
  tag: ORCHESTRATION_V2_WS_METHODS.getArchivedShellSnapshot,
});

export function mergeOfflineThreadIndex(
  live: OrchestrationV2ShellSnapshot | null,
  downloaded: OrchestrationV2ShellSnapshot,
  removedAt: ReadonlyMap<string, number>,
): OrchestrationV2ShellSnapshot {
  if (!live || live.snapshotSequence <= downloaded.snapshotSequence) return downloaded;
  if (!live.olderSettled) return live;
  const before = Date.parse(live.olderSettled.before);
  const present = new Set([
    ...live.threads.map((thread) => thread.id),
    ...live.archivedThreads.map((thread) => thread.id),
  ]);
  const missing = (thread: OrchestrationV2ShellSnapshot["threads"][number]) =>
    isOlderSettledThreadShell(thread, before) &&
    !present.has(thread.id) &&
    (removedAt.get(thread.id) ?? 0) <= downloaded.snapshotSequence;
  const { olderSettled: _olderSettled, ...base } = live;
  return {
    ...base,
    threads: [...live.threads, ...downloaded.threads.filter(missing)],
    archivedThreads: [...live.archivedThreads, ...downloaded.archivedThreads.filter(missing)],
  };
}

export const downloadOfflineThreadsAtom = connectionAtomRuntime
  .fn(({ signal, scope }: OfflineThreadDownloadRequest, get) => {
    const download = Effect.gen(function* () {
      const database = yield* MobileDatabase;
      const cache = yield* Persistence.EnvironmentCacheStore;
      const shells = yield* ShellSnapshotLoader.ShellSnapshotLoader;
      const threads = yield* ThreadSnapshotLoader;
      const updatedSince =
        scope === "all" ? undefined : (yield* Clock.currentTimeMillis) - THREAD_WINDOW_MS[scope];
      let ready = 0;
      let missing = 0;
      let updated = 0;
      const connected = new Set(get(connectedEnvironmentIdsAtom));
      let unavailableEnvironments = [
        ...enabledEnvironmentIds(get(environmentCatalog.catalogValueAtom)),
      ].filter((id) => !connected.has(id)).length;

      for (const environmentId of connected) {
        const prepared = Option.getOrNull(
          get(environmentSession.preparedConnectionValueAtom(environmentId)),
        );
        const result = prepared && Option.getOrNull(yield* shells.load(prepared));
        if (!prepared || !result || !("threads" in result)) {
          unavailableEnvironments++;
          continue;
        }
        const archive = yield* loadArchivedShell
          .run(get.registry, {
            environmentId,
            input: {},
          })
          .pipe(
            Effect.option,
            Effect.timeoutOrElse({
              duration: "20 seconds",
              orElse: () => Effect.succeedNone,
            }),
          );
        const cachedIndex = Option.isNone(archive)
          ? yield* AtomRegistry.getResult(get.registry, offlineThreadIndexAtom(environmentId))
          : null;
        const archivedThreads = Option.isSome(archive)
          ? archive.value.threads
          : (cachedIndex?.archivedThreads ?? result.archivedThreads);
        const activeIds = new Set(result.threads.map((thread) => thread.id));
        if (Option.isNone(archive)) unavailableEnvironments++;
        const index: OrchestrationV2ShellSnapshot = {
          schemaVersion: result.schemaVersion,
          snapshotSequence: result.snapshotSequence,
          projects: result.projects,
          threads: result.threads,
          archivedThreads: archivedThreads.filter((thread) => !activeIds.has(thread.id)),
        };
        const payload = yield* encodeIndex({
          environmentId,
          schemaVersion: ORCHESTRATION_CACHE_SCHEMA_VERSION,
          snapshot: index,
        });
        yield* database.saveCache(
          environmentId,
          "shell",
          OFFLINE_INDEX_CACHE_KEY,
          ORCHESTRATION_CACHE_SCHEMA_VERSION,
          payload,
        );
        get.refresh(offlineThreadIndexAtom(environmentId));
        const rows = new Map(
          [...index.threads, ...index.archivedThreads].map((thread) => [thread.id, thread]),
        );
        const counts = yield* Effect.forEach(
          [...rows.values()].filter(
            (row) =>
              updatedSince === undefined || DateTime.toEpochMillis(row.updatedAt) >= updatedSince,
          ),
          (row) =>
            Effect.gen(function* () {
              const stored = yield* cache.loadThread(environmentId, row.id);
              if (
                Option.isSome(stored) &&
                DateTime.toEpochMillis(stored.value.projection.thread.updatedAt) >=
                  DateTime.toEpochMillis(row.updatedAt)
              ) {
                return "cached";
              }
              if (!get.registry.get(connectedEnvironmentIdsAtom).includes(environmentId))
                return "missing";
              const result = yield* threads.load(prepared, row.id);
              if (result._tag !== "present") return "missing";
              const newer = yield* cache.loadThread(environmentId, row.id);
              if (
                Option.isSome(newer) &&
                newer.value.snapshotSequence > result.snapshot.snapshotSequence
              ) {
                return "cached";
              }
              yield* cache.saveThread(environmentId, { ...result.snapshot, ...result.history });
              return Option.isSome(yield* cache.loadThread(environmentId, row.id))
                ? "updated"
                : "missing";
            }).pipe(Effect.orElseSucceed(() => "missing" as const)),
          { concurrency: 2 },
        );
        for (const status of counts) {
          if (status === "missing") missing++;
          else ready++;
          if (status === "updated") updated++;
        }
      }

      const completedAt = yield* Clock.currentTimeMillis;
      writeDeviceMark(LAST_OFFLINE_SYNC_KEY, {
        completedAt,
        updated,
        ready,
        missing,
        unavailableEnvironments,
      });
    });
    const refreshSummary = Effect.sync(() => get.refresh(clientCacheSummaryAtom));
    if (!signal) return download.pipe(Effect.ensuring(refreshSummary));
    if (signal.aborted) return Effect.succeed(null);
    const stopped = Effect.callback<null>((resume) => {
      const stop = () => resume(Effect.succeed(null));
      if (signal.aborted) {
        stop();
        return;
      }
      signal.addEventListener("abort", stop, { once: true });
      return Effect.sync(() => signal.removeEventListener("abort", stop));
    });
    return Effect.raceFirst(stopped, download).pipe(Effect.ensuring(refreshSummary));
  })
  .pipe(Atom.keepAlive, Atom.withLabel("mobile:offline-thread-download"));
