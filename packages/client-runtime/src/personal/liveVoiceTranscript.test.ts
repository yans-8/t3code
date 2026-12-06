import { describe, expect, it } from "vite-plus/test";

import {
  appendTranscriptFragment,
  formatTranscriptOffset,
  liveCaptions,
  type LiveTranscriptLine,
  savedVoiceTranscript,
} from "./liveVoiceTranscript.ts";

const build = (
  fragments: ReadonlyArray<readonly ["user" | "voice", string, number, number]>,
): ReadonlyArray<LiveTranscriptLine> =>
  fragments.reduce<ReadonlyArray<LiveTranscriptLine>>(
    (lines, [speaker, text, startMs, endMs]) =>
      appendTranscriptFragment(lines, speaker, { text, startMs, endMs }),
    [],
  );

describe("appendTranscriptFragment", () => {
  it("joins a speaker's fragments exactly as received and alternates turns", () => {
    const lines = build([
      ["user", " Is the", 1_000, 1_200],
      ["user", " build green?", 1_200, 1_900],
      ["voice", " Checking", 2_400, 2_800],
      ["voice", " now.", 2_800, 3_000],
      ["user", " Thanks", 6_000, 6_400],
    ]);
    expect(lines.map((line) => [line.speaker, line.text, line.startMs, line.endMs])).toEqual([
      ["user", " Is the build green?", 1_000, 1_900],
      ["voice", " Checking now.", 2_400, 3_000],
      ["user", " Thanks", 6_000, 6_400],
    ]);
  });

  it("puts late input captions back on the person's line, not after the voice", () => {
    const lines = build([
      ["user", " Run the", 1_000, 1_400],
      ["voice", " On it.", 2_000, 2_300],
      // The person's last words arrive after the voice has started.
      ["user", " tests", 1_400, 1_800],
    ]);
    expect(lines.map((line) => line.text)).toEqual([" Run the tests", " On it."]);
  });

  it("starts a new line after a pause, in timeline order", () => {
    const lines = build([
      ["voice", " One.", 1_000, 1_200],
      ["voice", " Two.", 5_000, 5_200],
      ["user", " Hm", 3_000, 3_100],
    ]);
    expect(lines.map((line) => line.text)).toEqual([" One.", " Hm", " Two."]);
  });

  it("ignores empty fragments", () => {
    const lines = build([["user", "", 0, 10]]);
    expect(lines).toEqual([]);
  });
});

describe("liveCaptions", () => {
  it("keeps the last few lines and cuts a long line to its newest words", () => {
    const long = ` ${"word ".repeat(60)}end`;
    const lines = build([
      ["user", " first", 0, 100],
      ["voice", " second", 2_000, 2_100],
      ["user", " third", 4_000, 4_100],
      ["voice", long, 6_000, 6_100],
    ]);
    const captions = liveCaptions(lines, 3);
    expect(captions.map((caption) => caption.speaker)).toEqual(["voice", "user", "voice"]);
    expect(captions[0]?.text).toBe("second");
    expect(captions[2]?.text.startsWith("…")).toBe(true);
    expect(captions[2]?.text.endsWith("word end")).toBe(true);
    expect(captions[2]!.text.length).toBeLessThanOrEqual(161);
  });
});

describe("savedVoiceTranscript", () => {
  it("tidies lines and stamps them with their time into the session", () => {
    const transcript = savedVoiceTranscript({
      lines: build([
        ["user", "  Ship   it? ", 1_250.6, 1_900],
        ["voice", " ", 2_000, 2_100],
        ["voice", " Sent.", 64_000, 64_400],
      ]),
      startedAtMs: Date.UTC(2026, 11, 6, 15, 0, 0),
      durationMs: 70_000.4,
    });
    expect(transcript).toEqual({
      startedAt: "2026-12-06T15:00:00.000Z",
      durationMs: 70_000,
      lines: [
        { speaker: "user", text: "Ship it?", atMs: 1_251 },
        { speaker: "voice", text: "Sent.", atMs: 64_000 },
      ],
    });
  });

  it("is null when nothing was said", () => {
    expect(savedVoiceTranscript({ lines: [], startedAtMs: 0, durationMs: 1_000 })).toBeNull();
  });
});

describe("formatTranscriptOffset", () => {
  it("formats minutes and seconds", () => {
    expect(formatTranscriptOffset(0)).toBe("0:00");
    expect(formatTranscriptOffset(64_999)).toBe("1:04");
    expect(formatTranscriptOffset(600_000)).toBe("10:00");
  });
});
