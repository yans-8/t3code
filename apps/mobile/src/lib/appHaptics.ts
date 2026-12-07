import * as SystemHaptics from "expo-haptics";
export { ImpactFeedbackStyle, NotificationFeedbackType } from "expo-haptics";

let enabled = true;
let lastAcknowledgment = -Infinity;
let nativeStrongPress: (() => Promise<void>) | undefined;

export function setHapticsEnabled(value: boolean): void {
  enabled = value;
}

export async function acknowledgeAsync(): Promise<void> {
  const now = Date.now();
  if (!enabled || now - lastAcknowledgment < 300) return;
  lastAcknowledgment = now;
  await SystemHaptics.impactAsync(SystemHaptics.ImpactFeedbackStyle.Light);
}

export async function selectionAsync(): Promise<void> {
  if (enabled) await SystemHaptics.selectionAsync();
}

export async function impactAsync(style: SystemHaptics.ImpactFeedbackStyle): Promise<void> {
  if (enabled) await SystemHaptics.impactAsync(style);
}

export async function notificationAsync(
  type: SystemHaptics.NotificationFeedbackType,
): Promise<void> {
  if (enabled) await SystemHaptics.notificationAsync(type);
}

/** One crisp impulse, with a native full-intensity transient on supported iPhones. */
export function installStrongPressHaptic(callback: (() => Promise<void>) | undefined): () => void {
  nativeStrongPress = callback;
  return () => {
    if (nativeStrongPress === callback) nativeStrongPress = undefined;
  };
}

export async function strongRecordingPress(): Promise<void> {
  if (!enabled) return;
  if (nativeStrongPress) {
    try {
      await nativeStrongPress();
      return;
    } catch {
      // Older or unsupported native builds still supply the standard rigid tap.
    }
  }
  await SystemHaptics.impactAsync(SystemHaptics.ImpactFeedbackStyle.Rigid);
}
