import * as Schema from "effect/Schema";
import { requireOptionalNativeModule } from "expo";
import { msg } from "gt-react-native";
import { AppState, Settings } from "react-native";
import { m } from "../i18n/messages";
import {
  emitLiveSpeechError,
  emitWarmBluetoothLoss,
  registerWarmBluetoothController,
  getLiveSpeechAudioConfig,
  registerAvailableAppleInputsReader,
  registerAskT3CaptureChecker,
  registerAskT3CaptureDropper,
  registerLiveSpeechLevelReader,
  type AppleAudioInput,
} from "../features/voice-input/appleSpeechLiveState";

import {
  VoiceTranscriptionError,
  throwIfVoiceTranscriptionAborted,
  type PreparedVoiceTranscription,
  type VoiceTranscriber,
  type VoiceTranscriptionOptions,
} from "@t3tools/client-runtime/voice-input";

interface AppleSpeechModule {
  isAppleSpeechAvailable?: () => boolean;
  prepareAppleSpeech: (locale: string) => Promise<string | null>;
  addListener?: {
    (
      event: "appleSpeechPartial",
      listener: (value: { id: number; text: string }) => void,
    ): { remove(): void };
    (
      event: "warmBluetoothLost",
      listener: (value: { nativeTakeover?: boolean }) => void,
    ): { remove(): void };
    (
      event: "appleSpeechError",
      listener: (value: { id: number; code: string; message: string }) => void,
    ): { remove(): void };
  };
  getLiveSpeechLevel?: () => number | null;
  hasWarmBluetoothAudio?: () => boolean;
  canPrewarmBluetoothAudio?: () => boolean;
  prewarmBluetoothAudio?: (preferredInputUid: string | null) => Promise<boolean>;
  setWarmBluetoothEnabled?: (enabled: boolean) => Promise<void>;
  stopWarmBluetoothAudio?: () => Promise<void>;
  getAvailableAudioInputs?: () => ReadonlyArray<AppleAudioInput>;
  hasAskT3Capture?: () => boolean;
  dropAskT3Capture?: () => Promise<void>;
  beginAppleLiveAudio?: (
    id: number,
    allowBluetoothRecording?: boolean,
    preferredInputUid?: string | null,
  ) => Promise<void>;
  startAppleLiveSpeech?: (
    id: number,
    locale: string,
    allowBluetoothRecording?: boolean,
    preferredInputUid?: string | null,
    vocabulary?: readonly string[],
    requireExistingAudio?: boolean,
  ) => Promise<void>;
  finishAppleLiveSpeech?: (id: number) => Promise<string>;
  cancelAppleLiveSpeech?: (id: number) => Promise<void>;
  transcribeWithAppleSpeech: (uri: string, locale: string) => Promise<string>;
}

const native = requireOptionalNativeModule<AppleSpeechModule>("T3VoiceTranscription");
const isVoiceTranscriptionError = Schema.is(VoiceTranscriptionError);
let captureId = 0;
let invalidateCachedLocale: (() => void) | null = null;
let appStateSubscribed = false;

if (
  native?.hasWarmBluetoothAudio &&
  native.setWarmBluetoothEnabled &&
  native.stopWarmBluetoothAudio
) {
  registerWarmBluetoothController({
    setEnabled: native.setWarmBluetoothEnabled.bind(native),
    isReady: native.hasWarmBluetoothAudio.bind(native),
    stop: native.stopWarmBluetoothAudio.bind(native),
    canPrewarm: native.canPrewarmBluetoothAudio?.bind(native),
    prewarm: native.prewarmBluetoothAudio?.bind(native),
  });
  native.addListener?.("warmBluetoothLost", (event) =>
    emitWarmBluetoothLoss(event.nativeTakeover === true),
  );
}

if (native?.dropAskT3Capture) {
  registerAskT3CaptureDropper(native.dropAskT3Capture.bind(native));
}

if (native?.hasAskT3Capture) {
  const checkAskT3 = native.hasAskT3Capture.bind(native);
  registerAskT3CaptureChecker(() => {
    try {
      return checkAskT3();
    } catch {
      return false;
    }
  });
}

if (native?.getLiveSpeechLevel) {
  const readLevel = native.getLiveSpeechLevel.bind(native);
  registerLiveSpeechLevelReader(() => {
    try {
      return readLevel();
    } catch {
      return null;
    }
  });
}
if (native?.getAvailableAudioInputs) {
  const readInputs = native.getAvailableAudioInputs.bind(native);
  registerAvailableAppleInputsReader(() => {
    try {
      return readInputs();
    } catch {
      return [];
    }
  });
}

function ensureAppStateInvalidation() {
  if (appStateSubscribed) return;
  try {
    const appState = AppState;
    if (typeof appState?.addEventListener !== "function") return;
    appStateSubscribed = true;
    appState.addEventListener("change", (state) => {
      if (state === "active") invalidateCachedLocale?.();
    });
  } catch {
    // Unit tests may mock only `Settings` on `react-native`.
  }
}

