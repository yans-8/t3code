import { AsyncResult, Atom, AtomRegistry } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

vi.mock("../threads/personal/readAloudPlayer", () => ({ stopReading: vi.fn() }));
import { stopReading } from "../threads/personal/readAloudPlayer";

const lifecycle = vi.hoisted(() => ({
  state: "active",
  listeners: new Set<(state: string) => void>(),
}));
vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  AppState: {
    get currentState() {
      return lifecycle.state;
    },
    addEventListener: (_event: string, listener: (state: string) => void) => {
      lifecycle.listeners.add(listener);
      return { remove: () => lifecycle.listeners.delete(listener) };
    },
  },
}));
vi.mock("react-native-reanimated", () => ({ makeMutable: () => ({ set() {} }) }));
vi.mock("../showcase/nativeShowcaseScene", () => ({ getNativeShowcaseScene: () => null }));
vi.mock("expo-file-system", () => ({
  File: class {
    delete() {}
  },
}));
vi.mock("expo-keep-awake", () => ({
  activateKeepAwakeAsync: async () => {},
  deactivateKeepAwake: async () => {},
}));
vi.mock("expo-audio", () => ({
  AudioModule: {},
  RecordingPresets: { HIGH_QUALITY: { ios: {}, android: {} } },
  requestRecordingPermissionsAsync: async () => ({ granted: true }),
  setAudioModeAsync: vi.fn(async () => {}),
  setIsAudioActiveAsync: async () => {},
}));
vi.mock("../../native/voiceRecorder", () => ({ createVoiceRecorder: vi.fn() }));
vi.mock("../../native/voiceTranscription", () => ({ getLocalVoiceTranscriber: async () => null }));
vi.mock("../../state/preferences", async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  return { mobilePreferencesAtom: Atom.make(AsyncResult.initial()) };
});
vi.mock("../../state/offline-voice-vocabulary", () => ({
  readOfflineVocabularyHints: async () => ["Scale AI"],
}));
vi.mock("./voiceDestination", async () => {
  const { Atom } = await import("effect/reactivity");
  return { voiceGrantAtom: Atom.make(null), voiceRouteAtom: Atom.make(null) };
});

import { setAudioModeAsync } from "expo-audio";
import type { MicrophoneEntry } from "../../lib/microphonePriority";
import { createVoiceRecorder } from "../../native/voiceRecorder";
import { mobilePreferencesAtom } from "../../state/preferences";
import { localVoiceTranscriberAtom, voiceInputAtom } from "./VoiceInputProvider";
import {
  getLiveSpeechAudioConfig,
  registerWarmBluetoothController,
  emitWarmBluetoothLoss,
} from "./appleSpeechLiveState";
import { createVoiceInputTarget } from "./voiceInputSession";

it("uses the loaded microphone order when recording starts before preferences hydrate", async () => {
  const registry = AtomRegistry.make();
  const preferences = mobilePreferencesAtom as Atom.Writable<
    AsyncResult.AsyncResult<{ microphones: ReadonlyArray<MicrophoneEntry> }>,
    AsyncResult.AsyncResult<{ microphones: ReadonlyArray<MicrophoneEntry> }>
  >;
  // Startup either subscribes to pending preferences or activates audio before they load.
  const startup = Promise.withResolvers<void>();
  vi.mocked(setAudioModeAsync).mockImplementation(async () => startup.resolve());
  const setInput = vi.fn();
  vi.mocked(createVoiceRecorder, { partial: true }).mockReturnValue({
    uri: "file:///voice.m4a",
    prepareToRecordAsync: async () => {},
    record() {},
    stop: async () => {},
    getStatus: () => ({
      canRecord: true,
      isRecording: false,
      durationMillis: 0,
      fileSize: 0,
      mediaServicesDidReset: false,
      url: null,
    }),
    addListener: () => ({ remove() {} }),
    getAvailableInputs: () => [{ uid: "iphone", name: "iPhone", type: "MicrophoneBuiltIn" }],
    setInput,
    release() {},
  });
  registry.set(localVoiceTranscriberAtom, {
    prepare: async () => ({ locale: "en-US", transcribe: async () => "" }),
  });
  const { session } = registry.get(voiceInputAtom);
  const subscribe = registry.subscribe.bind(registry);
  using _subscribe = vi
    .spyOn(registry, "subscribe")
    .mockImplementation((atom, listener, options) => {
      if (atom === preferences) startup.resolve();
      return subscribe(atom, listener, options);
    });
  try {
    const start = session.start(
      createVoiceInputTarget("draft", () => "", vi.fn(), { start: 0, end: 0 }),
    );
    await startup.promise;
    registry.set(
      preferences,
      AsyncResult.success({
        microphones: [
          { kind: "builtIn" },
          { kind: "wired" },
          { kind: "bluetooth" },
          { kind: "carPlay" },
        ],
      }),
    );
    await start;
    expect(stopReading).toHaveBeenCalledOnce();
    expect(vi.mocked(stopReading).mock.invocationCallOrder[0]!).toBeLessThan(
      vi.mocked(setAudioModeAsync).mock.invocationCallOrder[0]!,
    );
    expect(setAudioModeAsync).toHaveBeenCalledWith(
      expect.objectContaining({ allowsRecording: true, allowBluetoothRecording: false }),
    );
    expect(setInput).toHaveBeenCalledWith("iphone");
    expect(getLiveSpeechAudioConfig().vocabulary).toEqual(["Scale AI"]);
  } finally {
    await session.controller.cancel();
    registry.dispose();
  }
});

