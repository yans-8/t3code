import { describe, expect, it } from "vite-plus/test";

import {
  awaitsReplyGrace,
  createTurnDetector,
  sampleTurn,
  spokenReplyText,
  stepVoiceConversation,
  VOICE_CONVERSATION_OFF,
  VOICE_END_OF_SPEECH_MS,
  VOICE_TRANSCRIPT_SETTLED_MS,
  type TurnDetector,
  type VoiceConversationEvent,
  type VoiceConversationState,
} from "./voiceConversation";

function run(events: ReadonlyArray<VoiceConversationEvent>, from = VOICE_CONVERSATION_OFF) {
  let state: VoiceConversationState = from;
  const effects: string[] = [];
  for (const event of events) {
    const step = stepVoiceConversation(state, event);
    state = step.state;
    effects.push(...step.effects);
  }
  return { state, effects };
}

describe("stepVoiceConversation", () => {
  it("runs a full turn: listen, send on silence, wait, speak the new reply, listen again", () => {
    const { state, effects } = run([
      { type: "start", busy: false, latestReplyId: "r1" },
      { type: "endOfTurn", latestReplyId: "r1" },
      { type: "sendSettled", outcome: "sent", busy: false, latestReplyId: "r1" },
      { type: "agent", busy: true, latestReplyId: "r1" },
      { type: "agent", busy: false, latestReplyId: "r2" },
      { type: "speechEnded" },
    ]);
    expect(effects).toEqual(["listen", "send", "speak", "listen"]);
    expect(state.status).toBe("listening");
  });

  it("does not read the reply that was already there when the turn was sent", () => {
    const { state, effects } = run([
      { type: "start", busy: false, latestReplyId: "r1" },
      { type: "endOfTurn", latestReplyId: "r1" },
      { type: "sendSettled", outcome: "sent", busy: false, latestReplyId: "r1" },
      { type: "agent", busy: true, latestReplyId: "r1" },
      { type: "agent", busy: false, latestReplyId: "r1" },
    ]);
    expect(effects).toEqual(["listen", "send"]);
    expect(state).toMatchObject({ status: "waiting", sawBusy: true, replyBaseline: "r1" });
    expect(awaitsReplyGrace(state, false, "r1")).toBe(true);
    expect(
      stepVoiceConversation(state, { type: "replyGraceElapsed", latestReplyId: "r1" }),
    ).toEqual({
      state: { status: "listening", replyBaseline: null, sawBusy: false },
      effects: ["listen"],
    });
  });

  it("waits for a reply the agent has not started yet without timing out", () => {
    const { state } = run([
      { type: "start", busy: false, latestReplyId: null },
      { type: "endOfTurn", latestReplyId: null },
      { type: "sendSettled", outcome: "sent", busy: false, latestReplyId: null },
      { type: "agent", busy: false, latestReplyId: null },
    ]);
    expect(state.status).toBe("waiting");
    expect(awaitsReplyGrace(state, false, null)).toBe(false);
  });

  it("keeps waiting while a finished message arrives mid-run, then speaks once the run settles", () => {
    const { state, effects } = run([
      { type: "start", busy: false, latestReplyId: "r1" },
      { type: "endOfTurn", latestReplyId: "r1" },
      { type: "agent", busy: true, latestReplyId: "r1" },
      { type: "sendSettled", outcome: "sent", busy: true, latestReplyId: "r1" },
      { type: "agent", busy: true, latestReplyId: "r2" },
    ]);
    expect(state).toMatchObject({ status: "waiting", sawBusy: true });
    expect(effects).toEqual(["listen", "send"]);
    const settled = stepVoiceConversation(state, {
      type: "agent",
      busy: false,
      latestReplyId: "r3",
    });
    expect(settled.state).toMatchObject({ status: "speaking", replyBaseline: "r3" });
    expect(settled.effects).toEqual(["speak"]);
  });

  it("speaks a reply that finished before the send settled", () => {
    const { state, effects } = run([
      { type: "start", busy: false, latestReplyId: "r1" },
      { type: "endOfTurn", latestReplyId: "r1" },
      { type: "agent", busy: true, latestReplyId: "r1" },
      { type: "agent", busy: false, latestReplyId: "r2" },
      { type: "sendSettled", outcome: "sent", busy: false, latestReplyId: "r2" },
    ]);
    expect(effects).toEqual(["listen", "send", "speak"]);
    expect(state).toMatchObject({ status: "speaking", replyBaseline: "r2" });
  });

  it("started while the agent works, reads its reply when it finishes", () => {
    const { state, effects } = run([
      { type: "start", busy: true, latestReplyId: "r1" },
      { type: "agent", busy: false, latestReplyId: "r2" },
    ]);
    expect(effects).toEqual(["speak"]);
    expect(state.status).toBe("speaking");
  });

  it("listens again when nothing was heard, and stops when the send is refused", () => {
    const sending = run([
      { type: "start", busy: false, latestReplyId: null },
      { type: "endOfTurn", latestReplyId: null },
    ]).state;
    expect(
      stepVoiceConversation(sending, {
        type: "sendSettled",
        outcome: "empty",
        busy: false,
        latestReplyId: null,
      }),
    ).toEqual({
      state: { status: "listening", replyBaseline: null, sawBusy: false },
      effects: ["listen"],
    });
    expect(
      stepVoiceConversation(sending, {
        type: "sendSettled",
        outcome: "failed",
        busy: false,
        latestReplyId: null,
      }),
    ).toEqual({
      state: VOICE_CONVERSATION_OFF,
      effects: [],
    });
  });

  it("stops when dictation ends on its own while listening", () => {
    const { state } = run([
      { type: "start", busy: false, latestReplyId: null },
      { type: "dictationEnded" },
    ]);
    expect(state).toBe(VOICE_CONVERSATION_OFF);
  });

  it("ignores the end of dictation it asked for while sending", () => {
    const { state } = run([
      { type: "start", busy: false, latestReplyId: null },
      { type: "endOfTurn", latestReplyId: null },
      { type: "dictationEnded" },
    ]);
    expect(state.status).toBe("sending");
  });

  it("one stop cancels whatever is running", () => {
    const listening = run([{ type: "start", busy: false, latestReplyId: null }]).state;
    expect(stepVoiceConversation(listening, { type: "stop" })).toEqual({
      state: VOICE_CONVERSATION_OFF,
      effects: ["cancelDictation"],
    });
    const speaking: VoiceConversationState = {
      status: "speaking",
      replyBaseline: "r2",
      sawBusy: false,
    };
    expect(stepVoiceConversation(speaking, { type: "stop" })).toEqual({
      state: VOICE_CONVERSATION_OFF,
      effects: ["stopSpeaking"],
    });
    const waiting: VoiceConversationState = {
      status: "waiting",
      replyBaseline: null,
      sawBusy: true,
    };
    expect(stepVoiceConversation(waiting, { type: "stop" }).effects).toEqual([]);
  });

  it("ignores late callbacks once stopped", () => {
    for (const event of [
      { type: "speechEnded" },
      { type: "sendSettled", outcome: "sent", busy: false, latestReplyId: "r1" },
      { type: "agent", busy: false, latestReplyId: "r9" },
      { type: "endOfTurn", latestReplyId: null },
    ] satisfies VoiceConversationEvent[]) {
      expect(stepVoiceConversation(VOICE_CONVERSATION_OFF, event)).toEqual({
        state: VOICE_CONVERSATION_OFF,
        effects: [],
      });
    }
  });

  it("stops speaking when the agent starts another turn and reads that one next", () => {
    const speaking: VoiceConversationState = {
      status: "speaking",
      replyBaseline: "r2",
      sawBusy: false,
    };
    const step = stepVoiceConversation(speaking, {
      type: "agent",
      busy: true,
      latestReplyId: "r2",
    });
    expect(step).toEqual({
      state: { status: "waiting", replyBaseline: "r2", sawBusy: true },
      effects: ["stopSpeaking"],
    });
    // The interrupted reading reports its end afterwards; the loop keeps waiting.
    expect(stepVoiceConversation(step.state, { type: "speechEnded" }).state).toBe(step.state);
  });
});

