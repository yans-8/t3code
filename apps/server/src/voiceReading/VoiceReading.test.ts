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
import * as VoiceReading from "./VoiceReading.ts";

const HOME = "/home/someone";
const base64 = (bytes: ReadonlyArray<number> | string) =>
  Buffer.from(typeof bytes === "string" ? bytes : Uint8Array.from(bytes)).toString("base64");
const WAV = base64("RIFF\x24\x00\x00\x00WAVEfmt data");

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

const synthesize = <R>(
  text: string,
  layers: {
    readonly command: string;
    readonly runner: Layer.Layer<ProcessRunner.ProcessRunner, never, R>;
    readonly home?: string;
    readonly speed?: number;
  },
) =>
  Effect.gen(function* () {
    const service = yield* VoiceReading.VoiceReading;
    return yield* service.synthesize({ text, speed: layers.speed ?? 1 });
  }).pipe(
    Effect.provide(
      VoiceReading.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            layers.runner,
            ServerSettings.ServerSettingsService.layerTest({
              voiceReadingCommand: layers.command,
            }).pipe(Layer.orDie),
          ),
        ),
      ),
    ),
    Effect.provideService(HostProcess.HomeDirectory, layers.home ?? HOME),
  );

describe("VoiceReading", () => {
  it.effect("runs the configured program with no arguments and the text on stdin", () =>
    Effect.gen(function* () {
      const calls: Array<ProcessRunner.ProcessRunInput> = [];
      const result = yield* synthesize("Hello there.", {
        command: "~/bin/read-aloud",
        runner: runnerReturning({ stdout: `${WAV.slice(0, 8)}\n${WAV.slice(8)}\n` }, calls),
        speed: 1.2000000000000002,
      });
      assert.deepEqual(result, { audioBase64: WAV, mimeType: "audio/wav" });
      assert.strictEqual(calls.length, 1);
      assert.strictEqual(calls[0]?.command, `${HOME}/bin/read-aloud`);
      assert.deepEqual(calls[0]?.args, []);
      assert.strictEqual(calls[0]?.cwd, HOME);
      assert.strictEqual(calls[0]?.stdin, "Hello there.");
      assert.deepEqual(calls[0]?.env, { T3_READING_SPEED: "1.2" });
    }),
  );

  it("recognizes WAV, MP3 and M4A audio by its first bytes", () => {
    assert.strictEqual(VoiceReading.decodeAudioOutput(WAV)?.mimeType, "audio/wav");
    assert.strictEqual(VoiceReading.decodeAudioOutput(base64("ID3\x04"))?.mimeType, "audio/mpeg");
    assert.strictEqual(
      VoiceReading.decodeAudioOutput(base64([0xff, 0xfb, 0x90, 0x00]))?.mimeType,
      "audio/mpeg",
    );
    assert.strictEqual(
      VoiceReading.decodeAudioOutput(base64("\x00\x00\x00\x20ftypM4A "))?.mimeType,
      "audio/mp4",
    );
    assert.isNull(VoiceReading.decodeAudioOutput(base64("OggS\x00\x02")));
    assert.isNull(VoiceReading.decodeAudioOutput("not base64 at all!"));
    assert.isNull(VoiceReading.decodeAudioOutput(""));
  });

  it.effect("refuses to run when no command is set or the path is relative", () =>
    Effect.gen(function* () {
      const calls: Array<ProcessRunner.ProcessRunInput> = [];
      const runner = runnerReturning({ stdout: WAV }, calls);
      const unset = yield* synthesize("Hi.", { command: "", runner }).pipe(Effect.flip);
      const relative = yield* synthesize("Hi.", { command: "read-aloud", runner }).pipe(
        Effect.flip,
      );
      assert.strictEqual(unset.reason, "not-configured");
      assert.strictEqual(relative.reason, "invalid-command");
      assert.strictEqual(calls.length, 0);
    }),
  );

  it.effect("reports a failing exit and output that is not audio", () =>
    Effect.gen(function* () {
      const command = "/usr/local/bin/read-aloud";
      const exited = yield* synthesize("Hi.", {
        command,
        runner: runnerReturning({ code: 2 }),
      }).pipe(Effect.flip);
      const text = yield* synthesize("Hi.", {
        command,
        runner: runnerReturning({ stdout: "Saved to /tmp/out.wav" }),
      }).pipe(Effect.flip);
      assert.strictEqual(exited.reason, "failed");
      assert.strictEqual(exited.exitCode, 2);
      assert.strictEqual(text.reason, "invalid-output");
    }),
  );

  it.effect.skipIf(HostProcess.Platform.defaultValue() === "win32")(
    "passes the text and speed to a real program without a shell",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const path = yield* Path.Path;
        const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-voice-reading-" });
        const program = path.join(directory, "read-aloud");
        yield* fs.writeFileString(
          program,
          [
            "#!/bin/sh",
            `{ printf 'RIFF....WAVE'; printf '%s|' "$T3_READING_SPEED" "$#"; cat; } | base64`,
            "",
          ].join("\n"),
        );
        yield* fs.chmod(program, 0o755);
        const text = "It's $(whoami) — ünïcode.";
        const result = yield* synthesize(text, {
          command: program,
          runner: ProcessRunner.layer,
          home: directory,
          speed: 1.5,
        });
        assert.strictEqual(result.mimeType, "audio/wav");
        assert.strictEqual(
          Buffer.from(result.audioBase64, "base64").toString("utf8"),
          `RIFF....WAVE1.5|0|${text}`,
        );
      }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
  );
});
