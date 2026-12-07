import { afterEach, beforeEach, describe, expect, it, vi } from "vite-plus/test";

import { VoiceInputController } from "@t3tools/client-runtime/voice-input";
import { resetVoiceInputGlobalsForTests } from "../../../../packages/client-runtime/src/voice-input/controller";
import { setLiveSpeechAudioConfig } from "../features/voice-input/appleSpeechLiveState";

const mocks = vi.hoisted(() => ({
  isAvailable: vi.fn<() => boolean>(),
  prepare: vi.fn<(locale: string) => Promise<string | null>>(),
  transcribe: vi.fn<(uri: string, locale: string) => Promise<string>>(),
  preferredLanguages: [] as unknown,
  supportsLiveCapture: false,
  supportsEarlyCapture: false,
  beginAudioCapture: vi.fn(async (_id: number, _bluetooth?: boolean, _uid?: string | null) => {}),
  cancelAudioCapture: vi.fn(async () => {}),
  startLiveCapture: vi.fn(async () => {}),
}));

// iOS exposes the user's ordered Language & Region list through NSUserDefaults.
vi.mock("react-native", () => ({
  Settings: { get: (key: string) => (key === "AppleLanguages" ? mocks.preferredLanguages : null) },
}));

vi.mock("expo", () => ({
  requireOptionalNativeModule: () => ({
    isAppleSpeechAvailable: mocks.isAvailable,
    prepareAppleSpeech: mocks.prepare,
    transcribeWithAppleSpeech: mocks.transcribe,
    get beginAppleLiveAudio() {
      return mocks.supportsEarlyCapture ? mocks.beginAudioCapture : undefined;
    },
    get startAppleLiveSpeech() {
      return mocks.supportsLiveCapture ? mocks.startLiveCapture : undefined;
    },
    finishAppleLiveSpeech: async () => "",
    cancelAppleLiveSpeech: mocks.cancelAudioCapture,
    addListener: () => ({ remove() {} }),
  }),
}));

import { getLocalVoiceTranscriber } from "./voiceTranscription.ios";

function useLanguages(preferred: ReadonlyArray<string>, appLocale: string) {
  mocks.preferredLanguages = preferred;
  const resolvedOptions = Intl.DateTimeFormat().resolvedOptions();
  vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({
    ...resolvedOptions,
    locale: appLocale,
  });
}

/** Prepares and transcribes one recording, resolving with the error when either step fails. */
async function transcribeOnce(signal = new AbortController().signal) {
  const transcriber = (await getLocalVoiceTranscriber())!;
  return transcriber
    .prepare({ signal })
    .then(async (prepared) => {
      const text = await prepared.transcribe("file:///voice.m4a", { signal });
      return { text, locale: prepared.locale };
    })
    .catch((error: unknown) => error);
}

/** Drives one on-device dictation through the controller the composer uses. */
function createDictation() {
  const recorder = {
    uri: "file:///voice.m4a",
    prepareToRecordAsync: async () => {},
    record: vi.fn(),
    stop: vi.fn(async () => {}),
  };
  const commits: string[] = [];
  const deleted: string[] = [];
  const ended = Promise.withResolvers<void>();
  const controller = new VoiceInputController({
    recorder,
    getTranscriber: () => ({
      prepare: async (options) => (await getLocalVoiceTranscriber())!.prepare(options),
    }),
    requestPermission: async () => ({ granted: true, canAskAgain: true }),
    configureRecording: async () => {},
    releaseRecording: async () => {},
    deleteRecording: (uri) => deleted.push(uri),
    readDraft: () => ({
      ownerKey: "environment:thread",
      text: "",
      selection: { start: 0, end: 0 },
      revision: 1,
    }),
    commitDraft: (text) => commits.push(text),
    onStateChange: (state) => {
      if (state.phase === "idle" || state.phase === "error") ended.resolve();
    },
  });
  return { controller, recorder, commits, deleted, ended: ended.promise };
}