/** The user's ordered Language & Region list, then the app locale; the app ships in English only. */
function getPreferredLocales(): string[] {
  const languages: unknown = Settings.get("AppleLanguages");
  const preferred = Array.isArray(languages)
    ? languages.filter(
        (language): language is string => typeof language === "string" && language.length > 0,
      )
    : [];
  return [...new Set([...preferred, Intl.DateTimeFormat().resolvedOptions().locale])];
}

function wrapError(
  code: "preparation-failed" | "transcription-failed",
  message: string,
  cause: unknown,
): VoiceTranscriptionError {
  if (isVoiceTranscriptionError(cause)) {
    return cause;
  }

  return new VoiceTranscriptionError({ code, message, cause });
}

type LocaleResolver = {
  readonly peek: (locales: readonly string[]) => string | null;
  readonly resolve: (locales: readonly string[], signal?: AbortSignal) => Promise<string>;
};

export async function getLocalVoiceTranscriber(): Promise<VoiceTranscriber | null> {
  const initialLocales = getPreferredLocales();
  // Availability is a device and OS check; which languages have a model only `prepare` knows.
  if (!native?.isAppleSpeechAvailable?.()) return null;
  const module = native;

  let cachedKey: string | null = null;
  let cachedLocale: string | null = null;
  let inFlight: {
    readonly key: string;
    readonly promise: Promise<string>;
    readonly abort: AbortController;
  } | null = null;

  const invalidate = () => {
    cachedKey = null;
    cachedLocale = null;
    inFlight = null;
  };
  invalidateCachedLocale = invalidate;
  ensureAppStateInvalidation();

  const resolver: LocaleResolver = {
    peek: (locales) => (cachedKey === locales.join("\0") ? cachedLocale : null),
    resolve: (locales, signal) => {
      const key = locales.join("\0");
      if (cachedLocale !== null && cachedKey === key) {
        return Promise.resolve(cachedLocale);
      }
      if (inFlight !== null && inFlight.key === key) {
        const current = inFlight;
        if (signal) {
          if (signal.aborted) {
            current.abort.abort();
          } else {
            const onAbort = () => current.abort.abort();
            const detachAbort = () => signal.removeEventListener("abort", onAbort);
            signal.addEventListener("abort", onAbort, { once: true });
            void current.promise.then(detachAbort, detachAbort);
          }
        }
        return current.promise;
      }
      const abort = new AbortController();
      if (signal) {
        if (signal.aborted) {
          abort.abort();
        } else {
          const onAbort = () => abort.abort();
          signal.addEventListener("abort", onAbort, { once: true });
        }
      }
      const promise = prepareLocales(module, locales, abort.signal).then(
        (supported) => {
          if (inFlight?.promise === promise) {
            inFlight = null;
            cachedKey = key;
            cachedLocale = supported;
          }
          return supported;
        },
        (error: unknown) => {
          if (inFlight?.promise === promise) {
            inFlight = null;
          }
          throw error;
        },
      );
      void promise.catch(() => {});
      inFlight = { key, promise, abort };
      return promise;
    },
  };

  // Pre-warm on availability check so the first touch-down skips native prepareAppleSpeech latency.
  void resolver.resolve(initialLocales).catch(() => {});

  return {
    prepare: (options) =>
      prepareVoiceTranscription(module, getPreferredLocales(), resolver, options),
  };
}

