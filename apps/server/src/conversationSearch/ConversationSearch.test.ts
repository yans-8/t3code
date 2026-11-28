import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as ConversationSearch from "./ConversationSearch.ts";

const HOME = "/home/someone";

const runnerReturning = (
  output: { readonly stdout?: string; readonly code?: number },
  calls: Array<ProcessRunner.ProcessRunInput> = [],
) =>
  Layer.succeed(
    ProcessRunner.ProcessRunner,
    ProcessRunner.ProcessRunner.of({
      run: (input) => {
        calls.push(input);
        return Effect.succeed({
          stdout: output.stdout ?? "",
          stderr: "",
          code: ChildProcessSpawner.ExitCode(output.code ?? 0),
          timedOut: false,
          stdoutTruncated: false,
          stderrTruncated: false,
          stdoutInvalidUtf8: false,
          stderrInvalidUtf8: false,
        });
      },
    }),
  );

const search = (
  query: string,
  layers: {
    readonly command: string;
    readonly runner: Layer.Layer<ProcessRunner.ProcessRunner>;
  },
) =>
  Effect.gen(function* () {
    const service = yield* ConversationSearch.ConversationSearch;
    return yield* service.search({ query });
  }).pipe(
    Effect.provide(
      ConversationSearch.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            layers.runner,
            ServerSettings.ServerSettingsService.layerTest({
              conversationSearchCommand: layers.command,
            }).pipe(Layer.orDie),
          ),
        ),
      ),
    ),
    Effect.provideService(HostProcess.HomeDirectory, HOME),
  );

describe("ConversationSearch", () => {
  it.effect("runs the configured program with the query as its only argument", () =>
    Effect.gen(function* () {
      const calls: Array<ProcessRunner.ProcessRunInput> = [];
      const result = yield* search("ShipSage; rm -rf ~", {
        command: "~/bin/search-conversations",
        runner: runnerReturning({ stdout: '{"results":[]}' }, calls),
      });
      assert.deepEqual(result, { results: [] });
      assert.strictEqual(calls.length, 1);
      assert.strictEqual(calls[0]?.command, `${HOME}/bin/search-conversations`);
      assert.deepEqual(calls[0]?.args, ["ShipSage; rm -rf ~"]);
      assert.strictEqual(calls[0]?.cwd, HOME);
    }),
  );

  it.effect("keeps the contract's fields and drops entries that do not fit it", () =>
    Effect.gen(function* () {
      const stdout = JSON.stringify({
        results: [
          {
            id: "t3:env_thread",
            title: "  Rename   threads ",
            source: "T3 Code",
            date: "2026-11-22T06:50:46Z",
            snippet: "can you rename\nconvo titles",
            url: "t3-thread://v2/env/thread",
          },
          { id: "claude:abc", snippet: "only a snippet", url: "javascript:alert(1)" },
          { title: "Local file", url: "file:///etc/passwd", source: 7 },
          { title: "" },
          "not an object",
          { title: "Bad link", url: "not a url" },
        ],
      });
      const result = yield* search("rename", {
        command: "/usr/local/bin/search",
        runner: runnerReturning({ stdout }),
      });
      assert.deepEqual(result.results, [
        {
          id: "t3:env_thread",
          title: "Rename threads",
          source: "T3 Code",
          date: "2026-11-22T06:50:46Z",
          snippet: "can you rename convo titles",
          url: "t3-thread://v2/env/thread",
        },
        {
          id: "claude:abc",
          title: "only a snippet",
          source: null,
          date: null,
          snippet: "only a snippet",
          url: null,
        },
        { id: null, title: "Local file", source: null, date: null, snippet: null, url: null },
        { id: null, title: "Bad link", source: null, date: null, snippet: null, url: null },
      ]);
    }),
  );

  it.effect("accepts a bare array and caps the number of results", () =>
    Effect.gen(function* () {
      const stdout = JSON.stringify(
        Array.from({ length: 80 }, (_, index) => ({ title: `Conversation ${index}` })),
      );
      const result = yield* search("anything", {
        command: "/usr/local/bin/search",
        runner: runnerReturning({ stdout }),
      });
      assert.strictEqual(result.results.length, 50);
    }),
  );

  it.effect("refuses to run when no command is set or the path is relative", () =>
    Effect.gen(function* () {
      const calls: Array<ProcessRunner.ProcessRunInput> = [];
      const runner = runnerReturning({ stdout: "[]" }, calls);
      const unset = yield* search("query", { command: "", runner }).pipe(Effect.flip);
      const relative = yield* search("query", { command: "transcripts", runner }).pipe(Effect.flip);
      assert.strictEqual(unset.reason, "not-configured");
      assert.strictEqual(relative.reason, "invalid-command");
      assert.strictEqual(calls.length, 0);
    }),
  );

  it.effect("reports a failing exit and output that is not the JSON contract", () =>
    Effect.gen(function* () {
      const exited = yield* search("query", {
        command: "/usr/local/bin/search",
        runner: runnerReturning({ code: 2 }),
      }).pipe(Effect.flip);
      const text = yield* search("query", {
        command: "/usr/local/bin/search",
        runner: runnerReturning({ stdout: "  3 results · hybrid" }),
      }).pipe(Effect.flip);
      const wrongShape = yield* search("query", {
        command: "/usr/local/bin/search",
        runner: runnerReturning({ stdout: '{"matches":[]}' }),
      }).pipe(Effect.flip);
      assert.strictEqual(exited.reason, "failed");
      assert.strictEqual(exited.exitCode, 2);
      assert.strictEqual(text.reason, "invalid-output");
      assert.strictEqual(wrongShape.reason, "invalid-output");
    }),
  );

  // A real program, so the query reaches it as one argument with no shell in between.
  it.effect.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "runs a real program without a shell",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-conversation-search-" });
        const marker = path.join(directory, "marker");
        const program = path.join(directory, "search");
        yield* fs.writeFileString(
          program,
          ["#!/bin/sh", `printf '{"results":[{"title":"%s","source":"%s"}]}' "$1" "$#"`, ""].join(
            "\n",
          ),
        );
        yield* fs.chmod(program, 0o755);
        const result = yield* Effect.gen(function* () {
          const service = yield* ConversationSearch.ConversationSearch;
          return yield* service.search({ query: `a b $(touch ${marker})` });
        }).pipe(
          Effect.provide(
            ConversationSearch.layer.pipe(
              Layer.provide(
                Layer.mergeAll(
                  ProcessRunner.layer,
                  ServerSettings.ServerSettingsService.layerTest({
                    conversationSearchCommand: program,
                  }).pipe(Layer.orDie),
                ),
              ),
            ),
          ),
          Effect.provideService(HostProcess.HomeDirectory, directory),
        );
        assert.deepEqual(
          result.results.map(({ title, source }) => ({ title, source })),
          [{ title: `a b $(touch ${marker})`, source: "1" }],
        );
        assert.isFalse(yield* fs.exists(marker));
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