it("keeps an opted-in Bluetooth session warm between dictations and releases it on native loss", async () => {
  const registry = AtomRegistry.make();
  const preferences = mobilePreferencesAtom as Atom.Writable<
    AsyncResult.AsyncResult<{
      warmBluetoothDictation: boolean;
      microphones: ReadonlyArray<MicrophoneEntry>;
    }>,
    AsyncResult.AsyncResult<{
      warmBluetoothDictation: boolean;
      microphones: ReadonlyArray<MicrophoneEntry>;
    }>
  >;
  let ready = false;
  const mode = vi.mocked(setAudioModeAsync);
  mode.mockClear();
  const warmStop = vi.fn(async () => {
    ready = false;
  });
  registerWarmBluetoothController({
    setEnabled: async (enabled) => {
      if (!enabled) ready = false;
    },
    isReady: () => ready,
    stop: warmStop,
  });
  registry.set(
    preferences,
    AsyncResult.success({
      warmBluetoothDictation: true,
      microphones: [{ kind: "bluetooth" }, { kind: "builtIn" }],
    }),
  );
  registry.set(localVoiceTranscriberAtom, {
    prepare: async () => {
      let finished = false;
      return {
        locale: "en-US",
        transcribe: async () => "",
        streaming: {
          start: async () => {
            ready = false;
          },
          finish: async () => {
            finished = true;
            ready = true;
            return "test";
          },
          // The native transcriber's post-finish cancelCapture is a no-op.
          cancelCapture: async () => {
            if (!finished) ready = false;
          },
        },
      };
    },
  });
  const { session } = registry.get(voiceInputAtom);
  session.setOwnerFocused("draft", true, true);
  const start = () =>
    session.start(createVoiceInputTarget("draft", () => "", vi.fn(), { start: 0, end: 0 }));
  try {
    await start();
    expect(session.controller.currentState.phase).toBe("recording");
    await session.controller.stop();
    expect(ready).toBe(true);
    expect(mode).toHaveBeenCalledTimes(1);
    await start();
    expect(mode).toHaveBeenCalledTimes(1);
    await session.controller.stop();
    expect(ready).toBe(true);
    ready = false;
    emitWarmBluetoothLoss(false);
    await vi.waitFor(() => expect(mode).toHaveBeenCalledWith({ allowsRecording: false }));
    expect(warmStop).toHaveBeenCalled();
  } finally {
    await session.controller.cancel();
    registry.dispose();
    registerWarmBluetoothController({
      setEnabled: async () => {},
      isReady: () => false,
      stop: async () => {},
    });
  }
});

it("prewarms only a focused conversation, releases on blur and app switch, and reopens on return", async () => {
  const registry = AtomRegistry.make();
  const preferences = mobilePreferencesAtom as Atom.Writable<
    AsyncResult.AsyncResult<{
      warmBluetoothDictation: boolean;
      microphones: ReadonlyArray<MicrophoneEntry>;
    }>,
    AsyncResult.AsyncResult<{
      warmBluetoothDictation: boolean;
      microphones: ReadonlyArray<MicrophoneEntry>;
    }>
  >;
  let ready = false;
  const mode = vi.mocked(setAudioModeAsync);
  mode.mockClear();
  const prewarm = vi.fn(async () => {
    ready = true;
    return true;
  });
  const stop = vi.fn(async () => {
    ready = false;
  });
  registerWarmBluetoothController({
    setEnabled: async (enabled) => {
      if (!enabled) ready = false;
    },
    isReady: () => ready,
    stop,
    canPrewarm: () => true,
    prewarm,
  });
  lifecycle.state = "active";
  registry.set(
    preferences,
    AsyncResult.success({
      warmBluetoothDictation: true,
      microphones: [{ kind: "bluetooth" }, { kind: "builtIn" }],
    }),
  );
  const { session } = registry.get(voiceInputAtom);
  function changeAppState(state: string) {
    lifecycle.state = state;
    for (const listener of lifecycle.listeners) listener(state);
  }
  try {
    session.setOwnerFocused("new-task", true);
    await Promise.resolve();
    expect(prewarm).not.toHaveBeenCalled();
    session.setOwnerFocused("thread", true, true);
    await vi.waitFor(() => expect(ready).toBe(true));
    expect(prewarm).toHaveBeenCalledTimes(1);
    expect(session.controller.currentState.phase).toBe("idle");
    session.setOwnerFocused("thread", false);
    await vi.waitFor(() => expect(mode).toHaveBeenCalledWith({ allowsRecording: false }));
    expect(ready).toBe(false);
    session.setOwnerFocused("thread", true, true);
    await vi.waitFor(() => expect(prewarm).toHaveBeenCalledTimes(2));
    changeAppState("inactive");
    await vi.waitFor(() => expect(ready).toBe(false));
    expect(stop).toHaveBeenCalled();
    changeAppState("active");
    await vi.waitFor(() => expect(prewarm).toHaveBeenCalledTimes(3));
    session.setOwnerFocused("thread", false);
    await vi.waitFor(() => expect(ready).toBe(false));
  } finally {
    registry.dispose();
    registerWarmBluetoothController({
      setEnabled: async () => {},
      isReady: () => false,
      stop: async () => {},
    });
    lifecycle.state = "active";
  }
});
