import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import {
  type OrchestrationV2ServerCommand,
  ProjectId,
  ProviderInstanceId,
  type RecordingSummary,
} from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderRegistry from "../provider/ProviderRegistry.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as Recordings from "./Recordings.ts";

const HOME = "/home/someone";
const PROJECT_ID = ProjectId.make("project-recordings");
const MODEL = { instanceId: ProviderInstanceId.make("claude"), model: "claude-haiku" };

const summary = (id: string, recordedAt: string): RecordingSummary => ({
  id,
  title: `Call ${id}`,
  recordedAt,
  source: "remi",
  people: [],
  transcriptPath: null,
  preview: null,
});

describe("decodeRecordingSummary", () => {
  it("keeps the contract's fields, bounds them, and drops entries that do not fit", () => {
    assert.deepEqual(
      Recordings.decodeRecordingSummary({
        id: " r1 ",
        title: "  Weekly   sync ",
        recordedAt: "2026-11-27T15:00:00-05:00",
        source: "voice-memo",
        people: ["Xun", 7, " "],
        transcriptPath: " /tmp/r1.txt ",
        preview: "hello\nthere",
      }),
      {
        id: "r1",
        title: "Weekly sync",
        recordedAt: "2026-11-27T20:00:00.000Z",
        source: "voice-memo",
        people: ["Xun"],
        transcriptPath: "/tmp/r1.txt",
        preview: "hello there",
      },
    );
    assert.deepEqual(Recordings.decodeRecordingSummary({ id: "r2", recordedAt: "2026-11-27" }), {
      ...summary("r2", "2026-11-27T00:00:00.000Z"),
      title: "Recording",
      source: "recording",
    });
    for (const bad of [
      { id: "", recordedAt: "2026-11-27" },
      { id: "x".repeat(60), recordedAt: "2026-11-27" },
      { id: "line\nbreak", recordedAt: "2026-11-27" },
      { id: "r3", recordedAt: "yesterday" },
      { id: "r4" },
      "not an object",
      null,
    ]) {
      assert.isNull(Recordings.decodeRecordingSummary(bad));
    }
  });
});

describe("selectRecordingsToImport", () => {
  const recordings = [
    summary("old", "2026-11-26T09:00:00.000Z"),
    summary("a", "2026-11-27T09:00:00.000Z"),
    summary("b", "2026-11-27T11:00:00.000Z"),
    summary("c", "2026-11-27T10:00:00.000Z"),
    summary("a", "2026-11-27T09:00:00.000Z"),
  ];

  it("skips recordings before since and those already imported, newest first", () => {
    const result = Recordings.selectRecordingsToImport({
      recordings,
      since: "2026-11-27T00:00:00.000Z",
      imported: new Set(["c"]),
      limit: 5,
    });
    assert.deepEqual(
      result.selected.map((recording) => recording.id),
      ["b", "a"],
    );
    assert.strictEqual(result.remaining, 0);
  });

  it("caps each call and reports what is left", () => {
    const many = Array.from({ length: 8 }, (_, index) =>
      summary(`r${index}`, `2026-11-27T0${index}:00:00.000Z`),
    );
    const result = Recordings.selectRecordingsToImport({
      recordings: many,
      since: "2026-11-27T00:00:00.000Z",
      imported: new Set(),
      limit: 5,
    });
    assert.deepEqual(
      result.selected.map((recording) => recording.id),
      ["r7", "r6", "r5", "r4", "r3"],
    );
    assert.strictEqual(result.remaining, 3);
  });
});

describe("recordingThreadTitle", () => {
  it("adds a short date", () => {
    assert.strictEqual(
      Recordings.recordingThreadTitle(summary("a", "2026-11-27T12:00:00.000Z"), "en-US"),
      "Call a · Nov 27",
    );
  });
});

interface Fake {
  readonly listOutput: unknown;
  readonly existing?: ReadonlyArray<{ readonly id: string; readonly tags: ReadonlyArray<string> }>;
  readonly receipts?: ReadonlySet<string>;
  readonly since?: string;
}

