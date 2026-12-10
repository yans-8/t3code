import { stopReading } from "../threads/personal/readAloudPlayer";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import { AudioModule, RecordingPresets, type RecordingStatus } from "expo-audio";
import { File, Paths } from "expo-file-system";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useSyncExternalStore } from "react";
import { AppState, Platform } from "react-native";
import { Effect } from "effect";
import { Atom, AtomRegistry, AsyncResult } from "effect/reactivity";
import { makeMutable } from "react-native-reanimated";

import {
  type MicrophoneEntry,
  microphoneOrder,
  preferredMicrophoneInput,
  rememberMicrophones,
} from "../../lib/microphonePriority";
import { getLocalVoiceTranscriber } from "../../native/voiceTranscription";
import { createVoiceRecorder } from "../../native/voiceRecorder";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { readOfflineVocabularyHints } from "../../state/offline-voice-vocabulary";
import { getNativeShowcaseScene } from "../showcase/nativeShowcaseScene";
import {
  voiceInputBlocksSubmission,
  type VoiceTranscriber,
} from "@t3tools/client-runtime/voice-input";
import { createLazyVoiceRecorder } from "./lazyVoiceRecorder";
import { voiceTranscriberWithOfflineFallback } from "./voiceTranscriberWithOfflineFallback";
import {
  readAvailableAppleInputs,
  takeBuiltInMicRequest,
  hasAskT3Capture,
  readLiveSpeechLevel,
  readWarmBluetoothReady,
  canPrewarmBluetoothAudio,
  prewarmBluetoothAudio,
  setWarmBluetoothEnabled,
  stopWarmBluetoothAudio,
  subscribeWarmBluetoothLoss,
  setLiveSpeechAudioConfig,
  subscribeLiveSpeechError,
} from "./appleSpeechLiveState";
import { VOICE_WAVEFORM_SAMPLE_COUNT } from "./voiceInputMetering";
import { VoiceInputSession } from "./voiceInputSession";
import { createVoiceRecordingPermission } from "./voiceRecordingPermission";
import { voiceGrantAtom, voiceRouteAtom } from "./voiceDestination";
import { makePermissionStatusAtom } from "../../lib/permissionStatusAtom";
import {
  acquireAudioSession,
  activateAudioSession,
  isWarmAudioSession,
  markWarmAudioSession,
  resumeWarmAudioSession,
  tryAcquireWarmAudioSession,
  releaseAudioSession,
} from "../../lib/audioSession";

// The native constructor expects platform-flattened options, as built by useAudioRecorder.
const { ios: IOS_RECORDING_OPTIONS, android: ANDROID_RECORDING_OPTIONS } =
  RecordingPresets.HIGH_QUALITY;
const VOICE_RECORDING_OPTIONS = {
  extension: RecordingPresets.HIGH_QUALITY.extension,
  sampleRate: RecordingPresets.HIGH_QUALITY.sampleRate,
  numberOfChannels: RecordingPresets.HIGH_QUALITY.numberOfChannels,
  bitRate: RecordingPresets.HIGH_QUALITY.bitRate,
  isMeteringEnabled: true,
  ...(Platform.OS === "ios" ? IOS_RECORDING_OPTIONS : ANDROID_RECORDING_OPTIONS),
};

function keepScreenAwake(tag: string): () => void {
  const activation = activateKeepAwakeAsync(tag);
  void activation.catch(() => {});
  // Release after activation settles, even if the recording ends immediately.
  return () => void activation.then(() => deactivateKeepAwake(tag)).catch(() => {});
}

export const deviceMicrophoneOrder = (saved?: ReadonlyArray<MicrophoneEntry>) =>
  microphoneOrder(saved, Platform.OS === "android" ? "android" : "ios");

/** "checking" until the first availability probe settles; re-probed on foreground. */
export const localVoiceTranscriberAtom = makePermissionStatusAtom<
  VoiceTranscriber | null | "checking"
>({
  label: "mobile:voice-input:transcriber",
  initial: "checking",
  read: () => getLocalVoiceTranscriber().catch(() => null),
}).pipe(Atom.keepAlive);

const voiceInputAvailableAtom = Atom.make((get) => {
  const route = get(voiceRouteAtom);
  if (route?.transcriber) return true;
  if (route && !route.disconnected) return false;
  const transcriber = get(localVoiceTranscriberAtom);
  return transcriber !== null && transcriber !== "checking";
});

/**
 * The app has one microphone and one dictation at a time, so the session
 * lives for the registry's lifetime rather than any screen's.
 */
