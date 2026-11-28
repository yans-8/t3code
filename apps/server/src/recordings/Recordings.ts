// @effect-diagnostics nodeBuiltinImport:off
import * as NodeCrypto from "node:crypto";
import * as NodePath from "node:path";

import {
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  isProviderAvailable,
  type ModelSelection,
  ProjectId,
  RECORDING_ID_MAX_LENGTH,
  RECORDINGS_IMPORT_LIMIT,
  type Recording,
  recordingIdOfThread,
  RecordingsError,
  type RecordingsImportResult,
  type RecordingSummary,
  recordingThreadTag,
  type ServerProvider,
  ThreadId,
} from "@t3tools/contracts";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { resolveNewThreadModelSelection } from "@t3tools/shared/usageLimits";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";

const TIMEOUT = "30 seconds";
const LIST_MAX_OUTPUT_BYTES = 1024 * 1024;
const GET_MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const FIRST_IMPORT_LOOKBACK_MS = 24 * 60 * 60 * 1000;

export class Recordings extends Context.Service<
  Recordings,
  {
    /** Runs `<command> list --since <iso>` and reads its JSON array. */
    readonly list: (
      since: string,
    ) => Effect.Effect<ReadonlyArray<RecordingSummary>, RecordingsError>;
    /** Runs `<command> get <id>` and reads its JSON object. */
    readonly get: (id: string) => Effect.Effect<Recording, RecordingsError>;
    /**
     * Opens an idle thread tagged `recording:<id>` in the recordings project for each new
     * recording since `recordingsSince`, at most a few per call. Safe to call repeatedly.
     */
    readonly importNew: () => Effect.Effect<RecordingsImportResult, RecordingsError>;
  }
>()("t3/recordings/Recordings") {}

