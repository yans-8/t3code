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
import * as LinkPreview from "./LinkPreview.ts";

const HOME = "/home/someone";
const SLACK_URL = "https://acme.slack.com/archives/C01/p1700000000000100";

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

const fetchPreview = <R>(
  url: string,
  layers: {
    readonly command: string;
    readonly runner: Layer.Layer<ProcessRunner.ProcessRunner, never, R>;
    readonly home?: string;
    readonly localDesktop?: boolean;
  },
) =>
  Effect.gen(function* () {
    const service = yield* LinkPreview.LinkPreview;
    return yield* service.fetch({ url }, layers.localDesktop);
  }).pipe(
    Effect.provide(
      LinkPreview.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            layers.runner,
            ServerSettings.ServerSettingsService.layerTest({
              linkPreviewCommand: layers.command,
            }).pipe(Layer.orDie),
          ),
        ),
      ),
    ),
    Effect.provideService(HostProcess.HomeDirectory, layers.home ?? HOME),
  );

describe("LinkPreview", () => {
  it.effect.each([false, true])("passes the URL and trusted desktop context (%s)", (localDesktop) =>
    Effect.gen(function* () {
      const calls: Array<ProcessRunner.ProcessRunInput> = [];
      const result = yield* fetchPreview(SLACK_URL, {
        command: "~/bin/link-preview",
        localDesktop,
        runner: runnerReturning({ stdout: '{"title":"#ops","source":"Slack"}' }, calls),
      });
      assert.deepEqual(result, {
        url: SLACK_URL,
        source: "slack",
        title: "#ops",
        people: [],
        when: null,
        messages: [],
        summary: null,
      });
      assert.strictEqual(calls.length, 1);
      assert.strictEqual(calls[0]?.command, `${HOME}/bin/link-preview`);
      assert.deepEqual(calls[0]?.args, [SLACK_URL]);
      assert.strictEqual(calls[0]?.cwd, HOME);
      assert.deepEqual(calls[0]?.env, { T3_LINK_PREVIEW_LOCAL_DESKTOP: localDesktop ? "1" : "0" });
    }),
  );

  it.effect("keeps the contract's fields, bounds them and drops entries that do not fit", () =>
    Effect.gen(function* () {
      const stdout = JSON.stringify({
        url: "https://elsewhere.example/ignored",
        source: "superhuman",
        displayOnly: true,
        title: "  Re:   Packaging   quote ",
        people: ["Ana", 7, "", "Ben"],
        when: "2026-11-27T15:00:00Z",
        messages: [
          ...Array.from({ length: 25 }, (_, index) => ({ from: "Ana", text: `message ${index}` })),
          { from: "Ben", text: "" },
          "not a message",
          { from: "Ben", at: "2026-11-27T16:00:00Z", text: "last\nline" },
        ],
        summary: "Quote for 5k units.",
      });
      const result = yield* fetchPreview("https://mail.superhuman.com/thread/abc", {
        command: "/usr/local/bin/link-preview",
        runner: runnerReturning({ stdout }),
      });
      assert.strictEqual(result.url, "https://mail.superhuman.com/thread/abc");
      assert.strictEqual(result.title, "Re: Packaging quote");
      assert.strictEqual(result.displayOnly, true);
      assert.deepEqual(result.people, ["Ana", "Ben"]);
      assert.strictEqual(result.messages.length, 20);
      assert.deepEqual(result.messages.at(-1), {
        from: "Ben",
        at: "2026-11-27T16:00:00Z",
        text: "last line",
      });
      assert.deepEqual(result.messages[0], { from: "Ana", at: null, text: "message 6" });
      assert.strictEqual(result.summary, "Quote for 5k units.");
    }),
  );

  it.effect(
    "returns a display-only domain card for a web link without calling the private adapter",
    () =>
      Effect.gen(function* () {
        const calls: Array<ProcessRunner.ProcessRunInput> = [];
        const url = "http://127.0.0.1/";
        const result = yield* fetchPreview(url, {
          command: "/usr/local/bin/link-preview",
          runner: runnerReturning({ stdout: "{}" }, calls),
        });
        assert.deepEqual(result, {
          url,
          source: "web",
          title: "127.0.0.1",
          siteName: "127.0.0.1",
          displayOnly: true,
          people: [],
          when: null,
          messages: [],
          summary: null,
        });
        assert.strictEqual(calls.length, 0);
      }),
  );

  it.effect("refuses to run when no command is set or the path is relative", () =>
    Effect.gen(function* () {
      const calls: Array<ProcessRunner.ProcessRunInput> = [];
      const runner = runnerReturning({ stdout: "{}" }, calls);
      const unset = yield* fetchPreview(SLACK_URL, { command: "", runner }).pipe(Effect.flip);
      const relative = yield* fetchPreview(SLACK_URL, { command: "link-preview", runner }).pipe(
        Effect.flip,
      );
      assert.strictEqual(unset.reason, "not-configured");
      assert.strictEqual(relative.reason, "invalid-command");
      assert.strictEqual(calls.length, 0);
    }),
  );

  it.effect("reports a failing exit and output that is not the JSON contract", () =>
    Effect.gen(function* () {
      const command = "/usr/local/bin/link-preview";
      const exited = yield* fetchPreview(SLACK_URL, {
        command,
        runner: runnerReturning({ code: 3 }),
      }).pipe(Effect.flip);
      const text = yield* fetchPreview(SLACK_URL, {
        command,
        runner: runnerReturning({ stdout: "Slack thread with 3 messages" }),
      }).pipe(Effect.flip);
      const untitled = yield* fetchPreview(SLACK_URL, {
        command,
        runner: runnerReturning({ stdout: '{"source":"slack","messages":[]}' }),
      }).pipe(Effect.flip);
      assert.strictEqual(exited.reason, "failed");
      assert.strictEqual(exited.exitCode, 3);
      assert.strictEqual(text.reason, "invalid-output");
      assert.strictEqual(untitled.reason, "invalid-output");
    }),
  );

  it.effect.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "runs a real program without a shell",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-link-preview-" });
        const marker = path.join(directory, "marker");
        const program = path.join(directory, "preview");
        yield* fs.writeFileString(
          program,
          ["#!/bin/sh", `printf '{"title":"%s","source":"args-%s"}' "$1" "$#"`, ""].join("\n"),
        );
        yield* fs.chmod(program, 0o755);
        const url = `https://www.linkedin.com/in/someone?x=$(touch${"${IFS}"}${marker})`;
        const result = yield* fetchPreview(url, {
          command: program,
          runner: ProcessRunner.layer,
          home: directory,
        });
        assert.strictEqual(result.title, url);
        assert.strictEqual(result.source, "args-1");
        assert.isFalse(yield* fs.exists(marker));
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
