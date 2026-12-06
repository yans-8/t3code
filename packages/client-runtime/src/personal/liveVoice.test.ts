import { ProviderInstanceId, type VoiceLiveSession } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  LIVE_VOICE_OFF,
  type LiveVoiceEvent,
  type LiveVoiceState,
  agentReplyCommentary,
  estimateLiveVoiceCostUsd,
  formatLiveVoiceCost,
  liveVoiceAutoStop,
  liveVoiceStatus,
  nextReadingSpeed,
  reduceLiveVoice,
  replyCommentaryEvent,
  takeRequestText,
} from "./liveVoice.ts";

const SESSION: Omit<VoiceLiveSession, "answerSdp"> = {
  sessionId: "live_1",
  model: "gpt-live-1.1",
  billedTo: {
    providerInstanceId: ProviderInstanceId.make("opencode_sonam"),
    displayName: "Sonam OpenCode API",
  },
  pricing: { activeUsdPerMinute: 0.05, standbyUsdPerMinute: 0.02 },
  limits: { maxSessionSeconds: 900, idleStopSeconds: 120 },
};

const run = (events: ReadonlyArray<LiveVoiceEvent>, from: LiveVoiceState = LIVE_VOICE_OFF) =>
  events.reduce(reduceLiveVoice, from);

const live = (nowMs = 1_000) =>
  run([
    { type: "start", nowMs: nowMs - 500 },
    { type: "connected", nowMs, session: SESSION },
  ]);

const heard = (text: string, startMs: number, endMs: number, nowMs: number): LiveVoiceEvent => ({
  type: "server",
  nowMs,
  event: { type: "session.input_transcript.delta", delta: text, start_ms: startMs, end_ms: endMs },
});

describe("live voice state machine", () => {
  it("goes connecting, listening, speaking, agent working, then listening again", () => {
    let state = run([{ type: "start", nowMs: 0 }]);
    expect(liveVoiceStatus(state, 0)).toBe("connecting");

    state = reduceLiveVoice(state, { type: "connected", nowMs: 100, session: SESSION });
    expect(liveVoiceStatus(state, 100)).toBe("listening");

    state = reduceLiveVoice(state, {
      type: "server",
      nowMs: 200,
      event: { type: "session.output_transcript.delta", delta: " Sure", start_ms: 0 },
    });
    expect(liveVoiceStatus(state, 300)).toBe("speaking");
    // Speech ends shortly after the last caption, as when the person interrupts.
    expect(liveVoiceStatus(state, 2_000)).toBe("listening");

    state = reduceLiveVoice(state, {
      type: "server",
      nowMs: 2_100,
      event: {
        type: "session.delegation.created",
        delegation: { id: "item_1", type: "delegation", target: "client" },
      },
    });
    expect(state.awaitingRequest).toBe("item_1");
    expect(liveVoiceStatus(state, 2_100)).toBe("agent-working");

    state = run(
      [
        { type: "request-sent", nowMs: 2_500, delegationId: "item_1", sentUntilMs: 4_800 },
        { type: "agent-busy", nowMs: 2_600, busy: true },
      ],
      state,
    );
    expect(state.awaitingRequest).toBeNull();
    expect(state.answering).toBe("item_1");
    expect(liveVoiceStatus(state, 3_000)).toBe("agent-working");

    state = run(
      [
        { type: "agent-busy", nowMs: 9_000, busy: false },
        { type: "reply-told", nowMs: 9_000 },
      ],
      state,
    );
    expect(state.answering).toBeNull();
    expect(liveVoiceStatus(state, 9_100)).toBe("listening");
  });

  it("ends on stop and session.closed, keeping the final usage", () => {
    let state = run([{ type: "stop" }], live());
    expect(state.phase).toBe("ending");
    state = reduceLiveVoice(state, {
      type: "server",
      nowMs: 5_000,
      event: { type: "session.closed", reason: "close_requested", usage: { seconds: 75 } },
    });
    expect(state.phase).toBe("off");
    expect(state.usage).toEqual({ seconds: 75, activeSeconds: null, pausedSeconds: null });
  });

  it("stays failed with its message, and ignores events after", () => {
    const state = run(
      [
        { type: "failed", message: "The voice connection dropped." },
        heard(" late", 0, 200, 9_000),
        { type: "closed" },
      ],
      live(),
    );
    expect(state.phase).toBe("failed");
    expect(state.error).toBe("The voice connection dropped.");
    expect(state.heard).toEqual([]);
  });

  it("tracks mute from the server's acknowledgements", () => {
    let state = reduceLiveVoice(live(), {
      type: "server",
      nowMs: 1_100,
      event: { type: "session.input_audio.muted", client_event_id: "t3_mute_1" },
    });
    expect(state.muted).toBe(true);
    state = reduceLiveVoice(state, {
      type: "server",
      nowMs: 1_200,
      event: { type: "session.input_audio.unmuted" },
    });
    expect(state.muted).toBe(false);
  });

  it("stops at the length cap, and on idle only when nothing is pending", () => {
    const state = live(0);
    expect(liveVoiceAutoStop(state, 60_000)).toBeNull();
    expect(liveVoiceAutoStop(state, 120_000)).toBe("idle");
    const waiting = reduceLiveVoice(state, { type: "agent-busy", nowMs: 0, busy: true });
    expect(liveVoiceAutoStop(waiting, 600_000)).toBeNull();
    expect(liveVoiceAutoStop(waiting, 900_000)).toBe("max-length");
    const talking = reduceLiveVoice(state, heard(" hi", 0, 100, 100_000));
    expect(liveVoiceAutoStop(talking, 150_000)).toBeNull();
  });
});

