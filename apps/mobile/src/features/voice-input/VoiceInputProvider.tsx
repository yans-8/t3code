import { stopReading } from "../threads/personal/readAloudPlayer";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { useAtomValue } from "@effect/atom-react";
import { AudioModule, RecordingPresets, type RecordingStatus } from "expo-audio";
import { File } from "expo-file-system";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { useSyncExternalStore } from "react";
import { Platform } from "react-native";
import { Effect } from "effect";
import { Atom, AtomRegistry, AsyncResult } from "effect/reactivity";
import { makeMutable } from "react-native-reanimated";

import {
  type MicrophoneEntry,
  microphoneOrder,
  microphoneEntryKey,
  preferredMicrophoneInput,
  rememberMicrophones,
} from "../../lib/microphonePriority";
import { getLocalVoiceTranscriber } from "../../native/voiceTranscription";
import { createVoiceRecorder } from "../../native/voiceRecorder";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import {
  readCachedOfflineVocabularyHints,
  readOfflineVocabularyHints,
} from "../../state/offline-voice-vocabulary";
import { getNativeShowcaseScene } from "../showcase/nativeShowcaseScene";
import {
  voiceInputBlocksSubmission,
  type VoiceTranscriber,
} from "@t3tools/client-runtime/voice-input";
import { createLazyVoiceRecorder } from "./lazyVoiceRecorder";
import { voiceTranscriberWithOfflineFallback } from "./voiceTranscriberWithOfflineFallback";
import {
  readAvailableAppleInputs,
  readLiveSpeechLevel,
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
  let rememberNativeInputsOnFirstSample = false;
  let audioToken: ReturnType<typeof acquireAudioSession> | null = null;
  let recordingMicrophoneOrder: ReadonlyArray<MicrophoneEntry> | null = null;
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
    requestPermission: permission.requestPermission,
    configureRecording: async (transcription) => {
      stopReading();
      const token = acquireAudioSession("recording");
      audioToken = token;
      try {
        const current = registry.get(mobilePreferencesAtom);
        const preferences = AsyncResult.isSuccess(current)
          ? current.value
          : await Effect.runPromise(
              AtomRegistry.getResult(registry, mobilePreferencesAtom).pipe(
                Effect.orElseSucceed(() => null),
              ),
            );
        recordingMicrophoneOrder = preferences
          ? deviceMicrophoneOrder(preferences.microphones)
          : null;
        const builtInIndex =
          recordingMicrophoneOrder?.findIndex((entry) => entry.kind === "builtIn") ?? -1;
        const bluetoothIndex =
          recordingMicrophoneOrder?.findIndex((entry) => entry.kind === "bluetooth") ?? -1;
        const builtInBeforeBluetooth =
          Platform.OS === "ios" &&
          builtInIndex !== -1 &&
          (bluetoothIndex === -1 || builtInIndex < bluetoothIndex);
        const allowBluetoothRecording = !builtInBeforeBluetooth;
        const nativeRecording =
          Platform.OS === "ios" && transcription.streaming?.nativeAudioSession === true;
        // The native early-capture engine owns category, input routing and activation.
        // Keep the audio ownership queue but do not activate twice.
        await activateAudioSession(token, { allowBluetoothRecording, nativeRecording });
        rememberNativeInputsOnFirstSample = nativeRecording;
        if (nativeRecording) {
          const hints = readCachedOfflineVocabularyHints(registry);
          setLiveSpeechAudioConfig({
            allowBluetoothRecording,
            preferredInputUid: null,
            ...(recordingMicrophoneOrder
              ? { microphoneOrder: recordingMicrophoneOrder.map(microphoneEntryKey) }
              : {}),
            ...(hints.length > 0 ? { vocabulary: hints } : {}),
          });
        } else if (Platform.OS === "ios") {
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
          const hints = await readOfflineVocabularyHints(registry);
          setLiveSpeechAudioConfig({
            allowBluetoothRecording,
            preferredInputUid,
            ...(hints.length > 0 ? { vocabulary: hints } : {}),
          });
        }
      } catch (error) {
        await releaseAudioSession(token).catch(() => {});
        throw error;
      }
    },
    releaseRecording: async () => {
      if (audioToken) await releaseAudioSession(audioToken);
      audioToken = null;
      rememberNativeInputsOnFirstSample = false;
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
          if (rememberNativeInputsOnFirstSample) {
            rememberNativeInputsOnFirstSample = false;
            const inputs = readAvailableAppleInputs();
            const known = recordingMicrophoneOrder;
            if (known && rememberMicrophones(known, inputs) !== known) {
              void runAtomCommand(registry, saveMobilePreferences, {
                transform: (current) => ({
                  microphones: rememberMicrophones(
                    deviceMicrophoneOrder(current.microphones),
                    inputs,
                  ),
                }),
              });
            }
          }
          return { metering: level };
        }
      }
      return null;
    },
    publishAudioLevels: (levels) => audioLevels.set(levels),
    keepAwake: () => keepScreenAwake(`voice-input:${++keepAwakeSequence}`),
  });
  const unsubscribeLiveSpeechError = subscribeLiveSpeechError((event) => {
    void session.controller.interruptRecording(
      event.message,
      null,
      event.code === "route-changed" ? "microphone-disconnected" : "interrupted",
    );
  });
  get.subscribe(voiceGrantAtom, () => session.controller.cancel());
  get.addFinalizer(() => {
    unsubscribeLiveSpeechError();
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