async function prepareVoiceTranscription(
  native: AppleSpeechModule,
  locales: readonly string[],
  resolver: LocaleResolver,
  { signal }: VoiceTranscriptionOptions,
): Promise<PreparedVoiceTranscription> {
  throwIfVoiceTranscriptionAborted(signal);
  if (!native?.isAppleSpeechAvailable?.()) {
    throw new VoiceTranscriptionError({
      code: "unavailable",
      message: m(
        msg`Voice transcription requires a supported device with ${{ platform: "iOS 26" }} or later.`,
      ),
    });
  }

  let locale = resolver.peek(locales) ?? locales[0]!;
  const model = resolver.resolve(locales, signal).then((supported) => {
    locale = supported;
  });
  // Recorder setup can fail before either consumer observes the model.
  void model.catch(() => {});

  async function ready(signal: AbortSignal) {
    throwIfVoiceTranscriptionAborted(signal);
    const cached = resolver.peek(locales);
    if (cached !== null) {
      locale = cached;
      return cached;
    }
    const cancelled = Promise.withResolvers<void>();
    const cancel = () => cancelled.resolve();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      await Promise.race([model, cancelled.promise]);
      throwIfVoiceTranscriptionAborted(signal);
      return locale;
    } finally {
      signal.removeEventListener("abort", cancel);
    }
  }
  const { startAppleLiveSpeech, finishAppleLiveSpeech, cancelAppleLiveSpeech } = native;
  if (
    startAppleLiveSpeech &&
    finishAppleLiveSpeech &&
    cancelAppleLiveSpeech &&
    native.addListener
  ) {
    const id = ++captureId;
    let subscription: { remove(): void } | undefined;
    let errorSubscription: { remove(): void } | undefined;
    let removeAbortListener: (() => void) | undefined;
    let cancelled: Promise<void> | undefined;
    let finished = false;
    const cleanupListeners = () => {
      subscription?.remove();
      subscription = undefined;
      errorSubscription?.remove();
      errorSubscription = undefined;
      removeAbortListener?.();
      removeAbortListener = undefined;
    };
    const abort = () => {
      if (finished) return Promise.resolve();
      if (cancelled === undefined) {
        cancelled = native.cancelAppleLiveSpeech!(id).catch(() => {});
      }
      return cancelled;
    };
    return {
      get locale() {
        return locale;
      },
      streaming: {
        start: async ({ signal, onPartial }) => {
          throwIfVoiceTranscriptionAborted(signal);
          subscription = native.addListener?.("appleSpeechPartial", (event) => {
            if (event.id === id && !signal.aborted) onPartial(event.text);
          });
          errorSubscription = native.addListener?.("appleSpeechError", (event) => {
            if (event.id === id && !signal.aborted) {
              emitLiveSpeechError({ code: event.code, message: event.message });
            }
          });
          signal.addEventListener("abort", abort, { once: true });
          removeAbortListener = () => signal.removeEventListener("abort", abort);
          const audioConfig = getLiveSpeechAudioConfig();
          try {
            // Capture immediately even if locale/model preparation is still in flight.
            // Older native clients keep the original single-stage start.
            if (native.beginAppleLiveAudio) {
              await native.beginAppleLiveAudio(
                id,
                audioConfig.allowBluetoothRecording,
                audioConfig.preferredInputUid,
              );
            }
            await ready(signal);
            const args = [
              id,
              locale,
              audioConfig.allowBluetoothRecording,
              audioConfig.preferredInputUid,
            ] as const;
            await (native.beginAppleLiveAudio
              ? native.startAppleLiveSpeech!(...args, audioConfig.vocabulary ?? [], true)
              : audioConfig.vocabulary?.length
                ? native.startAppleLiveSpeech!(...args, audioConfig.vocabulary)
                : native.startAppleLiveSpeech!(...args));
            throwIfVoiceTranscriptionAborted(signal);
          } catch (error) {
            // Cancel by capture id after any late native start; never leave the mic active
            // when preparation is rejected or the user cancels while it is pending.
            cleanupListeners();
            await native.cancelAppleLiveSpeech!(id).catch(() => {});
            throw error;
          }
        },
        finish: async () => {
          try {
            const text = await native.finishAppleLiveSpeech!(id);
            finished = true;
            cleanupListeners();
            return text;
          } catch (error) {
            cleanupListeners();
            throw error;
          }
        },
        cancelCapture: async () => {
          cleanupListeners();
          if (finished) return;
          await abort();
        },
      },
      transcribe: async (uri, options) =>
        transcribeVoiceRecording(native, uri, await ready(options.signal), options),
    };
  }
  return {
    get locale() {
      return locale;
    },
    start: async (_uri, { signal }) => {
      await ready(signal);
      return null;
    },
    transcribe: async (uri, options) =>
      transcribeVoiceRecording(native, uri, await ready(options.signal), options),
  };
}

async function prepareLocales(
  native: AppleSpeechModule,
  locales: readonly string[],
  signal: AbortSignal,
): Promise<string> {
  throwIfVoiceTranscriptionAborted(signal);
  let unsupported: VoiceTranscriptionError | undefined;
  for (const locale of locales) {
    try {
      return await prepareLocale(native, locale, signal);
    } catch (error) {
      if (!isVoiceTranscriptionError(error) || error.code !== "unsupported-locale") throw error;
      unsupported = error;
    }
  }
  throw unsupported!;
}

async function prepareLocale(
  native: AppleSpeechModule,
  locale: string,
  signal: AbortSignal,
): Promise<string> {
  let supportedLocale: string | null;
  try {
    supportedLocale = await native.prepareAppleSpeech(locale);
  } catch (error) {
    throwIfVoiceTranscriptionAborted(signal);
    throw wrapError(
      "preparation-failed",
      m(msg("Voice transcription could not prepare this language.")),
      error,
    );
  }
  throwIfVoiceTranscriptionAborted(signal);
  if (supportedLocale === null) {
    throw new VoiceTranscriptionError({
      code: "unsupported-locale",
      message: m(msg("Voice transcription does not support any of your languages.")),
    });
  }
  return supportedLocale;
}

async function transcribeVoiceRecording(
  native: AppleSpeechModule,
  uri: string,
  locale: string,
  { signal }: VoiceTranscriptionOptions,
): Promise<string> {
  try {
    throwIfVoiceTranscriptionAborted(signal);
    const text = await native.transcribeWithAppleSpeech(uri, locale);
    throwIfVoiceTranscriptionAborted(signal);
    return text;
  } catch (error) {
    throwIfVoiceTranscriptionAborted(signal);
    throw wrapError("transcription-failed", m(msg("Voice transcription failed.")), error);
  }
}