describe("live voice standby", () => {
  const paused: LiveVoiceEvent = {
    type: "server",
    nowMs: 20_000,
    event: { type: "session.paused" },
  };

  it("shows standby after GPT-Live pauses, and listening once speech resumes it", () => {
    let state = run([paused], live(0));
    expect(state.standby).toBe(true);
    expect(liveVoiceStatus(state, 21_000)).toBe("standby");
    state = reduceLiveVoice(state, {
      type: "server",
      nowMs: 30_000,
      event: { type: "session.resumed" },
    });
    expect(liveVoiceStatus(state, 31_000)).toBe("listening");
    // Input captions also mean it is awake, even if the resume event is missed.
    state = run([paused, heard(" hey", 40_000, 40_300, 40_400)], state);
    expect(state.standby).toBe(false);
  });

  it("never hangs up for silence while a request waits on the agent, even in standby", () => {
    const waiting = run(
      [
        { type: "request-sent", nowMs: 5_000, delegationId: "del_1", sentUntilMs: 4_000 },
        { type: "agent-busy", nowMs: 5_000, busy: true },
        paused,
      ],
      live(0),
    );
    expect(liveVoiceStatus(waiting, 30_000)).toBe("agent-working");
    expect(liveVoiceAutoStop(waiting, 600_000)).toBeNull();
    expect(liveVoiceAutoStop(waiting, 900_000)).toBe("max-length");
  });

  it("counts a reply read aloud in standby as speech, and as pending until it ends", () => {
    let state = run([paused, { type: "reading-aloud", nowMs: 25_000, reading: true }], live(0));
    expect(liveVoiceStatus(state, 26_000)).toBe("speaking");
    expect(liveVoiceAutoStop(state, 400_000)).toBeNull();
    state = reduceLiveVoice(state, { type: "reading-aloud", nowMs: 50_000, reading: false });
    expect(liveVoiceStatus(state, 51_000)).toBe("standby");
    expect(liveVoiceAutoStop(state, 50_000 + 119_000)).toBeNull();
    expect(liveVoiceAutoStop(state, 50_000 + 120_000)).toBe("idle");
  });

  it("tells the voice not to repeat a reply already read aloud", () => {
    const event = replyCommentaryEvent({
      eventId: "t3_reply_1",
      delegationId: "del_1",
      replyMarkdown: "Build passed.",
      readAloud: true,
    });
    expect(event.type).toBe("session.commentary.append");
    if (event.type !== "session.commentary.append") return;
    expect(event.content).toContain("already heard it read aloud");
    expect(event.content).toContain("Build passed.");
  });

  it("steps the read-aloud speed up and wraps", () => {
    expect(nextReadingSpeed(1)).toBe(1.25);
    expect(nextReadingSpeed(1.1)).toBe(1.25);
    expect(nextReadingSpeed(2)).toBe(2.5);
    expect(nextReadingSpeed(2.5)).toBe(1);
  });
});

describe("takeRequestText", () => {
  it("joins what was said since the last request, as the real session captioned it", () => {
    const state = run(
      [
        heard(" Hey", 600, 800, 1),
        heard(", can you", 1400, 1600, 2),
        heard(" ask the agent to check whether the branch build passed", 1800, 4800, 3),
      ],
      live(),
    );
    expect(takeRequestText(state)).toEqual({
      text: "Hey, can you ask the agent to check whether the branch build passed",
      sentUntilMs: 4800,
    });
    const after = run(
      [
        { type: "request-sent", nowMs: 4, delegationId: "item_1", sentUntilMs: 4800 },
        heard(" Actually, the other branch", 9000, 10500, 5),
      ],
      state,
    );
    expect(takeRequestText(after).text).toBe("Actually, the other branch");
  });
});

