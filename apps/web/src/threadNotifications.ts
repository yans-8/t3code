import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { ClientSettings, NotificationSound } from "@t3tools/contracts/settings";
import { msg } from "gt-react";

import completionUrl from "./assets/notification-completion.mp3";
import inputUrl from "./assets/notification-input.mp3";
import popUrl from "./assets/snap-shot-click.mp3";

type NotificationMode = ClientSettings["notificationMode"];
export const NOTIFICATION_MODE_LABELS = {
  off: msg("Off", { $context: "notification setting, no notifications or sound" }),
  notifications: msg("Notifications only"),
  sound: msg("Sound only"),
  "notifications-and-sound": msg("Notifications with sound"),
} satisfies Record<NotificationMode, string>;

export const NOTIFICATION_SOUND_LABELS = {
  classic: msg("Classic", { $context: "notification sound: the original recording" }),
  chime: msg("Chime", { $context: "notification sound" }),
  ping: msg("Ping", { $context: "notification sound" }),
  pop: msg("Pop", { $context: "notification sound" }),
  none: msg("None", { $context: "notification sound: silent" }),
} satisfies Record<NotificationSound, string>;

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
  const firstUnlock = audioContext === undefined;
  audioContext ??= new AudioContext();
  void audioContext.resume().catch(() => undefined);
  if (!firstUnlock) return;
  // Fetch and decode during interaction so the first alert is ready when the thread finishes.
  for (const url of [completionUrl, inputUrl]) {
    void loadNotificationBuffer(audioContext, url).catch(() => undefined);
  }
}

/** Synthesized sounds as [frequency Hz, start s, length s] notes, so no recording ships. */
const TONES: Partial<Record<NotificationSound, ReadonlyArray<readonly [number, number, number]>>> =
  {
    chime: [
      [659.25, 0, 0.5],
      [987.77, 0.12, 0.6],
    ],
    ping: [
      [880, 0, 0.35],
      [1760, 0, 0.18],
    ],
  };

function playTones(
  context: AudioContext,
  notes: ReadonlyArray<readonly [number, number, number]>,
): number {
  const start = context.currentTime;
  let end = start;
  for (const [frequency, offset, length] of notes) {
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = "sine";
    oscillator.frequency.value = frequency;
    const at = start + offset;
    gain.gain.setValueAtTime(0.0001, at);
    gain.gain.exponentialRampToValueAtTime(0.18, at + 0.01);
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
  const url = sound === "pop" ? popUrl : kind === "completion" ? completionUrl : inputUrl;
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
