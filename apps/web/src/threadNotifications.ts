import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { ClientSettings, NotificationSound } from "@t3tools/contracts/settings";
import { msg, type Msg } from "gt-react";

import completionUrl from "./assets/notification-completion.mp3";
import inputUrl from "./assets/notification-input.mp3";

type NotificationMode = ClientSettings["notificationMode"];
export const NOTIFICATION_MODE_LABELS = {
  off: msg({ context: "notification setting, no notifications or sound" })`Off`,
  notifications: msg("Notifications only"),
  sound: msg("Sound only"),
  "notifications-and-sound": msg("Notifications with sound"),
} satisfies Record<NotificationMode, string | Msg>;

export const NOTIFICATION_SOUND_LABELS = {
  classic: msg({ context: "notification sound: the original recording" })`Classic`,
  rise: msg({ context: "notification sound: three rising notes" })`Rise`,
  "rise-two": msg({ context: "notification sound: two rising notes" })`Rise Two`,
  "rise-duo": msg({ context: "notification sound: two notes, a softer step up" })`Rise Duo`,
  "rise-soft": msg({ context: "notification sound: lower, rounder rising notes" })`Rise Soft`,
  "rise-slow": msg({ context: "notification sound: slow rising notes" })`Rise Slow`,
  "rise-high": msg({ context: "notification sound: bright rising notes" })`Rise High`,
  "rise-bloom": msg({
    context: "notification sound: overlapping rising notes that swell",
  })`Rise Bloom`,
  "rise-sparkle": msg({
    context: "notification sound: four rising notes ending an octave up",
  })`Rise Sparkle`,
  "rise-dream": msg({
    context: "notification sound: rising notes with a soft seventh",
  })`Rise Dream`,
  "rise-quick": msg({ context: "notification sound: four quick rising steps" })`Rise Quick`,
  fall: msg({ context: "notification sound: three falling notes" })`Fall`,
  doorbell: msg({ context: "notification sound: two-tone doorbell" })`Doorbell`,
  none: msg({ context: "notification sound: silent" })`None`,
} satisfies Record<NotificationSound, string | Msg>;

export type NotificationSoundKind = "completion" | "input";

/** The sound the user chose for an alert of this kind. */
export function notificationSoundFor(
  kind: NotificationSoundKind,
  settings: Pick<ClientSettings, "notificationAttentionSound" | "notificationCompletionSound">,
): NotificationSound {
  // Settings saved before the sound choices existed have neither field.
  return (
    (kind === "completion"
      ? settings.notificationCompletionSound
      : settings.notificationAttentionSound) ?? "classic"
  );
}

export function hasNotificationSound(mode: NotificationMode) {
  return mode === "sound" || mode === "notifications-and-sound";
}

export function hasDesktopNotifications(mode: NotificationMode) {
  return mode === "notifications" || mode === "notifications-and-sound";
}

const TAG_HASH_OFFSET_BASIS = 0xcbf29ce484222325n;
const TAG_HASH_PRIME = 0x100000001b3n;
const TAG_HASH_MASK = 0xffffffffffffffffn;

/** Windows drops toast notifications with the 73-character environment/thread tag. */
export function threadNotificationTag(environmentId: EnvironmentId, threadId: ThreadId): string {
  const key = `${environmentId}:${threadId}`;
  let hash = TAG_HASH_OFFSET_BASIS;
  for (let index = 0; index < key.length; index += 1) {
    hash ^= BigInt(key.charCodeAt(index));
    hash = (hash * TAG_HASH_PRIME) & TAG_HASH_MASK;
  }
  return hash.toString(16).padStart(16, "0");
}

let originalFavicon: HTMLLinkElement | undefined;
let badgeFavicon: HTMLLinkElement | undefined;

