import { expect, it, vi } from "vite-plus/test";

const system = vi.hoisted(() => ({
  selectionAsync: vi.fn(async () => {}),
  impactAsync: vi.fn(async () => {}),
  notificationAsync: vi.fn(async () => {}),
}));

vi.mock("expo-haptics", () => ({
  ...system,
  ImpactFeedbackStyle: { Light: "light" },
  NotificationFeedbackType: { Success: "success" },
}));

import {
  acknowledgeAsync,
  impactAsync,
  ImpactFeedbackStyle,
  notificationAsync,
  recordingPressVibration,
  NotificationFeedbackType,
  selectionAsync,
  setHapticsEnabled,
} from "./appHaptics";

it("mutes app feedback and coalesces fast dictation and queue acknowledgments", async () => {
  vi.useFakeTimers();
  try {
    setHapticsEnabled(false);
    await selectionAsync();
    await impactAsync(ImpactFeedbackStyle.Light);
    await notificationAsync(NotificationFeedbackType.Success);
    await acknowledgeAsync();
    expect(system.selectionAsync).not.toHaveBeenCalled();
    expect(system.impactAsync).not.toHaveBeenCalled();
    expect(system.notificationAsync).not.toHaveBeenCalled();

    setHapticsEnabled(true);
    await acknowledgeAsync();
    vi.advanceTimersByTime(150);
    await acknowledgeAsync();
    expect(system.impactAsync).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(150);
    await acknowledgeAsync();
    expect(system.impactAsync).toHaveBeenCalledTimes(2);
  } finally {
    setHapticsEnabled(true);
    vi.useRealTimers();
  }
});

it("respects the user's haptics setting for recording vibration", () => {
  const vibrate = vi.fn();
  try {
    setHapticsEnabled(false);
    recordingPressVibration(vibrate);
    expect(vibrate).not.toHaveBeenCalled();
    setHapticsEnabled(true);
    recordingPressVibration(vibrate);
    expect(vibrate).toHaveBeenCalledOnce();
  } finally {
    setHapticsEnabled(true);
  }
});
