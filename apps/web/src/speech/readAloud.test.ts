import { afterEach, expect, it, vi } from "vite-plus/test";

import {
  claimReading,
  currentReadingKey,
  readAloud,
  stopReading,
  toggleReadingPause,
} from "./readAloud";

const speech = vi.hoisted(() => ({
  plays: [] as Array<{ text: string; onEnd: () => void; stopped: boolean }>,
}));

vi.mock("./voiceConversation", () => ({
  speakText: (text: string, onEnd: () => void) => {
    const play = { text, onEnd, stopped: false };
    speech.plays.push(play);
    return () => {
      play.stopped = true;
    };
  },
}));

afterEach(() => {
  stopReading();
  speech.plays.length = 0;
});

it("plays one reading at a time", () => {
  readAloud("a", "First reply.");
  readAloud("b", "Second reply.");

  expect(speech.plays.map((play) => play.stopped)).toEqual([true, false]);
  expect(currentReadingKey()).toBe("b");
});

it("stops the current reading and reports whether anything was reading", () => {
  readAloud("a", "First reply.");

  expect(stopReading()).toBe(true);
  expect(speech.plays[0]?.stopped).toBe(true);
  expect(currentReadingKey()).toBeNull();
  expect(stopReading()).toBe(false);
});

it("clears the reading when it finishes on its own", () => {
  readAloud("a", "First reply.");
  speech.plays[0]?.onEnd();

  expect(currentReadingKey()).toBeNull();
});

it("ignores a stopped reading's late end", () => {
  readAloud("a", "First reply.");
  readAloud("b", "Second reply.");
  speech.plays[0]?.onEnd();

  expect(currentReadingKey()).toBe("b");
});

it("tells each claimant why it was stopped", () => {
  const reasons: string[] = [];
  claimReading("voice", (reason) => reasons.push(`voice:${reason}`));
  claimReading("button", (reason) => reasons.push(`button:${reason}`));
  stopReading();

  expect(reasons).toEqual(["voice:replaced", "button:stopped"]);
});

it("does not let a released reading clear the one that replaced it", () => {
  const release = claimReading("voice", () => {});
  claimReading("button", () => {});
  release();

  expect(currentReadingKey()).toBe("button");
});

it("resumes the same reading and releases it after a pause", () => {
  const pause = vi.fn();
  const release = claimReading("invoice", vi.fn(), pause);
  toggleReadingPause("other reply");
  toggleReadingPause("invoice");
  toggleReadingPause("invoice");
  expect(pause.mock.calls).toEqual([[true], [false]]);
  release();
  expect(currentReadingKey()).toBeNull();
});
