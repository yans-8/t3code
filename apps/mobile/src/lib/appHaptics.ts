import * as SystemHaptics from "expo-haptics";
export { ImpactFeedbackStyle, NotificationFeedbackType } from "expo-haptics";

let enabled = true;
let lastAcknowledgment = -Infinity;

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

/** A longer, platform vibration for the user's recording press acknowledgment. */
export function recordingPressVibration(vibrate: () => void): void {
  if (enabled) vibrate();
}