beforeEach(() => {
  vi.resetAllMocks();
  resetVoiceInputGlobalsForTests();
  useLanguages([], "sv-SE");
  mocks.isAvailable.mockReturnValue(true);
  mocks.prepare.mockResolvedValue("sv-SE");
  mocks.transcribe.mockResolvedValue("Hej världen.");
  mocks.supportsLiveCapture = false;
  mocks.supportsEarlyCapture = false;
  setLiveSpeechAudioConfig({ allowBluetoothRecording: false, preferredInputUid: null });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("getLocalVoiceTranscriber", () => {
  it("opens the microphone before the speech locale/model is ready", async () => {
    mocks.supportsLiveCapture = true;
    mocks.supportsEarlyCapture = true;
    const model = Promise.withResolvers<string | null>();
    mocks.prepare.mockReturnValue(model.promise);
    const transcriber = (await getLocalVoiceTranscriber())!;
    const signal = new AbortController().signal;
    const prepared = await transcriber.prepare({ signal });
    const starting = prepared.streaming!.start!({ signal, onPartial: () => {} });

    await vi.waitFor(() => expect(mocks.beginAudioCapture).toHaveBeenCalledOnce());
    expect(mocks.startLiveCapture).not.toHaveBeenCalled();
    const captureId = mocks.beginAudioCapture.mock.calls[0]?.[0];
    model.resolve("sv-SE");
    await starting;
    expect(mocks.startLiveCapture).toHaveBeenCalledWith(captureId, "sv-SE", false, null, [], true);
    await prepared.streaming!.finish({ signal });
  });

  it("releases the early microphone even if the user cancels before model readiness", async () => {
    mocks.supportsLiveCapture = true;
    mocks.supportsEarlyCapture = true;
    const model = Promise.withResolvers<string | null>();
    mocks.prepare.mockReturnValue(model.promise);
    const transcriber = (await getLocalVoiceTranscriber())!;
    const abort = new AbortController();
    const prepared = await transcriber.prepare({ signal: abort.signal });
    const starting = prepared.streaming!.start!({ signal: abort.signal, onPartial: () => {} });
    const ended = expect(starting).rejects.toThrow();
    await vi.waitFor(() => expect(mocks.beginAudioCapture).toHaveBeenCalledOnce());
    abort.abort();
    model.resolve("sv-SE");
    await ended;
    expect(mocks.startLiveCapture).not.toHaveBeenCalled();
    expect(mocks.cancelAudioCapture).toHaveBeenCalled();
  });

  it("uses confirmed vocabulary for live capture and drops it when disabled", async () => {
    mocks.supportsLiveCapture = true;
    const transcriber = (await getLocalVoiceTranscriber())!;
    const signal = new AbortController().signal;
    const route = { allowBluetoothRecording: true, preferredInputUid: "airpods" };

    setLiveSpeechAudioConfig({ ...route, vocabulary: ["Scale AI"] });
    const hinted = await transcriber.prepare({ signal });
    await hinted.streaming!.start!({ signal, onPartial: () => {} });
    expect(mocks.startLiveCapture).toHaveBeenLastCalledWith(
      expect.any(Number),
      "sv-SE",
      true,
      "airpods",
      ["Scale AI"],
    );
    await hinted.streaming!.finish({ signal });

    setLiveSpeechAudioConfig(route);
    const standard = await transcriber.prepare({ signal });
    await standard.streaming!.start!({ signal, onPartial: () => {} });
    expect(mocks.startLiveCapture).toHaveBeenLastCalledWith(
      expect.any(Number),
      "sv-SE",
      true,
      "airpods",
    );
    await standard.streaming!.finish({ signal });
  });

  it.each([
    {
      case: "a spoken language ahead of the English app locale",
      preferred: ["ko-KR", "en-US"],
      supported: ["ko-KR", "en-US"],
      tried: ["ko-KR"],
    },
    {
      case: "the next preferred language after an unsupported one",
      preferred: ["gsw-CH", "de-CH", "en-US"],
      supported: ["de-CH", "en-US"],
      tried: ["gsw-CH", "de-CH"],
    },
  ])("prepares $case", async ({ preferred, supported, tried }) => {
    useLanguages(preferred, "en-US");
    mocks.prepare.mockImplementation(async (candidate) => {
      if (!supported.includes(candidate)) return null;
      return candidate;
    });

    const locale = tried.at(-1)!;
    expect(await transcribeOnce()).toEqual({ text: "Hej världen.", locale });
    expect(mocks.prepare.mock.calls.map(([candidate]) => candidate)).toEqual(tried);
    expect(mocks.transcribe).toHaveBeenCalledWith("file:///voice.m4a", locale);
  });

  it("records while Apple prepares its speech model and transcribes once it is ready", async () => {
    const nativePrepare = Promise.withResolvers<string | null>();
    mocks.prepare.mockReturnValue(nativePrepare.promise);
    const dictation = createDictation();

    await dictation.controller.start();
    expect(dictation.recorder.record).toHaveBeenCalledOnce();
    expect(dictation.controller.currentState.phase).toBe("recording");

    const stopping = dictation.controller.stop();
    nativePrepare.resolve("sv-SE");
    await stopping;

    expect(mocks.transcribe).toHaveBeenCalledOnce();
    expect(dictation.commits).toEqual(["Hej världen."]);
    expect(dictation.deleted).toEqual(["file:///voice.m4a"]);
  });

  it.each(["cancel"] as const)(
    "discards early audio without a late commit after %s",
    async (ending) => {
      const nativePrepare = Promise.withResolvers<string | null>();
      mocks.prepare.mockReturnValue(nativePrepare.promise);
      const dictation = createDictation();
      await dictation.controller.start();

      let finishing: Promise<void> | undefined;
      const cancelled = ending === "cancel" || ending === "cancel after stop";
      if (ending.endsWith("after stop")) finishing = dictation.controller.stop();
      if (cancelled) {
        dictation.controller.cancel();
      } else {
        nativePrepare.reject(Object.assign(new Error("download failed"), { code: "Network" }));
      }
      await finishing;
      await dictation.ended;

      const next = createDictation();
      mocks.prepare.mockResolvedValue("sv-SE");
      await next.controller.start();
      expect(next.controller.currentState.phase).toBe("recording");
      expect(dictation.deleted).toEqual(["file:///voice.m4a"]);
      expect(mocks.transcribe).not.toHaveBeenCalled();
      await next.controller.stop();
      expect(next.commits).toEqual(["Hej världen."]);
      nativePrepare.resolve("sv-SE");

      expect(dictation.commits).toEqual([]);
      expect(dictation.recorder.stop).toHaveBeenCalled();
      expect(dictation.controller.currentState).toMatchObject(
        cancelled
          ? { phase: "idle" }
          : { phase: "error", error: "Voice transcription could not prepare this language." },
      );
    },
  );
});