const harness = (fake: Fake) => {
  const runs: Array<ProcessRunner.ProcessRunInput> = [];
  const dispatched: Array<OrchestrationV2ServerCommand> = [];
  const runner = Layer.succeed(
    ProcessRunner.ProcessRunner,
    ProcessRunner.ProcessRunner.of({
      run: (input) => {
        runs.push(input);
        return Effect.succeed({
          stdout: JSON.stringify(fake.listOutput),
          stderr: "",
          code: ChildProcessSpawner.ExitCode(0),
          timedOut: false,
          stdoutTruncated: false,
          stderrTruncated: false,
          stdoutInvalidUtf8: false,
          stderrInvalidUtf8: false,
        });
      },
    }),
  );
  const threads = Layer.mock(ThreadManagement.ThreadManagementService)({
    dispatch: (command) => {
      dispatched.push(command);
      return Effect.succeed({ sequence: dispatched.length, storedEvents: [] });
    },
    getShellSnapshot: (options) => {
      const wanted = new Set<string>(options?.threadIds ?? []);
      const shells = (fake.existing ?? []).filter((thread) => wanted.has(thread.id));
      return Effect.succeed({
        schemaVersion: 1,
        snapshotSequence: 0,
        threads: [],
        archivedThreads: shells as never,
      });
    },
    hasReceipt: (commandId) => Effect.succeed(fake.receipts?.has(commandId) === true),
  });
  const projects = Layer.mock(ProjectService.ProjectService)({
    getById: (projectId) =>
      Effect.succeed(
        projectId === PROJECT_ID ? Option.some({ id: PROJECT_ID } as never) : Option.none(),
      ),
  });
  const providers = Layer.mock(ProviderRegistry.ProviderRegistry)({
    getProviders: Effect.succeed([]),
  });
  const settingsLayer = ServerSettings.ServerSettingsService.layerTest({
    recordingsCommand: "~/bin/recordings",
    recordingsProject: PROJECT_ID,
    recordingsSince: fake.since ?? "2026-11-27T00:00:00.000Z",
    defaultModelSelection: MODEL,
  }).pipe(Layer.orDie);
  const layer = Recordings.layer.pipe(
    Layer.provideMerge(Layer.mergeAll(runner, threads, projects, providers, settingsLayer)),
  );
  const importNew = Effect.gen(function* () {
    return yield* (yield* Recordings.Recordings).importNew();
  }).pipe(Effect.provide(layer), Effect.provideService(HostProcess.HomeDirectory, HOME));
  const readSince = Effect.gen(function* () {
    const recordings = yield* Recordings.Recordings;
    yield* recordings.importNew();
    return (yield* (yield* ServerSettings.ServerSettingsService).getSettings).recordingsSince;
  }).pipe(Effect.provide(layer), Effect.provideService(HostProcess.HomeDirectory, HOME));
  return { runs, dispatched, importNew, readSince };
};

