// oxlint-disable effecttsgo/node-builtin-import -- Node built-ins are needed at this boundary.
import * as NodePath from "node:path";

import {
  type VoiceReadingAudio,
  VoiceReadingError,
  type VoiceReadingMimeType,
  type VoiceReadingSynthesizeInput,
} from "@t3tools/contracts";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";

const TIMEOUT = "30 seconds";
const MAX_OUTPUT_BYTES = 8 * 1024 * 1024;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/u;

export class VoiceReading extends Context.Service<
  VoiceReading,
  {
    /** Runs the configured command with the text on stdin and reads the audio it prints. */
    readonly synthesize: (
      input: VoiceReadingSynthesizeInput,
    ) => Effect.Effect<VoiceReadingAudio, VoiceReadingError>;
  }
>()("t3/voiceReading/VoiceReading") {}

const startsWith = (bytes: Uint8Array, offset: number, text: string) =>
  [...text].every((char, index) => bytes[offset + index] === char.charCodeAt(0));

const audioMimeType = (bytes: Uint8Array): VoiceReadingMimeType | null => {
  if (startsWith(bytes, 0, "RIFF") && startsWith(bytes, 8, "WAVE")) return "audio/wav";
  if (startsWith(bytes, 0, "ID3")) return "audio/mpeg";
  if (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0) return "audio/mpeg";
  if (startsWith(bytes, 4, "ftyp")) return "audio/mp4";
  return null;
};

/** Tools such as `base64` wrap long lines, so whitespace anywhere is dropped before checking. */
export const decodeAudioOutput = (stdout: string): VoiceReadingAudio | null => {
  const audioBase64 = stdout.replace(/\s+/gu, "");
  if (audioBase64.length % 4 !== 0 || !BASE64.test(audioBase64)) return null;
  const mimeType = audioMimeType(Buffer.from(audioBase64.slice(0, 24), "base64"));
  return mimeType === null ? null : { audioBase64, mimeType };
};

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const processRunner = yield* ProcessRunner.ProcessRunner;

  const synthesize = Effect.fn("VoiceReading.synthesize")(function* (
    input: VoiceReadingSynthesizeInput,
  ) {
    const configured = (yield* settings.getSettings.pipe(
      Effect.mapError((cause) => new VoiceReadingError({ reason: "failed", cause })),
    )).voiceReadingCommand;
    if (configured === "") {
      return yield* new VoiceReadingError({ reason: "not-configured" });
    }
    const home = yield* HostProcess.HomeDirectory;
    const command = expandHomePath(configured, home);
    // An absolute path runs exactly the program the owner chose, never a PATH lookup.
    if (!NodePath.isAbsolute(command)) {
      return yield* new VoiceReadingError({ reason: "invalid-command" });
    }
    const output = yield* processRunner
      .run({
        command,
        args: [],
        cwd: home,
        stdin: input.text,
        env: { T3_READING_SPEED: String(Number(input.speed.toFixed(2))) },
        timeout: TIMEOUT,
        maxOutputBytes: MAX_OUTPUT_BYTES,
      })
      .pipe(
        Effect.catchTags({
          ProcessTimeoutError: (cause) =>
            Effect.fail(new VoiceReadingError({ reason: "timed-out", cause })),
          ProcessOutputLimitError: (cause) =>
            Effect.fail(new VoiceReadingError({ reason: "output-too-large", cause })),
          ProcessSpawnError: (cause) =>
            Effect.fail(new VoiceReadingError({ reason: "failed", cause })),
          ProcessStdinError: (cause) =>
            Effect.fail(new VoiceReadingError({ reason: "failed", cause })),
          ProcessReadError: (cause) =>
            Effect.fail(new VoiceReadingError({ reason: "failed", cause })),
        }),
      );
    if (output.code !== 0) {
      return yield* new VoiceReadingError({
        reason: "failed",
        ...(output.code === null ? {} : { exitCode: Number(output.code) }),
      });
    }
    const audio = decodeAudioOutput(output.stdout);
    if (audio === null) {
      return yield* new VoiceReadingError({ reason: "invalid-output" });
    }
    return audio;
  });

  return VoiceReading.of({ synthesize });
});

export const layer = Layer.effect(VoiceReading, make);