export const voiceInputAtom = Atom.make((get) => {
  const registry = get.registry;
  // Mounted so the recorder can read known microphones synchronously.
  get.mount(mobilePreferencesAtom);
  const audioLevels = makeMutable<ReadonlyArray<number>>(
    Array<number>(VOICE_WAVEFORM_SAMPLE_COUNT).fill(0),
  );
  let keepAwakeSequence = 0;
  let audioToken: ReturnType<typeof acquireAudioSession> | null = null;
  let recordingMicrophoneOrder: ReadonlyArray<MicrophoneEntry> | null = null;
  let warmPreference = false;
  let warmFocused = false;
  let appActive = AppState.currentState === "active";
  let warmOpening: Promise<void> | null = null;
  let disposed = false;
  const warmAllowed = () => !disposed && warmPreference && warmFocused && appActive;
  let warmMicrophoneOrder: string | undefined;
  let cachedVocabularyHints: readonly string[] = [];
  const refreshVocabularyHintsCache = () => {
    void readOfflineVocabularyHints(registry)
      .then((hints) => {
        cachedVocabularyHints = hints;
      })
      .catch(() => {});
  };
  const releaseIdleWarm = async (nativeTakeover = false) => {
    const token = audioToken;
    if (!token || !isWarmAudioSession(token)) return;
    audioToken = null;
    await stopWarmBluetoothAudio().catch(() => {});
    await releaseAudioSession(token, nativeTakeover).catch(() => {});
  };
  const permission = createVoiceRecordingPermission(() => {
    void session.controller.appMovedToBackground();
  });
  const readLocalTranscriber = () => {
    const transcriber = registry.get(localVoiceTranscriberAtom);
    return transcriber === "checking" ? null : transcriber;
  };
  const recorder = createLazyVoiceRecorder({
    getDestination: () => (registry.get(voiceRouteAtom)?.transcriber ? "environment" : "local"),
    create: (destination) =>
      destination === "local"
        ? createVoiceRecorder(VOICE_RECORDING_OPTIONS)
        : new AudioModule.AudioRecorder(VOICE_RECORDING_OPTIONS),
    onStatus: (status: RecordingStatus) => {
      session.controller.handleRecorderStatus({
        isFinished: status.isFinished,
        hasError: status.hasError || status.mediaServicesDidReset === true,
        error: status.error,
        url: status.url,
      });
    },
    selectInput: (inputs) => {
      const known = recordingMicrophoneOrder;
      if (!known) return null;
      const order = rememberMicrophones(known, inputs);
      if (order !== known) {
        void runAtomCommand(registry, saveMobilePreferences, {
          transform: (current) => ({
            microphones: rememberMicrophones(deviceMicrophoneOrder(current.microphones), inputs),
          }),
        });
      }
      return preferredMicrophoneInput(inputs, order);
    },
  });
  const session: VoiceInputSession = new VoiceInputSession({
    recorder,
    // Local, latest-attempt-only timing record. Never stores audio, draft text or account identity.
    recordStartupTiming: (timing) => {
      try {
        const file = new File(Paths.cache, "t3-voice-startup-timing.json");
        if (!file.exists) file.create();
        file.write(JSON.stringify(timing));
      } catch {
        /* Diagnostics must never block dictation. */
      }
    },
    retryFailedRecording: true,
    getTranscriber: () => {
      const route = registry.get(voiceRouteAtom);
      if (!route || route.disconnected) return readLocalTranscriber();
      if (!route.transcriber) return null;
      return voiceTranscriberWithOfflineFallback(
        route.transcriber,
        readLocalTranscriber,
        () => registry.get(voiceRouteAtom)?.disconnected === true,
      );
    },
    requestPermission: () =>
      // An existing foreground input queue or Ask T3 native capture already owns a granted mic permission.
      readWarmBluetoothReady() || hasAskT3Capture()
        ? Promise.resolve({ granted: true, canAskAgain: true })
        : permission.requestPermission(),
    configureRecording: async () => {
      stopReading();
      const askT3BuiltIn = Platform.OS === "ios" && takeBuiltInMicRequest();
      const adoptingAskT3 = askT3BuiltIn && hasAskT3Capture();
      const current = registry.get(mobilePreferencesAtom);
      const preferences = AsyncResult.isSuccess(current)
        ? current.value
        : adoptingAskT3
          ? null
          : await Effect.runPromise(
              AtomRegistry.getResult(registry, mobilePreferencesAtom).pipe(
                Effect.orElseSucceed(() => null),
              ),
            );
      warmPreference = Platform.OS === "ios" && preferences?.warmBluetoothDictation === true;
      // A press during the one-time route open joins that operation rather than opening twice.
      if (!adoptingAskT3) {
        await warmOpening;
        if (!(warmAllowed() && readWarmBluetoothReady()))
          await setWarmBluetoothEnabled(warmAllowed());
      }
      const previous = audioToken;
      const reused =
        !askT3BuiltIn &&
        warmAllowed() &&
        previous !== null &&
        readWarmBluetoothReady() &&
        resumeWarmAudioSession(previous);
      if (!reused && previous) await releaseIdleWarm();
      const token = reused && previous ? previous : acquireAudioSession("recording");
      audioToken = token;
      try {
        recordingMicrophoneOrder = preferences
          ? deviceMicrophoneOrder(preferences.microphones)
          : null;
        const builtInIndex =
          recordingMicrophoneOrder?.findIndex((entry) => entry.kind === "builtIn") ?? -1;
        const bluetoothIndex =
          recordingMicrophoneOrder?.findIndex((entry) => entry.kind === "bluetooth") ?? -1;
        const builtInBeforeBluetooth =
          askT3BuiltIn ||
          (Platform.OS === "ios" &&
            builtInIndex !== -1 &&
            (bluetoothIndex === -1 || builtInIndex < bluetoothIndex));
        const allowBluetoothRecording = !builtInBeforeBluetooth;
        // Ask T3's App Intent already activated AVAudioSession on the built-in mic; skip re-activating.
        if (!reused && !adoptingAskT3) {
          await activateAudioSession(token, { allowBluetoothRecording });
        }
        if (Platform.OS === "ios") {
          const inputs = readAvailableAppleInputs();
          let preferredInputUid: string | null = null;
          if (recordingMicrophoneOrder && inputs.length > 0) {
            const order = rememberMicrophones(recordingMicrophoneOrder, inputs);
            if (order !== recordingMicrophoneOrder) {
              void runAtomCommand(registry, saveMobilePreferences, {
                transform: (current) => ({
                  microphones: rememberMicrophones(
                    deviceMicrophoneOrder(current.microphones),
                    inputs,
                  ),
                }),
              });
            }
            preferredInputUid = preferredMicrophoneInput(inputs, order)?.uid ?? null;
          }
          if (askT3BuiltIn) {
            preferredInputUid =
              inputs.find((input) => input.type === "MicrophoneBuiltIn")?.uid ?? null;
          }
          const hints = adoptingAskT3
            ? (refreshVocabularyHintsCache(), cachedVocabularyHints)
            : await readOfflineVocabularyHints(registry);
          if (!adoptingAskT3) cachedVocabularyHints = hints;
          setLiveSpeechAudioConfig({
            allowBluetoothRecording,
            preferredInputUid,
            ...(hints.length > 0 ? { vocabulary: hints } : {}),
          });
        }
      } catch (error) {
        await stopWarmBluetoothAudio().catch(() => {});
        await releaseAudioSession(token).catch(() => {});
        if (audioToken === token) audioToken = null;
        throw error;
      }
    },
    releaseRecording: async () => {
      const token = audioToken;
      if (!token) return;
      if (
        warmAllowed() &&
        readWarmBluetoothReady() &&
        markWarmAudioSession(token, async () => {
          if (audioToken === token) audioToken = null;
          await stopWarmBluetoothAudio();
        })
      )
        return;
      audioToken = null;
      await stopWarmBluetoothAudio().catch(() => {});
      await releaseAudioSession(token);
    },
    deleteRecording: (uri) => new File(uri).delete(),
    sampleRecording: () => {
      const status = recorder.getStatus();
      if (status?.isRecording) {
        return { durationMillis: status.durationMillis, metering: status.metering };
      }
      if (Platform.OS === "ios") {
        const level = readLiveSpeechLevel();
        if (typeof level === "number" && Number.isFinite(level)) {
          return { metering: level };
        }
      }
      return null;
    },
    publishAudioLevels: (levels) => audioLevels.set(levels),
    keepAwake: () => keepScreenAwake(`voice-input:${++keepAwakeSequence}`),
  });
  function prepareFocusedBluetooth() {
    if (
      !warmAllowed() ||
      warmOpening ||
      audioToken ||
      voiceInputBlocksSubmission(session.controller.currentState) ||
      !canPrewarmBluetoothAudio()
    )
      return;
    const preferences = registry.get(mobilePreferencesAtom);
    if (!AsyncResult.isSuccess(preferences)) return;
    const order = deviceMicrophoneOrder(preferences.value.microphones);
    const builtIn = order.findIndex((entry) => entry.kind === "builtIn");
    const bluetooth = order.findIndex((entry) => entry.kind === "bluetooth");
    if (bluetooth === -1 || (builtIn !== -1 && builtIn < bluetooth)) return;
    const voiceRoute = registry.get(voiceRouteAtom);
    // The remote file recorder does not share the native streaming queue.
    if (voiceRoute?.transcriber && !voiceRoute.disconnected) return;
    const token = tryAcquireWarmAudioSession(async () => {
      if (audioToken === token) audioToken = null;
      await stopWarmBluetoothAudio();
    });
    if (!token) return;
    audioToken = token;
    warmOpening = (async () => {
      try {
        await setWarmBluetoothEnabled(true);
        if (!warmAllowed() || !isWarmAudioSession(token)) return;
        if (!(await activateAudioSession(token, { allowBluetoothRecording: true }))) return;
        if (!warmAllowed() || !isWarmAudioSession(token)) return;
        const inputs = readAvailableAppleInputs();
        const preferred = preferredMicrophoneInput(inputs, order);
        if (
          preferred &&
          preferred.type !== "BluetoothHFP" &&
          preferred.type !== "BluetoothSCO" &&
          preferred.type !== "BluetoothLE"
        )
          return;
        await prewarmBluetoothAudio(preferred?.uid ?? null);
      } catch {
        // The user's next explicit press can still use the regular cold recorder.
      } finally {
        if (audioToken === token && (!warmAllowed() || !readWarmBluetoothReady()))
          await releaseIdleWarm();
        warmOpening = null;
      }
    })();
  }
  // Coalesce the old thread's focus cleanup and the next thread's focus on the same turn.
  // It opens once on an actual thread/app transition, not on every transcript update.
  let reconcileQueued = false;
  function reconcileWarmFocus() {
    if (reconcileQueued) return;
    reconcileQueued = true;
    void Promise.resolve().then(() => {
      reconcileQueued = false;
      if (!warmAllowed()) {
        void setWarmBluetoothEnabled(false).catch(() => {});
        void releaseIdleWarm();
      } else prepareFocusedBluetooth();
    });
  }
  const unsubscribeWarmFocus = session.subscribe(() => {
    const focused = session.getSnapshot().warmFocusedOwners.size > 0;
    if (focused === warmFocused) return;
    warmFocused = focused;
    reconcileWarmFocus();
  });
  const appStateSubscription = AppState.addEventListener("change", (state) => {
    const active = state === "active";
    if (active === appActive) return;
    appActive = active;
    reconcileWarmFocus();
  });
  const initialPreferences = registry.get(mobilePreferencesAtom);
  warmPreference =
    Platform.OS === "ios" &&
    AsyncResult.isSuccess(initialPreferences) &&
    initialPreferences.value.warmBluetoothDictation === true;

  const unsubscribeLiveSpeechError = subscribeLiveSpeechError((event) => {
    void session.controller.interruptRecording(
      event.message,
      null,
      event.code === "route-changed" ? "microphone-disconnected" : "interrupted",
    );
  });
  const unsubscribeWarmLoss = subscribeWarmBluetoothLoss((nativeTakeover) => {
    void releaseIdleWarm(nativeTakeover);
  });
  get.subscribe(mobilePreferencesAtom, (result) => {
    if (!AsyncResult.isSuccess(result)) return;
    if (Platform.OS === "ios") refreshVocabularyHintsCache();
    const enabled = Platform.OS === "ios" && result.value.warmBluetoothDictation === true;
    const nextOrder = JSON.stringify(result.value.microphones ?? []);
    const orderChanged = warmMicrophoneOrder !== undefined && warmMicrophoneOrder !== nextOrder;
    warmMicrophoneOrder = nextOrder;
    const changed = enabled !== warmPreference;
    warmPreference = enabled;
    if (orderChanged && enabled) void releaseIdleWarm().then(reconcileWarmFocus);
    if (changed) reconcileWarmFocus();
  });
  get.subscribe(voiceGrantAtom, () => {
    session.controller.cancel();
    void releaseIdleWarm();
  });
  get.addFinalizer(() => {
    disposed = true;
    unsubscribeWarmFocus();
    appStateSubscription.remove();
    unsubscribeLiveSpeechError();
    unsubscribeWarmLoss();
    void setWarmBluetoothEnabled(false).catch(() => {});
    void releaseIdleWarm();
    permission.dispose();
    session.dispose();
    recorder.release();
  });
  return { session, audioLevels };
}).pipe(Atom.keepAlive, Atom.withLabel("mobile:voice-input"));

export function useGlobalVoiceInput() {
  const { session, audioLevels } = useAtomValue(voiceInputAtom);
  const isTranscriberAvailable = useAtomValue(voiceInputAvailableAtom);
  const snapshot = useSyncExternalStore(session.subscribe, session.getSnapshot);
  return {
    ...snapshot,
    isAvailable: isTranscriberAvailable || getNativeShowcaseScene() !== null,
    audioLevels,
    isBusy: voiceInputBlocksSubmission(snapshot.state),
    session,
    stop: () => session.controller.stop(),
    cancel: () => session.controller.cancel(),
  };
}