export function setNotificationBadge(count: number) {
  const bridge = window.desktopBridge;
  let image: string | null = null;
  if (count > 0 && (!bridge || bridge.getClientPlatform() === "win32")) {
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 64;
    const context = canvas.getContext("2d");
    if (context) {
      context.fillStyle = "#e5484d";
      context.beginPath();
      context.arc(32, 32, 28, 0, Math.PI * 2);
      context.fill();
      context.fillStyle = "white";
      context.font = `600 ${count > 9 ? 30 : 40}px "Segoe UI", sans-serif`;
      context.textAlign = "center";
      context.textBaseline = "middle";
      context.fillText(count > 9 ? "9+" : String(count), 32, 34);
      image = canvas.toDataURL("image/png");
    }
  }
  if (!bridge) {
    if (image) {
      if (!badgeFavicon) {
        originalFavicon = document.querySelector<HTMLLinkElement>('link[rel="icon"]') ?? undefined;
        badgeFavicon = document.createElement("link");
        badgeFavicon.rel = "icon";
        badgeFavicon.type = "image/png";
        badgeFavicon.sizes.value = "64x64";
        originalFavicon?.remove();
        document.head.append(badgeFavicon);
      }
      badgeFavicon.href = image;
    } else if (badgeFavicon) {
      badgeFavicon.remove();
      badgeFavicon = undefined;
      if (originalFavicon) document.head.append(originalFavicon);
      originalFavicon = undefined;
    }
  }
  void bridge?.setNotificationBadge({ count, image }).catch(() => undefined);
}

let audioContext: AudioContext | undefined;
const buffers = new Map<string, Promise<AudioBuffer>>();
/** When each sound's current playback ends, on the audio context's clock. */
const playingUntil = new Map<string, number>();

function loadNotificationBuffer(context: AudioContext, url: string): Promise<AudioBuffer> {
  let buffer = buffers.get(url);
  if (!buffer) {
    buffer = fetch(url)
      .then((response) => response.arrayBuffer())
      .then((data) => context.decodeAudioData(data))
      .catch((error: unknown) => {
        buffers.delete(url);
        throw error;
      });
    buffers.set(url, buffer);
  }
  return buffer;
}

/** Called from a gesture so browsers allow later background playback. */
export function unlockNotificationAudio() {
  // Firefox's dom.webaudio.enabled=false removes AudioContext.
  if (typeof AudioContext === "undefined") return;
  const firstUnlock = audioContext === undefined;
  audioContext ??= new AudioContext();
  void audioContext.resume().catch(() => undefined);
  if (!firstUnlock) return;
  // Fetch and decode during interaction so the first alert is ready when the thread finishes.
  for (const url of [completionUrl, inputUrl]) {
    void loadNotificationBuffer(audioContext, url).catch(() => undefined);
  }
}

/**
 * Synthesized sounds, so no recording ships. Each note starts `at` seconds in and fades out over
 * `len`; `to` glides the pitch, `level` scales its loudness against the other notes, `attack`
 * is how long it takes to reach full loudness.
 */
