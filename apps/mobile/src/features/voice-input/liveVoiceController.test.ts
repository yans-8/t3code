import { ProviderInstanceId, VoiceLiveError, type VoiceLiveSession } from "@t3tools/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import type { LiveVoiceConnection, LiveVoiceConnectionEvents } from "./liveVoiceConnection";
import {
  LiveVoiceController,
  liveVoiceThreadContext,
  voiceLiveFailureReason,
  type LiveVoiceControllerDeps,
} from "./liveVoiceController";

const SESSION: VoiceLiveSession = {
  sessionId: "live_1",
  answerSdp: "v=0 answer",
  model: "gpt-live-1.1",
  billedTo: {
    providerInstanceId: ProviderInstanceId.make("opencode_sonam"),
    displayName: "Sonam OpenCode API",
  },
  pricing: { activeUsdPerMinute: 0.05, standbyUsdPerMinute: 0.02 },
  limits: { maxSessionSeconds: 900, idleStopSeconds: 120 },
};

function setup(overrides: Partial<LiveVoiceControllerDeps> = {}) {
  let events: LiveVoiceConnectionEvents | null = null;
  const sent: unknown[] = [];
  const connection = {
    offerSdp: "v=0 offer",
    acceptAnswer: vi.fn(async () => {}),
    isOpen: vi.fn(() => true),
    send: vi.fn((data: string) => void sent.push(JSON.parse(data))),
    setMicrophoneEnabled: vi.fn(),
    close: vi.fn(),
  } satisfies LiveVoiceConnection;
  const released = vi.fn();
  const stopReading = vi.fn();
  let audioLost: (() => void) | null = null;
  let reply: { id: string; text: string } | null = { id: "r0", text: "Earlier reply." };
  const deps: LiveVoiceControllerDeps = {
    startSession: vi.fn(async () => SESSION),
    sendToAgent: vi.fn(async () => true),
    readLatestReply: () => reply,
    openConnection: vi.fn(async (next) => {
      events = next;
      return connection;
    }),
    acquireAudio: (onLost) => {
      audioLost = onLost;
      return released;
    },
    saveTranscript: vi.fn(),
    readReplyAloud: vi.fn(() => stopReading),
    ...overrides,
  };
  const controller = new LiveVoiceController(deps);
  return {
    controller,
    deps,
    connection,
    sent,
    released,
    stopReading,
    setReply: (next: typeof reply) => {
      reply = next;
    },
    server: (event: unknown) => events?.onMessage(JSON.stringify(event)),
    open: () => events?.onOpen(),
    failConnection: () => events?.onFailed(),
    loseAudio: () => audioLost?.(),
  };
}

async function goLive(harness: ReturnType<typeof setup>) {
  await harness.controller.start("Thread title: Build");
  harness.open();
}