describe("sampleTurn", () => {
  const feed = (samples: ReadonlyArray<{ at: number; level: number; transcript?: string }>) => {
    let detector: TurnDetector = createTurnDetector(0);
    const ended: number[] = [];
    for (const sample of samples) {
      const result = sampleTurn(detector, { transcript: "", ...sample });
      detector = result.detector;
      if (result.ended) ended.push(sample.at);
    }
    return ended;
  };

  it("never ends a turn before the person speaks", () => {
    const quiet = Array.from({ length: 100 }, (_, index) => ({ at: index * 80, level: 0.02 }));
    expect(feed(quiet)).toEqual([]);
  });

  it("ends the turn after a pause following speech", () => {
    const ended = feed([
      { at: 0, level: 0.4 },
      { at: 80, level: 0.3 },
      { at: 160, level: 0.03 },
      { at: VOICE_END_OF_SPEECH_MS, level: 0.03 },
      { at: 80 + VOICE_END_OF_SPEECH_MS, level: 0.03 },
    ]);
    expect(ended).toEqual([80 + VOICE_END_OF_SPEECH_MS]);
  });

  it("keeps the turn open while live words keep arriving at a low level", () => {
    const samples = Array.from({ length: 40 }, (_, index) => ({
      at: index * 80,
      level: 0.03,
      transcript: "word ".repeat(index + 1),
    }));
    expect(feed(samples)).toEqual([]);
  });

  it("ends on settled words even when room noise holds the level between thresholds", () => {
    const samples = Array.from({ length: 50 }, (_, index) => ({
      at: index * 80,
      level: 0.1,
      transcript: "turn the lights off",
    }));
    const ended = feed(samples);
    expect(ended[0]).toBe(Math.ceil(VOICE_TRANSCRIPT_SETTLED_MS / 80) * 80);
  });
});

describe("spokenReplyText", () => {
  it("reads short replies whole", () => {
    expect(spokenReplyText("  Done. The tests pass. ", "More in the thread.")).toBe(
      "Done. The tests pass.",
    );
  });

  it("cuts long replies at a sentence and says the rest is in the thread", () => {
    const sentence = "This sentence is exactly fifty characters long ok. ";
    const spoken = spokenReplyText(sentence.repeat(40), "More in the thread.");
    expect(spoken.endsWith("ok. More in the thread.")).toBe(true);
    expect(spoken.length).toBeLessThanOrEqual(1_200 + " More in the thread.".length);
  });
});
