import type { Notification } from "expo-notifications";
import { describe, expect, it, vi } from "vite-plus/test";

vi.mock("expo-audio", () => ({
  AudioModule: { setAudioSessionOwner: vi.fn() },
  setAudioModeAsync: vi.fn(() => Promise.resolve()),
  setIsAudioActiveAsync: vi.fn(() => Promise.resolve()),
}));

import { acquireAudioSession, isRecordingAudio, releaseAudioSession } from "../../lib/audioSession";
import { foregroundNotificationBehavior } from "./foregroundNotificationBehavior";

function agentNotification(threadId: string) {
  return {
    request: {
      identifier: `done-${threadId}`,
      content: { data: { environmentId: "env", threadId } },
    },
  } as unknown as Notification;
}

describe("foregroundNotificationBehavior", () => {
  it("never plays a sound or shows a banner while dictation holds the microphone", async () => {
    const otherThreadDone = agentNotification("other");
    expect(foregroundNotificationBehavior(otherThreadDone, "/threads/env/open")).toMatchObject({
      shouldShowBanner: true,
      shouldPlaySound: true,
    });

    const recording = acquireAudioSession("recording");
    expect(isRecordingAudio()).toBe(true);
    expect(
      foregroundNotificationBehavior(otherThreadDone, "/threads/env/open", isRecordingAudio()),
    ).toEqual({
      shouldShowBanner: false,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    });

    await releaseAudioSession(recording);
    expect(isRecordingAudio()).toBe(false);
    expect(
      foregroundNotificationBehavior(otherThreadDone, "/threads/env/open", isRecordingAudio()),
    ).toMatchObject({ shouldShowBanner: true, shouldPlaySound: true });
  });

  it("still hides the thread already on screen", () => {
    expect(
      foregroundNotificationBehavior(agentNotification("open"), "/threads/env/open", true),
    ).toMatchObject({ shouldShowList: false, shouldPlaySound: false });
  });

  it("playback does not count as recording", async () => {
    const playback = acquireAudioSession("playback");
    expect(isRecordingAudio()).toBe(false);
    await releaseAudioSession(playback);
  });
});