describe("reply injection", () => {
  it("tells the agent's reply under the delegation it answers, without code or tables", () => {
    const reply = [
      "The build passed and I pushed the branch.",
      "",
      "```bash",
      "git push fork feat/duplex-voice",
      "```",
      "",
      "| Check | Result |",
      "| --- | --- |",
      "| typecheck | pass |",
      "",
      "One thing for you: **merge now or wait** for the iPhone port?",
    ].join("\n");
    const event = replyCommentaryEvent({
      eventId: "t3_reply_3",
      delegationId: "item_1",
      replyMarkdown: reply,
    });
    expect(event).toMatchObject({
      type: "session.commentary.append",
      event_id: "t3_reply_3",
      delegation_id: "item_1",
    });
    const content = "content" in event ? event.content : "";
    expect(content).toContain("The build passed and I pushed the branch.");
    expect(content).toContain("merge now or wait for the iPhone port?");
    expect(content).not.toContain("git push");
    expect(content).not.toContain("typecheck");
    expect(content).not.toContain("**");
  });

  it("replaces paths and links instead of having them read aloud", () => {
    const content = agentReplyCommentary(
      "The project folder has 0 files. It's /private/tmp/claude-501/scratchpad/voiceproj, and it's empty. See https://example.com/a/b.",
    );
    expect(content).toContain("It's (path in the thread), and it's empty.");
    expect(content).not.toContain("/private");
    expect(content).not.toContain("example.com");
  });

  it("cuts a long reply at a sentence and says the rest is in the thread", () => {
    const long = Array.from({ length: 80 }, (_, i) => `Sentence number ${i} is here.`).join(" ");
    const content = agentReplyCommentary(long);
    expect(content.length).toBeLessThan(1_750);
    expect(content).toMatch(/is here\. \(The reply continues in the thread\.\)$/u);
  });
});

describe("estimateLiveVoiceCostUsd", () => {
  const pricing = SESSION.pricing;

  it("prices billed seconds at the active rate (the measured 75 s test session)", () => {
    const usd = estimateLiveVoiceCostUsd({
      usage: { seconds: 75, activeSeconds: null, pausedSeconds: null },
      pricing,
      liveSeconds: 70,
    });
    expect(usd).toBeCloseTo(0.0625, 6);
    expect(formatLiveVoiceCost(usd)).toBe("$0.063");
  });

  it("prices standby seconds at the standby rate", () => {
    const usd = estimateLiveVoiceCostUsd({
      usage: { seconds: 120, activeSeconds: 60, pausedSeconds: 60 },
      pricing,
      liveSeconds: 120,
    });
    expect(usd).toBeCloseTo(0.05 + 0.02, 6);
  });

  it("counts at least the 15 seconds billed at start before usage arrives", () => {
    expect(estimateLiveVoiceCostUsd({ usage: null, pricing, liveSeconds: 3 })).toBeCloseTo(
      0.0125,
      6,
    );
    expect(estimateLiveVoiceCostUsd({ usage: null, pricing, liveSeconds: 60 })).toBeCloseTo(
      0.05,
      6,
    );
  });
});

describe("live voice transcript", () => {
  it("keeps both sides as lines for the captions and the saved transcript", () => {
    const spoke = (
      text: string,
      startMs: number,
      endMs: number,
      nowMs: number,
    ): LiveVoiceEvent => ({
      type: "server",
      nowMs,
      event: {
        type: "session.output_transcript.delta",
        delta: text,
        start_ms: startMs,
        end_ms: endMs,
      },
    });
    const state = run(
      [
        heard(" Is the build", 1_000, 1_400, 1_500),
        heard(" green?", 1_400, 1_800, 1_900),
        spoke(" Checking.", 2_200, 2_600, 2_700),
        heard(" Thanks", 6_000, 6_300, 6_400),
      ],
      live(),
    );
    expect(state.transcript.map((line) => [line.speaker, line.text])).toEqual([
      ["user", " Is the build green?"],
      ["voice", " Checking."],
      ["user", " Thanks"],
    ]);
    // The agent request still reads only what the person said.
    expect(takeRequestText(state).text).toBe("Is the build green? Thanks");
  });

  it("starts each session with an empty transcript", () => {
    const ended = run([heard(" hello", 0, 200, 300), { type: "closed" }], live());
    expect(ended.transcript).toHaveLength(1);
    expect(run([{ type: "start", nowMs: 5_000 }], ended).transcript).toEqual([]);
  });
});