describe("Recordings.importNew", () => {
  it.effect("opens idle tagged threads for new recordings without a first message", () =>
    Effect.gen(function* () {
      const { runs, dispatched, importNew } = harness({
        listOutput: [
          { id: "r1", title: "Kickoff", recordedAt: "2026-11-27T15:00:00Z" },
          { id: "r0", title: "Before", recordedAt: "2026-11-26T15:00:00Z" },
        ],
      });
      const result = yield* importNew;
      assert.deepEqual(runs[0]?.args, ["list", "--since", "2026-11-27T00:00:00.000Z"]);
      assert.strictEqual(runs[0]?.command, `${HOME}/bin/recordings`);
      assert.strictEqual(result.created.length, 1);
      assert.strictEqual(result.created[0]?.recordingId, "r1");
      const [create, tag] = dispatched;
      assert.strictEqual(create?.type, "thread.create");
      if (create?.type !== "thread.create") return;
      assert.isUndefined(create.initialMessage);
      assert.strictEqual(create.projectId, PROJECT_ID);
      assert.deepEqual(create.modelSelection, MODEL);
      assert.isTrue(create.titleRenamed);
      assert.match(create.title, /^Kickoff · /u);
      assert.deepEqual(tag, {
        type: "thread.tag.set",
        commandId: Recordings.recordingThreadIds("r1").tagCommandId,
        threadId: create.threadId,
        tag: "recording:r1",
        tagged: true,
      });
    }),
  );

  it.effect("skips recordings a thread is already tagged with, or whose thread was deleted", () =>
    Effect.gen(function* () {
      const { dispatched, importNew } = harness({
        listOutput: [
          { id: "kept", recordedAt: "2026-11-27T10:00:00Z" },
          { id: "deleted", recordedAt: "2026-11-27T11:00:00Z" },
          { id: "new", recordedAt: "2026-11-27T12:00:00Z" },
        ],
        existing: [
          {
            id: Recordings.recordingThreadIds("kept").threadId,
            tags: ["recording:kept"],
          },
        ],
        receipts: new Set([Recordings.recordingThreadIds("deleted").tagCommandId]),
      });
      const result = yield* importNew;
      assert.deepEqual(
        result.created.map((entry) => entry.recordingId),
        ["new"],
      );
      assert.strictEqual(dispatched.length, 2);
    }),
  );

  it.effect("creates at most five threads per call", () =>
    Effect.gen(function* () {
      const { dispatched, importNew } = harness({
        listOutput: Array.from({ length: 7 }, (_, index) => ({
          id: `r${index}`,
          recordedAt: `2026-11-27T1${index}:00:00Z`,
        })),
      });
      const result = yield* importNew;
      assert.strictEqual(result.created.length, 5);
      assert.strictEqual(result.remaining, 2);
      assert.strictEqual(
        dispatched.filter((command) => command.type === "thread.create").length,
        5,
      );
    }),
  );

  it.effect("starts a day back the first time instead of importing every old recording", () =>
    Effect.gen(function* () {
      const { runs, readSince } = harness({ listOutput: [], since: "" });
      const since = yield* readSince;
      // The test clock starts at the epoch.
      assert.strictEqual(since, "1969-12-31T00:00:00.000Z");
      assert.deepEqual(runs[0]?.args, ["list", "--since", since]);
    }),
  );

  it.effect("refuses output that is not a JSON array", () =>
    Effect.gen(function* () {
      const { importNew } = harness({ listOutput: { recordings: [] } });
      const error = yield* importNew.pipe(Effect.flip);
      assert.strictEqual(error.reason, "invalid-output");
    }),
  );
});

// A real program, so arguments reach it with no shell in between.
describe("Recordings with a real command", () => {
  it.effect.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "lists and reads recordings from the configured program",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-recordings-" });
        const program = path.join(directory, "recordings");
        yield* fs.writeFileString(
          program,
          [
            "#!/bin/sh",
            'if [ "$1" = list ]; then',
            `  printf '[{"id":"r1","title":"Since %s","recordedAt":"2026-11-27T10:00:00Z"}]' "$3"`,
            "else",
            `  printf '{"id":"%s","title":"T","recordedAt":"2026-11-27T10:00:00Z","source":"remi","transcript":"hi"}' "$2"`,
            "fi",
            "",
          ].join("\n"),
        );
        yield* fs.chmod(program, 0o755);
        const { list, got } = yield* Effect.gen(function* () {
          const recordings = yield* Recordings.Recordings;
          return {
            list: yield* recordings.list("2026-11-27T00:00:00.000Z"),
            got: yield* recordings.get("r1; rm -rf ~"),
          };
        }).pipe(
          Effect.provide(
            Recordings.layer.pipe(
              Layer.provide(
                Layer.mergeAll(
                  ProcessRunner.layer,
                  Layer.mock(ThreadManagement.ThreadManagementService)({}),
                  Layer.mock(ProjectService.ProjectService)({}),
                  Layer.mock(ProviderRegistry.ProviderRegistry)({}),
                  ServerSettings.ServerSettingsService.layerTest({
                    recordingsCommand: program,
                  }).pipe(Layer.orDie),
                ),
              ),
            ),
          ),
          Effect.provideService(HostProcess.HomeDirectory, directory),
        );
        assert.deepEqual(
          list.map((recording) => recording.title),
          ["Since 2026-11-27T00:00:00.000Z"],
        );
        assert.strictEqual(got.id, "r1; rm -rf ~");
        assert.strictEqual(got.transcript, "hi");
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