describe("LiveVoiceController", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("relays the offer through the host and goes live when the event channel opens", async () => {
    const harness = setup();
    await harness.controller.start("Thread title: Build");
    expect(harness.deps.startSession).toHaveBeenCalledWith({
      offerSdp: "v=0 offer",
      context: "Thread title: Build",
    });
    expect(harness.connection.acceptAnswer).toHaveBeenCalledWith("v=0 answer");
    expect(harness.controller.getSnapshot().state.phase).toBe("connecting");
    harness.open();
    const { state } = harness.controller.getSnapshot();
    expect(state.phase).toBe("live");
    expect(state.session?.billedTo.displayName).toBe("Sonam OpenCode API");
    expect(state.session).not.toHaveProperty("answerSdp");
  });

  it("posts the spoken request to the thread when the voice delegates", async () => {
    const harness = setup();
    await goLive(harness);
    harness.server({
      type: "session.input_transcript.delta",
      delta: " Check whether the build passed",
      start_ms: 100,
      end_ms: 1800,
    });
    harness.server({ type: "session.delegation.created", delegation: { id: "item_1" } });
    await vi.advanceTimersByTimeAsync(400);
    expect(harness.deps.sendToAgent).toHaveBeenCalledWith("Voice: Check whether the build passed");
    expect(harness.sent).toContainEqual(
      expect.objectContaining({ type: "session.thinking.append", delegation_id: "item_1" }),
    );
    expect(harness.controller.getSnapshot().state.answering).toBe("item_1");
  });

  it("tells the voice when the composer could not send", async () => {
    const harness = setup({ sendToAgent: vi.fn(async () => false) });
    await goLive(harness);
    harness.server({
      type: "session.input_transcript.delta",
      delta: " Ship it",
      start_ms: 0,
      end_ms: 500,
    });
    harness.server({ type: "session.delegation.created", delegation: { id: "item_2" } });
    await vi.advanceTimersByTimeAsync(400);
    expect(harness.sent).toContainEqual(
      expect.objectContaining({ type: "session.commentary.append", delegation_id: "item_2" }),
    );
    expect(harness.controller.getSnapshot().state.awaitingRequest).toBeNull();
  });

  it("tells a finished run's new reply once, without code", async () => {
    const harness = setup();
    await goLive(harness);
    harness.controller.setAgentBusy(true);
    harness.setReply({ id: "r1", text: "Done.\n\n```sh\nrm -rf build\n```" });
    harness.controller.setAgentBusy(false);
    harness.controller.setAgentBusy(true);
    harness.controller.setAgentBusy(false);
    const told = harness.sent.filter(
      (event) => (event as { type: string }).type === "session.commentary.append",
    );
    expect(told).toHaveLength(1);
    expect((told[0] as { content: string }).content).toContain("Done.");
    expect((told[0] as { content: string }).content).not.toContain("rm -rf");
  });

  it("does not retell the reply that was there before the session started", async () => {
    const harness = setup();
    await goLive(harness);
    harness.controller.setAgentBusy(true);
    harness.controller.setAgentBusy(false);
    expect(harness.sent).toEqual([]);
  });

  it("reads a reply that lands in standby aloud, and stops it the moment Yan speaks", async () => {
    const harness = setup();
    await goLive(harness);
    harness.controller.setAgentBusy(true);
    harness.server({ type: "session.paused" });
    harness.setReply({ id: "r1", text: "The build passed." });
    harness.controller.setAgentBusy(false);
    expect(harness.deps.readReplyAloud).toHaveBeenCalledWith(
      "The build passed.",
      expect.any(Function),
    );
    expect(harness.controller.getSnapshot().state.readingAloud).toBe(true);
    const told = harness.sent.find(
      (event) => (event as { type: string }).type === "session.commentary.append",
    ) as { content: string } | undefined;
    expect(told?.content).toContain("already heard it read aloud");
    harness.server({ type: "session.resumed" });
    expect(harness.stopReading).toHaveBeenCalledOnce();
    expect(harness.controller.getSnapshot().state.readingAloud).toBe(false);
  });

  it("lets the live voice tell a reply when it is awake, without reading it aloud", async () => {
    const harness = setup();
    await goLive(harness);
    harness.controller.setAgentBusy(true);
    harness.setReply({ id: "r1", text: "Done." });
    harness.controller.setAgentBusy(false);
    expect(harness.deps.readReplyAloud).not.toHaveBeenCalled();
  });

  it("saves both sides of the conversation once when the session ends", async () => {
    const harness = setup();
    await goLive(harness);
    harness.server({
      type: "session.input_transcript.delta",
      delta: " Is it green?",
      start_ms: 1_000,
      end_ms: 1_600,
    });
    harness.server({
      type: "session.output_transcript.delta",
      delta: " Yes.",
      start_ms: 2_000,
      end_ms: 2_300,
    });
    harness.controller.stop();
    harness.server({ type: "session.closed", usage: { seconds: 30 } });
    expect(harness.deps.saveTranscript).toHaveBeenCalledOnce();
    expect(harness.deps.saveTranscript).toHaveBeenCalledWith(
      "live_1",
      expect.objectContaining({
        lines: [
          { speaker: "user", text: "Is it green?", atMs: 1_000 },
          { speaker: "voice", text: "Yes.", atMs: 2_000 },
        ],
      }),
    );
  });

  it("mutes the microphone track and tells GPT-Live", async () => {
    const harness = setup();
    await goLive(harness);
    harness.controller.setMuted(true);
    expect(harness.connection.setMicrophoneEnabled).toHaveBeenCalledWith(false);
    expect(harness.sent).toContainEqual(
      expect.objectContaining({ type: "session.input_audio.mute" }),
    );
    expect(harness.controller.getSnapshot().state.muted).toBe(true);
  });

  it("asks OpenAI to close, then hangs up and releases the audio session", async () => {
    const harness = setup();
    await goLive(harness);
    harness.controller.stop();
    expect(harness.sent).toContainEqual(expect.objectContaining({ type: "session.close" }));
    expect(harness.connection.close).not.toHaveBeenCalled();
    harness.server({ type: "session.closed", usage: { seconds: 30 } });
    expect(harness.connection.close).toHaveBeenCalledOnce();
    expect(harness.released).toHaveBeenCalledOnce();
    expect(harness.controller.getSnapshot().state.phase).toBe("off");
  });

  it("hangs up at once when stopped for the app leaving the foreground", async () => {
    const harness = setup();
    await goLive(harness);
    harness.controller.stop(true);
    expect(harness.connection.close).toHaveBeenCalledOnce();
    expect(harness.released).toHaveBeenCalledOnce();
    expect(harness.controller.isActive()).toBe(false);
  });

  it("hangs up when dictation takes the audio session", async () => {
    const harness = setup();
    await goLive(harness);
    harness.loseAudio();
    expect(harness.connection.close).toHaveBeenCalledOnce();
    expect(harness.controller.isActive()).toBe(false);
  });

  it("stops itself after the idle limit", async () => {
    const harness = setup();
    await goLive(harness);
    await vi.advanceTimersByTimeAsync(121_000);
    expect(harness.sent).toContainEqual(expect.objectContaining({ type: "session.close" }));
  });

  it("fails with the host's message and releases everything", async () => {
    const harness = setup({
      startSession: vi.fn(async () => {
        throw new Error("Live voice needs an OpenAI API key on the host.");
      }),
    });
    await harness.controller.start(undefined);
    const { state } = harness.controller.getSnapshot();
    expect(state.phase).toBe("failed");
    expect(state.error).toBe("Live voice needs an OpenAI API key on the host.");
    expect(harness.connection.close).toHaveBeenCalledOnce();
    expect(harness.released).toHaveBeenCalledOnce();
  });

  it("fails when the peer connection drops", async () => {
    const harness = setup();
    await goLive(harness);
    harness.failConnection();
    expect(harness.controller.getSnapshot().state.error).toBe("The voice connection dropped.");
    expect(harness.connection.close).toHaveBeenCalledOnce();
  });

  it("closes a connection that opens after the session was stopped", async () => {
    let finishOpening: (connection: LiveVoiceConnection) => void = () => {};
    const harness = setup();
    const pending = new Promise<LiveVoiceConnection>((resolve) => {
      finishOpening = resolve;
    });
    const controller = new LiveVoiceController({
      ...harness.deps,
      openConnection: () => pending,
    });
    const started = controller.start(undefined);
    controller.stop();
    finishOpening(harness.connection);
    await started;
    expect(harness.connection.close).toHaveBeenCalledOnce();
    expect(harness.deps.startSession).not.toHaveBeenCalled();
  });
});

describe("liveVoiceThreadContext", () => {
  it("seeds the title and the latest reply's prose", () => {
    expect(liveVoiceThreadContext("Build", "**Passed.** See `ci.yml`.")).toBe(
      "Thread title: Build\nThe agent's latest reply, shortened: Passed. See ci.yml.",
    );
    expect(liveVoiceThreadContext(null, null)).toBeUndefined();
  });
});

describe("voiceLiveFailureReason", () => {
  it("reads the host's reason from a VoiceLiveError only", () => {
    expect(voiceLiveFailureReason(new VoiceLiveError({ reason: "quota" }))).toBe("quota");
    expect(voiceLiveFailureReason(new VoiceLiveError({ reason: "no-api-key" }))).toBe("no-api-key");
    expect(voiceLiveFailureReason(new Error("quota"))).toBeNull();
  });
});
