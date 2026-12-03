import { act, useEffect, useSyncExternalStore } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  session: null as import("./voiceInputSession").VoiceInputSession | null,
}));

vi.mock("@react-navigation/native", () => ({
  useFocusEffect: (callback: () => void | (() => void)) => useEffect(callback, [callback]),
}));
vi.mock("./VoiceInputProvider", () => ({
  useGlobalVoiceInput: () => {
    const session = harness.session!;
    const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
    return { ...snapshot, isAvailable: true, isBusy: false, session };
  },
}));

import { useVoiceInputController } from "./useVoiceInputController";
import { VoiceInputSession } from "./voiceInputSession";

function Composer(props: { readonly hidden: boolean }) {
  useVoiceInputController({
    ownerKey: "thread-1",
    label: "Thread",
    readDraftMessage: () => "",
    selection: { start: 0, end: 0 },
    hidden: props.hidden,
    onChangeDraftMessage: () => {},
    onChangeSelection: () => {},
  });
  return null;
}

function setup() {
  const session = new VoiceInputSession({
    recorder: {
      uri: "file:///voice.m4a",
      prepareToRecordAsync: async () => {},
      record: () => {},
      stop: async () => {},
    },
    getTranscriber: () => ({
      prepare: async () => ({ locale: "en-US", transcribe: async () => "" }),
    }),
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => {},
    releaseRecording: async () => {},
    deleteRecording: () => {},
    sampleRecording: () => null,
    publishAudioLevels: () => {},
    keepAwake: () => () => {},
  });
  harness.session = session;
  const root = createRoot(document.createElement("div"));
  return {
    isFocused: () => session.getSnapshot().focusedOwners.has("thread-1"),
    render: (hidden: boolean) => act(() => root.render(<Composer hidden={hidden} />)),
    [Symbol.dispose]: () => {
      act(() => root.unmount());
      session.dispose();
    },
  };
}

// GlobalVoiceInputControl hides its dictation pill while the recording owner is focused, so a
// composer that stays mounted under display: none (e.g. behind an agent question) must unfocus.
it("unfocuses a hidden composer so the global dictation controls can show", () => {
  using voice = setup();

  voice.render(false);
  expect(voice.isFocused()).toBe(true);

  voice.render(true);
  expect(voice.isFocused()).toBe(false);

  voice.render(false);
  expect(voice.isFocused()).toBe(true);
});

