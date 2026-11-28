import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import {
  DEFAULT_RECORDINGS_FOLLOW_UP_PROMPT,
  fillRecordingFollowUpPrompt,
  RECORDING_ID_MAX_LENGTH,
  recordingIdFromTag,
  recordingIdOfThread,
  recordingThreadTag,
} from "./recordings.ts";
import { ThreadTag } from "./threadTags.ts";

const isThreadTag = Schema.is(ThreadTag);

const recording = {
  title: "Kickoff with Acme",
  recordedAt: "2026-11-27T15:00:00.000Z",
  source: "remi",
  people: ["Xun", "Dana"],
  transcriptPath: "/Users/me/Remi/kickoff.txt",
};

describe("fillRecordingFollowUpPrompt", () => {
  it("fills every placeholder of the default prompt", () => {
    expect(fillRecordingFollowUpPrompt(DEFAULT_RECORDINGS_FOLLOW_UP_PROMPT, recording)).toBe(
      "Draft the follow-up for this recording.\nTitle: Kickoff with Acme\nWhen: 2026-11-27T15:00:00.000Z\nPeople: Xun, Dana\nTranscript file: /Users/me/Remi/kickoff.txt",
    );
  });

  it("names missing people and transcripts, and leaves unknown braces alone", () => {
    expect(
      fillRecordingFollowUpPrompt("{people} / {transcriptPath} / {source} / {unknown} / {title}", {
        ...recording,
        people: [],
        transcriptPath: null,
        title: "Has {people} inside",
      }),
    ).toBe("unknown / none / remi / {unknown} / Has {people} inside");
  });

  it("falls back to the default prompt when the template is blank", () => {
    expect(fillRecordingFollowUpPrompt("  ", recording)).toContain("Title: Kickoff with Acme");
  });
});

describe("recording thread tags", () => {
  it("round-trips the id and fits the thread tag rule at the maximum length", () => {
    const id = "r".repeat(RECORDING_ID_MAX_LENGTH);
    expect(isThreadTag(recordingThreadTag(id))).toBe(true);
    expect(recordingIdFromTag(recordingThreadTag(id))).toBe(id);
    expect(recordingIdFromTag("folder:abc")).toBeNull();
    expect(recordingIdFromTag("recording:")).toBeNull();
    expect(recordingIdOfThread({ tags: ["folder:x", "recording:r1"] })).toBe("r1");
    expect(recordingIdOfThread({})).toBeNull();
  });
});
