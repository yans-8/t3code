import type { ScopedThreadRef } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import { act, fakeTimers, render, stubGlobal } from "../../test/render";
import { useVoiceConversation } from "./useVoiceConversation";

const reply = vi.hoisted(() => ({ current: null as { id: string; text: string } | null }));
vi.mock("../state/entities", () => ({ readLatestAssistantReply: () => reply.current }));

type Utterance = {
  text: string;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
};

/** A silent system voice: records what would be read and never plays audio. */
function fakeSystemVoice() {
  const spoken: Utterance[] = [];
  const synth = {
    speak: vi.fn((utterance: Utterance) => spoken.push(utterance)),
    cancel: vi.fn(),
  };
  const stub = stubGlobal("speechSynthesis", synth);
  return { spoken, synth, [Symbol.dispose]: () => stub[Symbol.dispose]() };
}

type Phase = "idle" | "recording" | "transcribing";
type ProbeProps = {
  phase: Phase;
  level: number;
  busy: boolean;
  draftText: string;
  speech: { start: () => Promise<void>; cancel: () => void };
  submit: () => void;
  onRender: (result: ReturnType<typeof useVoiceConversation>) => void;
};

const threadRef = { environmentId: "env", threadId: "thread" } as unknown as ScopedThreadRef;

function Probe(props: ProbeProps) {
  const result = useVoiceConversation({
    ownerKey: "thread",
    threadRef,
    busy: props.busy,
    canListen: true,
    draftText: props.draftText,
    speech: {
      state: { phase: props.phase, error: null, errorAction: null },
      level: props.level,
      start: props.speech.start,
      cancel: props.speech.cancel,
    },
    submit: props.submit,
  });
  props.onRender(result);
  return null;
}

async function setup() {
  reply.current = null;
  let latest: ReturnType<typeof useVoiceConversation> | undefined;
  const props: ProbeProps = {
    phase: "idle",
    level: 0,
    busy: false,
    draftText: "",
    speech: { start: vi.fn(async () => {}), cancel: vi.fn() },
    submit: vi.fn(),
    onRender: (result) => {
      latest = result;
    },
  };
  const screen = await render(<Probe {...props} />, { router: false });
  const update = (next: Partial<ProbeProps>) => {
    Object.assign(props, next);
    return screen.rerender(<Probe {...props} />);
  };
  return { screen, props, update, voice: () => latest! };
}

it("listens, sends after a pause, reads the reply, then listens again", async () => {
  using voiceOut = fakeSystemVoice();
  const { screen, props, update, voice } = await setup();
  await using _screen = screen;
  expect(voice().status).toBe("off");
  expect(props.speech.start).not.toHaveBeenCalled();

  await act(() => voice().toggle());
  expect(props.speech.start).toHaveBeenCalledOnce();

  {
    using _timers = fakeTimers();
    await update({ phase: "recording", level: 0.01 });
    await act(() => vi.advanceTimersByTime(5_000));
    expect(props.submit).not.toHaveBeenCalled();
    await update({ level: 0.4 });
    await update({ level: 0.08 });
    await act(() => vi.advanceTimersByTime(5_000));
    expect(props.submit).not.toHaveBeenCalled();
    await update({ level: 0.01 });
    await act(() => vi.advanceTimersByTime(1_399));
    expect(props.submit).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTime(1));
    expect(props.submit).toHaveBeenCalledOnce();
  }

  await update({ phase: "transcribing", level: 0 });
  await update({ phase: "idle", busy: true });
  expect(voice().status).toBe("working");
  reply.current = { id: "reply", text: "Done. **Tests** pass." };
  await update({ busy: false });
  expect(voice().status).toBe("speaking");
  expect(voice().playbackStarted).toBe(false);
  expect(voiceOut.spoken.map((utterance) => utterance.text)).toEqual(["Done. Tests pass."]);
  expect(props.speech.start).toHaveBeenCalledOnce();

  await act(() => voiceOut.spoken[0]!.onstart?.());
  expect(voice().playbackStarted).toBe(true);
  await act(() => voiceOut.spoken[0]!.onend?.());
  expect(voice().playbackStarted).toBe(false);
  expect(props.speech.start).toHaveBeenCalledTimes(2);
});

it("stops reading when the person types, and stays quiet until asked", async () => {
  using voiceOut = fakeSystemVoice();
  const { screen, props, update, voice } = await setup();
  await using _screen = screen;
  await update({ busy: true });
  await act(() => voice().toggle());
  reply.current = { id: "reply", text: "A long answer." };
  await update({ busy: false });
  expect(voice().status).toBe("speaking");

  await update({ draftText: "a" });
  expect(voiceOut.synth.cancel).toHaveBeenCalled();
  expect(voice().status).toBe("paused");
  expect(props.speech.start).not.toHaveBeenCalled();

  await act(() => voice().toggle());
  expect(voice().status).toBe("off");
});

it("skipping the reply opens the microphone for the next turn", async () => {
  using _voiceOut = fakeSystemVoice();
  const { screen, props, update, voice } = await setup();
  await using _screen = screen;
  await update({ busy: true });
  await act(() => voice().toggle());
  reply.current = { id: "reply", text: "Answer." };
  await update({ busy: false });
  await act(() => voice().skipSpeaking());
  expect(voice().status).toBe("paused");
  expect(props.speech.start).toHaveBeenCalledOnce();
});
