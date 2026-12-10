export type AppleAudioInput = {
  readonly uid: string;
  readonly name: string;
  readonly type: string;
};

export type LiveSpeechAudioConfig = {
  readonly allowBluetoothRecording: boolean;
  readonly preferredInputUid: string | null;
  readonly vocabulary?: readonly string[];
};

export type LiveSpeechErrorEvent = {
  readonly code: string;
  readonly message: string;
};

let audioConfig: LiveSpeechAudioConfig = {
  allowBluetoothRecording: false,
  preferredInputUid: null,
};
let levelReader: (() => number | null) | null = null;
let inputsReader: (() => ReadonlyArray<AppleAudioInput>) | null = null;
const errorListeners = new Set<(event: LiveSpeechErrorEvent) => void>();

export function setLiveSpeechAudioConfig(config: LiveSpeechAudioConfig): void {
  audioConfig = config;
}

export function getLiveSpeechAudioConfig(): LiveSpeechAudioConfig {
  return audioConfig;
}

export function registerLiveSpeechLevelReader(reader: (() => number | null) | null): void {
  levelReader = reader;
}

export function readLiveSpeechLevel(): number | null {
  return levelReader ? levelReader() : null;
}

export function registerAvailableAppleInputsReader(
  reader: (() => ReadonlyArray<AppleAudioInput>) | null,
): void {
  inputsReader = reader;
}

export function readAvailableAppleInputs(): ReadonlyArray<AppleAudioInput> {
  return inputsReader ? inputsReader() : [];
}

// Ask T3 records on the built-in microphone, adopting the audio its shortcut started buffering.
let builtInMicRequested = false;
let askT3CaptureDropper: (() => Promise<void>) | null = null;
let askT3CaptureChecker: (() => boolean) | null = null;

export function requestBuiltInMicForNextRecording(): void {
  builtInMicRequested = true;
}
export function takeBuiltInMicRequest(): boolean {
  const requested = builtInMicRequested;
  builtInMicRequested = false;
  return requested;
}
export function registerAskT3CaptureDropper(dropper: (() => Promise<void>) | null): void {
  askT3CaptureDropper = dropper;
}
export function registerAskT3CaptureChecker(checker: (() => boolean) | null): void {
  askT3CaptureChecker = checker;
}
/** True when Ask T3's App Intent already opened the built-in microphone natively. */
export function hasAskT3Capture(): boolean {
  return askT3CaptureChecker ? askT3CaptureChecker() : false;
}
/** Releases the shortcut's early microphone when Ask T3 will not start dictation. */
export function dropAskT3Capture(): void {
  void askT3CaptureDropper?.().catch(() => {});
}

export function subscribeLiveSpeechError(
  listener: (event: LiveSpeechErrorEvent) => void,
): () => void {
  errorListeners.add(listener);
  return () => {
    errorListeners.delete(listener);
  };
}

export function emitLiveSpeechError(event: LiveSpeechErrorEvent): void {
  for (const listener of errorListeners) {
    listener(event);
  }
}

type WarmBluetoothController = {
  readonly setEnabled: (enabled: boolean) => Promise<void>;
  readonly isReady: () => boolean;
  readonly stop: () => Promise<void>;
  readonly canPrewarm?: () => boolean;
  readonly prewarm?: (preferredInputUid: string | null) => Promise<boolean>;
};
let warmController: WarmBluetoothController | null = null;
const warmLossListeners = new Set<(nativeTakeover: boolean) => void>();

export function registerWarmBluetoothController(controller: WarmBluetoothController): void {
  warmController = controller;
}
export function setWarmBluetoothEnabled(enabled: boolean): Promise<void> {
  return warmController?.setEnabled(enabled) ?? Promise.resolve();
}
export function readWarmBluetoothReady(): boolean {
  return warmController?.isReady() ?? false;
}
export function stopWarmBluetoothAudio(): Promise<void> {
  return warmController?.stop() ?? Promise.resolve();
}
export function subscribeWarmBluetoothLoss(
  listener: (nativeTakeover: boolean) => void,
): () => void {
  warmLossListeners.add(listener);
  return () => {
    warmLossListeners.delete(listener);
  };
}
export function emitWarmBluetoothLoss(nativeTakeover: boolean): void {
  for (const listener of warmLossListeners) listener(nativeTakeover);
}

export function canPrewarmBluetoothAudio(): boolean {
  return warmController?.canPrewarm?.() ?? false;
}
export function prewarmBluetoothAudio(preferredInputUid: string | null): Promise<boolean> {
  return warmController?.prewarm?.(preferredInputUid) ?? Promise.resolve(false);
}
