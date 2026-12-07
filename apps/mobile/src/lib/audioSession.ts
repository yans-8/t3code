import { AudioModule, setAudioModeAsync, setIsAudioActiveAsync } from "expo-audio";

type AudioSessionToken = {
  readonly kind: "playback" | "recording";
  readonly onCancel?: () => void;
  readonly onRelease?: () => void;
  released: boolean;
  warmCleanup?: () => Promise<void>;
};

let owner: AudioSessionToken | null = null;
let pending = Promise.resolve();

// Native session calls are async. Finish an old activation before releasing it
// or configuring its successor, so it cannot reactivate a released session.
function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const result = pending.then(operation);
  pending = result.then(
    () => {},
    () => {},
  );
  return result;
}

export function pauseAudioPlayer(player: { pause(deactivateSession?: boolean): void }): void {
  // Expo Audio otherwise deactivates iOS's shared session 100 ms after pause,
  // even when a video or recorder has already taken ownership.
  if (owner && !owner.released) player.pause(false);
  else player.pause();
}

export function disposeAudioPlayer(player: {
  pause(deactivateSession?: boolean): void;
  release(): void;
}): void {
  void enqueue(async () => {
    try {
      pauseAudioPlayer(player);
    } finally {
      player.release();
    }
  }).catch(() => {});
}

export function acquireAudioSession(
  kind: AudioSessionToken["kind"],
  onCancel?: () => void,
  onRelease?: () => void,
) {
  const token: AudioSessionToken = { kind, onCancel, onRelease, released: false };
  if (kind === "playback" && owner?.kind === "recording" && !owner.released && !owner.warmCleanup)
    return token;
  const previous = owner;
  // Publish before cancelling the old player, including callbacks already queued by Expo.
  AudioModule.setAudioSessionOwner?.(true);
  owner = token;
  if (previous && !previous.released) {
    if (previous.warmCleanup) {
      const cleanup = previous.warmCleanup;
      previous.warmCleanup = undefined;
      previous.released = true;
      // Stop the warm mic before the new playback/recording owner configures the session.
      void enqueue(cleanup).catch(() => {});
    } else previous.onCancel?.();
  }
  return token;
}

/** True while dictation holds the microphone, so nothing else should make a sound. */
export function isRecordingAudio(): boolean {
  return owner?.kind === "recording" && !owner.released && !owner.warmCleanup;
}

export function isAudioSessionOwner(token: AudioSessionToken): boolean {
  return owner === token && !token.released;
}

/** Idle warm-up must not interrupt existing playback or active recording. */
export function tryAcquireWarmAudioSession(cleanup: () => Promise<void>): AudioSessionToken | null {
  if (owner && !owner.released) return null;
  const token = acquireAudioSession("recording");
  token.warmCleanup = cleanup;
  return token;
}

export function markWarmAudioSession(
  token: AudioSessionToken,
  cleanup: () => Promise<void>,
): boolean {
  if (!isAudioSessionOwner(token) || token.kind !== "recording") return false;
  token.warmCleanup = cleanup;
  return true;
}

export function isWarmAudioSession(token: AudioSessionToken): boolean {
  return isAudioSessionOwner(token) && token.warmCleanup !== undefined;
}

export function resumeWarmAudioSession(token: AudioSessionToken): boolean {
  if (!isWarmAudioSession(token)) return false;
  token.warmCleanup = undefined;
  return true;
}

export function activateAudioSession(
  token: AudioSessionToken,
  options: {
    readonly nativePlayback?: boolean;
    readonly allowBluetoothRecording?: boolean;
    readonly backgroundPlayback?: boolean;
  } = {},
): Promise<boolean> {
  return enqueue(async () => {
    if (!isAudioSessionOwner(token)) return false;
    // Video configures and activates its own native session, including moviePlayback on iOS.
    if (options.nativePlayback) return true;
    await setAudioModeAsync({
      allowsRecording: token.kind === "recording",
      ...(token.kind === "recording" && options.allowBluetoothRecording === false
        ? { allowBluetoothRecording: false }
        : {}),
      interruptionMode: "doNotMix",
      playsInSilentMode: true,
      shouldPlayInBackground: options.backgroundPlayback ?? false,
    });
    if (!isAudioSessionOwner(token)) return false;
    await setIsAudioActiveAsync(true);
    return isAudioSessionOwner(token);
  });
}

export function releaseAudioSession(
  token: AudioSessionToken,
  nativeTakeover = false,
): Promise<void> {
  token.released = true;
  return enqueue(async () => {
    if (owner !== token) return;
    try {
      if (token.kind === "recording" && !nativeTakeover)
        await setAudioModeAsync({ allowsRecording: false });
    } finally {
      if (owner === token) {
        if (token.kind === "recording" && !nativeTakeover) await setIsAudioActiveAsync(false);
        // Expo pause releases the native session without disabling its global playback gate.
        // Repeat it after any pending activation, even if playback never started.
        token.onRelease?.();
        if (owner === token) {
          AudioModule.setAudioSessionOwner?.(false);
          owner = null;
        }
      }
    }
  });
}

export function createAudioPlaybackSession(
  player: { play(): void; pause(deactivateSession?: boolean): void },
  nativePlayback = false,
  onRequestedChange?: (requested: boolean, reason?: "pause" | "focus-loss" | "stop") => void,
  backgroundPlayback = false,
  retainSessionOnPause = false,
) {
  let token: AudioSessionToken | null = null;
  const stopPlayer = () => {
    // useAudioPlayer/useVideoPlayer may have disposed the native ref during unmount.
    try {
      if (nativePlayback) player.pause();
      else pauseAudioPlayer(player);
    } catch {}
  };
  const pause = (reason: "pause" | "focus-loss" | "stop" = "pause") => {
    const previous = token;
    const retain = reason === "pause" && retainSessionOnPause;
    if (!retain) token = null;
    onRequestedChange?.(false, reason);
    stopPlayer();
    if (previous && !retain) void releaseAudioSession(previous).catch(() => {});
  };
  const acquire = () => {
    const next = acquireAudioSession("playback", () => pause("focus-loss"), stopPlayer);
    if (!isAudioSessionOwner(next)) {
      stopPlayer();
      return null;
    }
    token = next;
    onRequestedChange?.(true);
    return next;
  };
  return {
    pause: () => pause(),
    stop: () => pause("stop"),
    get requested() {
      return token !== null;
    },
    /** False when another owner refused playback; losing focus later pauses instead. */
    async play(prepare?: () => Promise<void>) {
      const current = token ?? acquire();
      if (!current) return false;
      try {
        await prepare?.();
        if (!(await activateAudioSession(current, { nativePlayback, backgroundPlayback })))
          return true;
        if (token !== current || !isAudioSessionOwner(current)) return true;
        player.play();
        return true;
      } catch (error) {
        if (token === current) pause("stop");
        throw error;
      }
    },
    // A stopped clock is also reported during buffering and seeks. Native
    // pause intent must call pause() separately from playingChange.
    playingChanged(playing: boolean) {
      if (playing && token === null) acquire();
    },
  };
}