const boundedText = (value: unknown, maxLength: number): string | null => {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/gu, " ").trim();
  if (text.length === 0) return null;
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1).trimEnd()}…`;
};

const isoTime = (value: unknown): string | null => {
  if (typeof value !== "string" || value.trim() === "") return null;
  return Option.match(DateTime.make(value.trim()), {
    onNone: () => null,
    onSome: DateTime.formatIso,
  });
};

/** A recording id becomes part of a thread tag, so it must be one short line. */
const recordingId = (value: unknown): string | null => {
  if (typeof value !== "string") return null;
  const id = value.trim();
  return id.length === 0 || id.length > RECORDING_ID_MAX_LENGTH || /[\p{Cc}]/u.test(id) ? null : id;
};

export const decodeRecordingSummary = (value: unknown): RecordingSummary | null => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const entry = value as Record<string, unknown>;
  const id = recordingId(entry.id);
  const recordedAt = isoTime(entry.recordedAt);
  if (id === null || recordedAt === null) return null;
  const people = Array.isArray(entry.people)
    ? entry.people.flatMap((person) => boundedText(person, 80) ?? []).slice(0, 20)
    : [];
  const transcriptPath =
    typeof entry.transcriptPath === "string" && entry.transcriptPath.trim() !== ""
      ? entry.transcriptPath.trim().slice(0, 1024)
      : null;
  return {
    id,
    title: boundedText(entry.title, 160) ?? "Recording",
    recordedAt,
    source: boundedText(entry.source, 40) ?? "recording",
    people,
    transcriptPath,
    preview: boundedText(entry.preview, 400),
  };
};

const decodeJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));

const invalidOutput = (cause?: unknown) =>
  new RecordingsError({ reason: "invalid-output", ...(cause === undefined ? {} : { cause }) });

/** Entries that do not fit the contract are dropped one at a time, so one bad row costs only itself. */
const decodeListOutput = (stdout: string) =>
  decodeJson(stdout).pipe(
    Effect.mapError(invalidOutput),
    Effect.flatMap((parsed) =>
      Array.isArray(parsed)
        ? Effect.succeed(parsed.flatMap((entry) => decodeRecordingSummary(entry) ?? []))
        : Effect.fail(invalidOutput()),
    ),
  );

const decodeGetOutput = (stdout: string) =>
  decodeJson(stdout).pipe(
    Effect.mapError(invalidOutput),
    Effect.flatMap((parsed): Effect.Effect<Recording, RecordingsError> => {
      if (parsed === null) return Effect.fail(new RecordingsError({ reason: "not-found" }));
      const summary = decodeRecordingSummary(parsed);
      const transcript = (parsed as { readonly transcript?: unknown }).transcript;
      if (summary === null || typeof transcript !== "string") return Effect.fail(invalidOutput());
      return Effect.succeed({ ...summary, transcript });
    }),
  );

/**
 * The recordings to open threads for now: those at or after `since` that no thread holds yet,
 * newest first, at most `limit`.
 */
export function selectRecordingsToImport(input: {
  readonly recordings: ReadonlyArray<RecordingSummary>;
  readonly since: string;
  readonly imported: ReadonlySet<string>;
  readonly limit: number;
}): { readonly selected: ReadonlyArray<RecordingSummary>; readonly remaining: number } {
  const since = Date.parse(input.since);
  const seen = new Set<string>();
  const fresh = input.recordings
    .filter((recording) => {
      if (input.imported.has(recording.id) || seen.has(recording.id)) return false;
      seen.add(recording.id);
      return Number.isNaN(since) || Date.parse(recording.recordedAt) >= since;
    })
    .toSorted((a, b) => Date.parse(b.recordedAt) - Date.parse(a.recordedAt));
  return {
    selected: fresh.slice(0, input.limit),
    remaining: Math.max(0, fresh.length - input.limit),
  };
}

export function recordingThreadTitle(
  recording: Pick<RecordingSummary, "title" | "recordedAt">,
  locale?: string,
): string {
  const date = new Intl.DateTimeFormat(locale, { month: "short", day: "numeric" }).format(
    Date.parse(recording.recordedAt),
  );
  return `${recording.title} · ${date}`;
}

/** Ids derive from the recording, so an import asked for twice finds the thread it already made. */
export function recordingThreadIds(id: string) {
  const hash = NodeCrypto.createHash("sha256").update(id).digest("hex").slice(0, 32);
  return {
    threadId: ThreadId.make(`recording-${hash}`),
    createCommandId: CommandId.make(`recording-create-${hash}`),
    tagCommandId: CommandId.make(`recording-tag-${hash}`),
  };
}

function firstAvailableModelSelection(
  providers: ReadonlyArray<ServerProvider>,
): ModelSelection | null {
  for (const provider of providers) {
    if (!provider.enabled || !provider.installed || !isProviderAvailable(provider)) continue;
    const model = provider.models.find((entry) => entry.isDefault === true) ?? provider.models[0];
    if (model !== undefined) return { instanceId: provider.instanceId, model: model.slug };
  }
  return null;
}

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const processRunner = yield* ProcessRunner.ProcessRunner;
  const threads = yield* ThreadManagement.ThreadManagementService;
  const projects = yield* ProjectService.ProjectService;
  const providers = yield* ProviderRegistry.ProviderRegistry;
  const importSemaphore = yield* Semaphore.make(1);

  const readSettings = settings.getSettings.pipe(
    Effect.mapError((cause) => new RecordingsError({ reason: "failed", cause })),
  );

  const run = Effect.fn("Recordings.run")(function* (
    args: ReadonlyArray<string>,
    maxOutputBytes: number,
  ) {
    const configured = (yield* readSettings).recordingsCommand;
    if (configured === "") return yield* new RecordingsError({ reason: "not-configured" });
    const home = yield* HostProcess.HomeDirectory;
    const command = expandHomePath(configured, home);
    // An absolute path runs exactly the program the owner chose, never a PATH lookup.
    if (!NodePath.isAbsolute(command)) {
      return yield* new RecordingsError({ reason: "invalid-command" });
    }
    const output = yield* processRunner
      .run({ command, args, cwd: home, timeout: TIMEOUT, maxOutputBytes })
      .pipe(
        Effect.catchTags({
          ProcessTimeoutError: (cause) =>
            Effect.fail(new RecordingsError({ reason: "timed-out", cause })),
          ProcessOutputLimitError: (cause) =>
            Effect.fail(new RecordingsError({ reason: "output-too-large", cause })),
          ProcessSpawnError: (cause) =>
            Effect.fail(new RecordingsError({ reason: "failed", cause })),
          ProcessStdinError: (cause) =>
            Effect.fail(new RecordingsError({ reason: "failed", cause })),
          ProcessReadError: (cause) =>
            Effect.fail(new RecordingsError({ reason: "failed", cause })),
        }),
      );
    if (output.code !== 0) {
      return yield* new RecordingsError({
        reason: "failed",
        ...(output.code === null ? {} : { exitCode: Number(output.code) }),
      });
    }
    return output.stdout;
  });

  const list = Effect.fn("Recordings.list")(function* (since: string) {
    return yield* decodeListOutput(yield* run(["list", "--since", since], LIST_MAX_OUTPUT_BYTES));
  });

  const get = Effect.fn("Recordings.get")(function* (id: string) {
    return yield* decodeGetOutput(yield* run(["get", id], GET_MAX_OUTPUT_BYTES));
  });

  const failed = (cause: unknown) => new RecordingsError({ reason: "failed", cause });

  const importNow = Effect.fn("Recordings.importBatch")(function* () {
    const current = yield* readSettings;
    if (current.recordingsCommand === "" || current.recordingsProject === "") {
      return yield* new RecordingsError({ reason: "not-configured" });
    }
    const projectId = ProjectId.make(current.recordingsProject);
    const project = yield* projects.getById(projectId).pipe(Effect.mapError(failed));
    if (Option.isNone(project)) return yield* new RecordingsError({ reason: "no-project" });

    const now = DateTime.toEpochMillis(yield* DateTime.now);
    let since = current.recordingsSince;
    if (since === "" || Number.isNaN(Date.parse(since))) {
      since = DateTime.formatIso(DateTime.makeUnsafe(now - FIRST_IMPORT_LOOKBACK_MS));
      yield* settings.updateSettings({ recordingsSince: since }).pipe(Effect.mapError(failed));
    }

    const recordings = yield* list(since);
    const candidates = selectRecordingsToImport({
      recordings,
      since,
      imported: new Set(),
      limit: recordings.length,
    }).selected;
    if (candidates.length === 0) return { created: [], remaining: 0 };

    const idsByRecording = new Map(
      candidates.map((recording) => [recording.id, recordingThreadIds(recording.id)]),
    );
    const shells = yield* threads
      .getShellSnapshot({ threadIds: [...idsByRecording.values()].map((ids) => ids.threadId) })
      .pipe(Effect.mapError(failed));
    const imported = new Set(
      [...shells.threads, ...shells.archivedThreads].flatMap(
        (shell) => recordingIdOfThread(shell) ?? [],
      ),
    );
    // A thread someone deleted is gone from the shells, but its tag write is remembered.
    for (const [id, ids] of idsByRecording) {
      if (!imported.has(id) && (yield* threads.hasReceipt(ids.tagCommandId))) imported.add(id);
    }
    const { selected, remaining } = selectRecordingsToImport({
      recordings: candidates,
      since,
      imported,
      limit: RECORDINGS_IMPORT_LIMIT,
    });
    if (selected.length === 0) return { created: [], remaining };

    const defaults = resolveProjectSettings(current, projectId, project.value).settings;
    const available = yield* providers.getProviders;
    const modelSelection =
      resolveNewThreadModelSelection({
        defaultSelection: defaults.defaultModelSelection,
        fallbackSelection: defaults.fallbackModelSelection,
        providers: available,
        settings: current,
        projectId,
        now,
      }).selection ?? firstAvailableModelSelection(available);
    if (modelSelection === null) return yield* new RecordingsError({ reason: "no-model" });

    const created: Array<RecordingsImportResult["created"][number]> = [];
    for (const recording of selected) {
      const ids = recordingThreadIds(recording.id);
      yield* threads
        .dispatch({
          type: "thread.create",
          createdBy: "system",
          creationSource: "server",
          commandId: ids.createCommandId,
          threadId: ids.threadId,
          projectId,
          title: recordingThreadTitle(recording),
          titleRenamed: true,
          modelSelection,
          runtimeMode: defaults.defaultRuntimeMode,
          interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
          branch: null,
          worktreePath: null,
        })
        .pipe(Effect.mapError(failed));
      yield* threads
        .dispatch({
          type: "thread.tag.set",
          commandId: ids.tagCommandId,
          threadId: ids.threadId,
          tag: recordingThreadTag(recording.id),
          tagged: true,
        })
        .pipe(Effect.mapError(failed));
      created.push({ recordingId: recording.id, threadId: ids.threadId });
    }
    return { created, remaining };
  });

  return Recordings.of({
    list,
    get,
    importNew: Effect.fn("Recordings.importNew")(() => importSemaphore.withPermits(1)(importNow())),
  });
});

export const layer = Layer.effect(Recordings, make);
