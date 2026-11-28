import * as Schema from "effect/Schema";

import { ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";

const RECORDING_TAG_PREFIX = "recording:";
/** Thread tags hold at most 64 characters, so the id that follows the prefix must fit the rest. */
export const RECORDING_ID_MAX_LENGTH = 64 - RECORDING_TAG_PREFIX.length;
/** Threads one import creates at most, so a backlog arrives a few at a time. */
export const RECORDINGS_IMPORT_LIMIT = 5;

export const DEFAULT_RECORDINGS_FOLLOW_UP_PROMPT =
  "Draft the follow-up for this recording.\nTitle: {title}\nWhen: {recordedAt}\nPeople: {people}\nTranscript file: {transcriptPath}";

export function recordingThreadTag(recordingId: string): string {
  return `${RECORDING_TAG_PREFIX}${recordingId}`;
}

export function recordingIdFromTag(tag: string): string | null {
  return tag.startsWith(RECORDING_TAG_PREFIX)
    ? tag.slice(RECORDING_TAG_PREFIX.length) || null
    : null;
}

export function recordingIdOfThread(thread: {
  readonly tags?: ReadonlyArray<string> | undefined;
}): string | null {
  for (const tag of thread.tags ?? []) {
    const id = recordingIdFromTag(tag);
    if (id !== null) return id;
  }
  return null;
}

/**
 * One recording the external recordings command lists. The server bounds every field; see
 * docs/user/recordings.md for the command's output contract.
 */
export const RecordingSummary = Schema.Struct({
  id: TrimmedNonEmptyString,
  title: Schema.String,
  /** ISO 8601. */
  recordedAt: Schema.String,
  /** `remi`, `voice-memo`, or another name the command chooses. */
  source: Schema.String,
  people: Schema.Array(Schema.String),
  transcriptPath: Schema.NullOr(Schema.String),
  preview: Schema.NullOr(Schema.String),
});
export type RecordingSummary = typeof RecordingSummary.Type;

export const Recording = Schema.Struct({
  ...RecordingSummary.fields,
  transcript: Schema.String,
});
export type Recording = typeof Recording.Type;

export const RecordingsGetInput = Schema.Struct({
  id: TrimmedNonEmptyString.check(Schema.isMaxLength(RECORDING_ID_MAX_LENGTH)),
});
export type RecordingsGetInput = typeof RecordingsGetInput.Type;

export const RecordingsImportResult = Schema.Struct({
  created: Schema.Array(Schema.Struct({ recordingId: Schema.String, threadId: ThreadId })),
  /** New recordings left for a later import because of the per-import limit. */
  remaining: Schema.Number,
});
export type RecordingsImportResult = typeof RecordingsImportResult.Type;

export const RecordingsFailure = Schema.Literals([
  "not-configured",
  "invalid-command",
  "no-project",
  "no-model",
  "not-found",
  "failed",
  "timed-out",
  "output-too-large",
  "invalid-output",
]);
export type RecordingsFailure = typeof RecordingsFailure.Type;

export class RecordingsError extends Schema.TaggedError<RecordingsError>()("RecordingsError", {
  reason: RecordingsFailure,
  exitCode: Schema.optional(Schema.Number),
  cause: Schema.optional(Schema.Defect()),
}) {
  override get message(): string {
    switch (this.reason) {
      case "not-configured":
        return "No recordings command is set in Settings.";
      case "invalid-command":
        return "The recordings command must be an absolute path to a program.";
      case "no-project":
        return "The recordings project in Settings no longer exists.";
      case "no-model":
        return "The recordings project has no default model to give new threads.";
      case "not-found":
        return "The recordings command did not find that recording.";
      case "failed":
        return this.exitCode === undefined
          ? "The recordings command could not be run."
          : `The recordings command exited with code ${this.exitCode}.`;
      case "timed-out":
        return "The recordings command took too long and was stopped.";
      case "output-too-large":
        return "The recordings command printed more output than T3 Code accepts.";
      case "invalid-output":
        return "The recordings command did not print the expected JSON.";
    }
  }
}

function formatPeople(people: ReadonlyArray<string>): string {
  return people.length === 0 ? "unknown" : people.join(", ");
}

/** Fills `{title}`, `{recordedAt}`, `{people}`, `{source}` and `{transcriptPath}`; other braces stay. */
export function fillRecordingFollowUpPrompt(
  template: string,
  recording: Pick<
    RecordingSummary,
    "title" | "recordedAt" | "source" | "people" | "transcriptPath"
  >,
): string {
  const values: Record<string, string> = {
    title: recording.title,
    recordedAt: recording.recordedAt,
    source: recording.source,
    people: formatPeople(recording.people),
    transcriptPath: recording.transcriptPath ?? "none",
  };
  const prompt = template.trim() === "" ? DEFAULT_RECORDINGS_FOLLOW_UP_PROMPT : template;
  return prompt.replace(/\{(\w+)\}/gu, (match, key: string) =>
    Object.hasOwn(values, key) ? (values[key] ?? match) : match,
  );
}
