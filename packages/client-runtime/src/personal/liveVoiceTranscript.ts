import type { VoiceTranscript, VoiceTranscriptSpeaker } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

/**
 * Live voice captions and the saved transcript, built from GPT-Live's transcript deltas for both
 * sides. Shared by every client that runs a live voice session.
 */

/** Fragments of one speaker this close together on the session timeline make one line. */
const LINE_GAP_MS = 1_500;
/** Captions show at most this much of a line: its end, where the words are arriving. */
const CAPTION_LINE_CHARACTERS = 160;
/** The contract's limits on a saved transcript. */
const MAX_SAVED_LINE_CHARACTERS = 8_000;
const MAX_SAVED_LINES = 2_000;

export interface LiveTranscriptLine {
  readonly speaker: VoiceTranscriptSpeaker;
  /** The fragments joined exactly as received, spaces included. */
  readonly text: string;
  /** Milliseconds from the start of the session, from GPT-Live's `start_ms` and `end_ms`. */
  readonly startMs: number;
  readonly endMs: number;
}

export interface LiveTranscriptFragment {
  readonly text: string;
  readonly startMs: number;
  readonly endMs: number;
}

/**
 * Adds one transcript delta. It joins its speaker's line when it continues it on the session
 * timeline, even if the other side's words arrived in between (input captions can lag the voice);
 * otherwise it starts a line. Lines stay in order of when they started.
 */
export function appendTranscriptFragment(
  lines: ReadonlyArray<LiveTranscriptLine>,
  speaker: VoiceTranscriptSpeaker,
  fragment: LiveTranscriptFragment,
): ReadonlyArray<LiveTranscriptLine> {
  if (fragment.text === "") return lines;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const line = lines[index]!;
    if (line.speaker !== speaker) continue;
    if (fragment.startMs - line.endMs > LINE_GAP_MS) break;
    const next = lines.slice();
    next[index] = {
      ...line,
      text: line.text + fragment.text,
      endMs: Math.max(line.endMs, fragment.endMs),
    };
    return next;
  }
  const line: LiveTranscriptLine = { speaker, ...fragment };
  let insertAt = lines.length;
  while (insertAt > 0 && lines[insertAt - 1]!.startMs > line.startMs) insertAt -= 1;
  return [...lines.slice(0, insertAt), line, ...lines.slice(insertAt)];
}

const tidy = (text: string) => text.replace(/\s+/gu, " ").trim();

export interface LiveCaption {
  readonly speaker: VoiceTranscriptSpeaker;
  readonly text: string;
}

/** The last few lines, each cut to its newest words, for the running caption. */
export function liveCaptions(
  lines: ReadonlyArray<LiveTranscriptLine>,
  maxLines = 3,
): ReadonlyArray<LiveCaption> {
  return lines.slice(-maxLines).flatMap((line) => {
    const text = tidy(line.text);
    if (text === "") return [];
    return [
      {
        speaker: line.speaker,
        text:
          text.length > CAPTION_LINE_CHARACTERS
            ? `…${text.slice(-CAPTION_LINE_CHARACTERS).trimStart()}`
            : text,
      },
    ];
  });
}

/** The transcript to save when a session ends, or null when nothing was said either way. */
export function savedVoiceTranscript(input: {
  readonly lines: ReadonlyArray<LiveTranscriptLine>;
  /** When the session went live, by the wall clock. */
  readonly startedAtMs: number;
  readonly durationMs: number;
}): VoiceTranscript | null {
  const lines = input.lines.flatMap((line) => {
    const text = tidy(line.text).slice(0, MAX_SAVED_LINE_CHARACTERS);
    return text === ""
      ? []
      : [{ speaker: line.speaker, text, atMs: Math.max(0, Math.round(line.startMs)) }];
  });
  if (lines.length === 0) return null;
  return {
    startedAt: DateTime.formatIso(DateTime.makeUnsafe(input.startedAtMs)),
    durationMs: Math.max(0, Math.round(input.durationMs)),
    lines: lines.length > MAX_SAVED_LINES ? lines.slice(-MAX_SAVED_LINES) : lines,
  };
}

/** `m:ss` into the session, for a transcript line. */
export function formatTranscriptOffset(atMs: number): string {
  const seconds = Math.max(0, Math.floor(atMs / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}