it("finishForSend latches during preparing and only fills the editor when restored", async () => {
  const preparation = Promise.withResolvers<void>();
  const preparationEntered = Promise.withResolvers<void>();
  const committed: string[] = [];
  let content = "Existing draft";
  const session = new VoiceInputSession({
    recorder: {
      uri: "file:///voice.m4a",
      prepareToRecordAsync: async () => {},
      record: () => {},
      stop: async () => {},
    },
    getTranscriber: () => ({
      prepare: async () => {
        preparationEntered.resolve();
        await preparation.promise;
        return { locale: "en-US", transcribe: async () => "quick note" };
      },
    }),
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => {},
    releaseRecording: async () => {},
    deleteRecording: () => {},
    sampleRecording: () => null,
    publishAudioLevels: () => {},
    keepAwake: () => () => {},
  });
  harness.session = session;
  const controllerRef: { current: ReturnType<typeof useVoiceInputController> | null } = {
    current: null,
  };
  function Probe() {
    const value = useVoiceInputController({
      ownerKey: "thread-short-hold",
      label: "Thread",
      readDraftMessage: () => content,
      selection: { start: 14, end: 14 },
      onChangeDraftMessage: (text) => {
        committed.push(text);
        content = text;
      },
      onChangeSelection: () => {},
    });
    useEffect(() => {
      controllerRef.current = value;
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    act(() => root.render(<Probe />));
    controllerRef.current!.start();
    await preparationEntered.promise;
    expect(session.getSnapshot().state.phase).toBe("preparing");

    const finished = controllerRef.current!.finishForSend();
    preparation.resolve();
    const captured = await finished;
    expect(captured?.text).toBe("Existing draft quick note");
    expect(content).toBe("Existing draft");
    expect(committed).toEqual([]);
    captured?.restore();
    expect(committed).toEqual(["Existing draft quick note"]);
  } finally {
    act(() => root.unmount());
    session.dispose();
  }
});

it("offers recovered words only on return to their owner and appends to the latest typing once", async () => {
  using _original = setup();
  const { saveInterruptedWords } = await import("./interruptedWords");
  const words = "Recheck the November adjustments before updating row 47.";
  const drafts: Record<string, string> = { ember: "Initial correction.", acme: "Unrelated." };
  const latest: { current: ReturnType<typeof useVoiceInputController> | null } = { current: null };
  function Probe({ owner }: { owner: string }) {
    const controller = useVoiceInputController({
      ownerKey: owner,
      label: owner,
      readDraftMessage: () => drafts[owner] ?? null,
      selection: { start: 0, end: 0 },
      onChangeDraftMessage: (next) => {
        drafts[owner] = next;
      },
      onChangeSelection: () => {},
    });
    useEffect(() => {
      latest.current = controller;
    });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  try {
    saveInterruptedWords("ember", words);
    act(() => root.render(<Probe owner="acme" />));
    expect(latest.current!.recovered).toBe("");
    drafts.ember = "Updated correction.";
    act(() => root.render(<Probe owner="ember" />));
    expect(latest.current!.recovered).toBe(words);
    const insert = latest.current!.insertRecovered;
    act(() => {
      insert();
      insert();
    });
    expect(drafts.ember).toBe("Updated correction. " + words);
    expect(drafts.acme).toBe("Unrelated.");
    expect(latest.current!.recovered).toBe("");
  } finally {
    act(() => root.unmount());
  }
});

it.each(["cancel", "keep", "send"] as const)(
  "handles manual corrections when live dictation ends with %s",
  async (action) => {
    let text = "Please";
    let selection = { start: 6, end: 6 };
    const listening = Promise.withResolvers<(text: string) => void>();
    const session = new VoiceInputSession({
      recorder: {
        uri: null,
        prepareToRecordAsync: async () => {},
        record: () => {},
        stop: async () => {},
      },
      getTranscriber: () => ({
        prepare: async () => ({
          locale: "en-US",
          transcribe: async () => "",
          streaming: {
            start: async ({ onPartial }) => listening.resolve(onPartial),
            finish: async () => "call John tomorrow",
          },
        }),
      }),
      requestPermission: async () => ({ granted: true, canAskAgain: true }),
      configureRecording: async () => {},
      releaseRecording: async () => {},
      deleteRecording: () => {},
      sampleRecording: () => null,
      publishAudioLevels: () => {},
      keepAwake: () => () => {},
    });
    harness.session = session;
    const control: { current: ReturnType<typeof useVoiceInputController> | null } = {
      current: null,
    };
    function Probe() {
      const value = useVoiceInputController({
        ownerKey: "live-editor",
        label: "Thread",
        readDraftMessage: () => text,
        selection,
        onChangeDraftMessage: (next) => {
          text = next;
        },
        onEditDraftMessage: (next) => {
          text = next;
        },
        onChangeSelection: (next) => {
          selection = next;
        },
      });
      useEffect(() => {
        control.current = value;
      });
      return null;
    }
    const root = createRoot(document.createElement("div"));
    try {
      act(() => root.render(<Probe />));
      await act(async () => {
        control.current!.startLive();
        await listening.promise;
      });
      const partial = await listening.promise;
      act(() => partial("call John"));
      expect(control.current?.liveDraft?.text).toBe("Please call John");
      expect(text).toBe("Please");
      act(() => {
        control.current!.editLiveText("Please call Joan");
      });
      act(() => partial("call John tomorrow"));
      expect(control.current?.liveDraft?.text).toBe("Please call Joan tomorrow");
      if (action === "cancel") {
        act(() => control.current!.cancel());
        expect(text).toBe("Please Joan");
      } else if (action === "keep") {
        await act(async () => {
          await control.current!.stop();
        });
        expect(text).toBe("Please call Joan tomorrow");
      } else {
        await act(async () => {
          const send = await control.current!.finishForSend();
          expect(send?.text).toBe("Please call Joan tomorrow");
          expect(text).toBe("Please Joan");
        });
      }
      expect(control.current?.liveDraft).toBeNull();
    } finally {
      act(() => root.unmount());
      session.dispose();
    }
  },
);