interface ToneNote {
  readonly f: number;
  readonly at: number;
  readonly len: number;
  readonly level?: number;
  readonly to?: number;
  /** Seconds to reach full loudness; longer is softer. */
  readonly attack?: number;
}
const TONES: Partial<Record<NotificationSound, ReadonlyArray<ToneNote>>> = {
  rise: [
    { f: 523.25, at: 0, len: 0.3 },
    { f: 659.25, at: 0.09, len: 0.3 },
    { f: 783.99, at: 0.18, len: 0.45 },
  ],
  "rise-two": [
    { f: 523.25, at: 0, len: 0.32 },
    { f: 783.99, at: 0.11, len: 0.5 },
  ],
  "rise-duo": [
    { f: 659.25, at: 0, len: 0.32 },
    { f: 880, at: 0.12, len: 0.55 },
  ],
  "rise-soft": [
    { f: 392, at: 0, len: 0.4, level: 0.9, attack: 0.03 },
    { f: 493.88, at: 0.11, len: 0.4, level: 0.9, attack: 0.03 },
    { f: 587.33, at: 0.22, len: 0.6, level: 0.9, attack: 0.03 },
  ],
  "rise-slow": [
    { f: 523.25, at: 0, len: 0.45 },
    { f: 659.25, at: 0.16, len: 0.45 },
    { f: 783.99, at: 0.32, len: 0.7 },
  ],
  "rise-high": [
    { f: 783.99, at: 0, len: 0.28 },
    { f: 987.77, at: 0.08, len: 0.28 },
    { f: 1174.66, at: 0.16, len: 0.45 },
  ],
  "rise-bloom": [
    { f: 523.25, at: 0, len: 0.7, level: 0.8, attack: 0.05 },
    { f: 659.25, at: 0.1, len: 0.65, level: 0.8, attack: 0.05 },
    { f: 783.99, at: 0.2, len: 0.8, level: 0.8, attack: 0.05 },
  ],
  "rise-sparkle": [
    { f: 523.25, at: 0, len: 0.25 },
    { f: 659.25, at: 0.07, len: 0.25 },
    { f: 783.99, at: 0.14, len: 0.3 },
    { f: 1046.5, at: 0.21, len: 0.5, level: 0.8 },
  ],
  "rise-dream": [
    { f: 523.25, at: 0, len: 0.35, level: 0.9 },
    { f: 659.25, at: 0.09, len: 0.35, level: 0.9 },
    { f: 783.99, at: 0.18, len: 0.4, level: 0.9 },
    { f: 987.77, at: 0.27, len: 0.6, level: 0.7 },
  ],
  "rise-quick": [
    { f: 587.33, at: 0, len: 0.2, level: 0.9 },
    { f: 659.25, at: 0.06, len: 0.2, level: 0.9 },
    { f: 783.99, at: 0.12, len: 0.22, level: 0.9 },
    { f: 880, at: 0.18, len: 0.4, level: 0.9 },
  ],
  fall: [
    { f: 783.99, at: 0, len: 0.3 },
    { f: 659.25, at: 0.09, len: 0.3 },
    { f: 523.25, at: 0.18, len: 0.5 },
  ],
  doorbell: [
    { f: 659.25, at: 0, len: 0.6, level: 0.9 },
    { f: 523.25, at: 0.28, len: 0.8, level: 0.9 },
  ],
};

function playTones(context: AudioContext, notes: ReadonlyArray<ToneNote>): number {
  const start = context.currentTime;
  let end = start;
  for (const { f, at: offset, len: length, level = 1, to, attack = 0.01 } of notes) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    const at = start + offset;
    oscillator.frequency.setValueAtTime(f, at);
    if (to !== undefined) oscillator.frequency.exponentialRampToValueAtTime(to, at + length * 0.6);
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.18 * level, at + attack);
    gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start(at);
    oscillator.stop(at + length);
    end = Math.max(end, at + length);
  }
  return end;
}

export async function playNotificationSound(
  kind: NotificationSoundKind,
  shouldPlay: () => boolean,
  sound: NotificationSound = "classic",
) {
  if (sound === "none" || !audioContext || audioContext.state !== "running") return;
  const context = audioContext;
  // Coalesce same-sound bursts to avoid clipping; input and completion alerts keep separate slots.
  const slot = `${kind}:${sound}`;
  const tones = TONES[sound];
  if (tones) {
    if (!shouldPlay() || context.currentTime < (playingUntil.get(slot) ?? 0)) return;
    playingUntil.set(slot, playTones(context, tones));
    return;
  }
  const url = kind === "completion" ? completionUrl : inputUrl;
  try {
    const decoded = await loadNotificationBuffer(context, url);
    if (!shouldPlay() || context.state !== "running") return;
    if (context.currentTime < (playingUntil.get(slot) ?? 0)) return;
    const source = context.createBufferSource();
    source.buffer = decoded;
    source.connect(context.destination);
    source.start();
    playingUntil.set(slot, context.currentTime + decoded.duration);
  } catch {
    // A failed load is retried on the next alert.
  }
}

/** Plays a sound from the settings picker; the pick itself is the gesture that unlocks audio. */
export function previewNotificationSound(kind: NotificationSoundKind, sound: NotificationSound) {
  unlockNotificationAudio();
  void playNotificationSound(kind, () => true, sound);
}
