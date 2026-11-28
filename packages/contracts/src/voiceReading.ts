import * as Schema from "effect/Schema";

const VOICE_READING_TEXT_MAX_LENGTH = 4000;
export const MIN_VOICE_READING_SPEED = 0.5;
export const MAX_VOICE_READING_SPEED = 2.5;

export const VoiceReadingSpeed = Schema.Number.check(
  Schema.isBetween({ minimum: MIN_VOICE_READING_SPEED, maximum: MAX_VOICE_READING_SPEED }),
);
export type VoiceReadingSpeed = typeof VoiceReadingSpeed.Type;

export const VoiceReadingSynthesizeInput = Schema.Struct({
  text: Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(VOICE_READING_TEXT_MAX_LENGTH),
  ),
  speed: VoiceReadingSpeed,
});
export type VoiceReadingSynthesizeInput = typeof VoiceReadingSynthesizeInput.Type;

export const VoiceReadingMimeType = Schema.Literals(["audio/wav", "audio/mpeg", "audio/mp4"]);
export type VoiceReadingMimeType = typeof VoiceReadingMimeType.Type;

export const VoiceReadingAudio = Schema.Struct({
  audioBase64: Schema.String,
  mimeType: VoiceReadingMimeType,
});
export type VoiceReadingAudio = typeof VoiceReadingAudio.Type;

export const VoiceReadingFailure = Schema.Literals([
  "not-configured",
  "invalid-command",
  "failed",
  "timed-out",
  "output-too-large",
  "invalid-output",
]);
export type VoiceReadingFailure = typeof VoiceReadingFailure.Type;

export class VoiceReadingError extends Schema.TaggedError<VoiceReadingError>()(
  "VoiceReadingError",
  {
    reason: VoiceReadingFailure,
    exitCode: Schema.optional(Schema.Number),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "not-configured":
        return "No reading voice command is set in Settings.";
      case "invalid-command":
        return "The reading voice command must be an absolute path to a program.";
      case "failed":
        return this.exitCode === undefined
          ? "The reading voice command could not be run."
          : `The reading voice command exited with code ${this.exitCode}.`;
      case "timed-out":
        return "The reading voice command took too long and was stopped.";
      case "output-too-large":
        return "The reading voice command printed more audio than T3 Code accepts.";
      case "invalid-output":
        return "The reading voice command did not print base64 WAV, MP3 or M4A audio.";
    }
  }
}
