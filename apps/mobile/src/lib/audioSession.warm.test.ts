import { expect, it, vi } from "vite-plus/test";

const calls = vi.hoisted(() => [] as string[]);
vi.mock("expo-audio", () => ({
  AudioModule: { setAudioSessionOwner: () => {} },
  setAudioModeAsync: async () => {
    calls.push("mode");
  },
  setIsAudioActiveAsync: async (active: boolean) => {
    calls.push(active ? "activate" : "deactivate");
  },
}));

import {
  acquireAudioSession,
  activateAudioSession,
  isAudioSessionOwner,
  isRecordingAudio,
  isWarmAudioSession,
  markWarmAudioSession,
  releaseAudioSession,
  resumeWarmAudioSession,
  tryAcquireWarmAudioSession,
} from "./audioSession";

it("retains a warm session, but explicit playback closes it before taking the audio route", async () => {
  calls.length = 0;
  const recording = acquireAudioSession("recording");
  await activateAudioSession(recording);
  expect(isRecordingAudio()).toBe(true);
  expect(isAudioSessionOwner(acquireAudioSession("playback"))).toBe(false);
  expect(
    markWarmAudioSession(recording, async () => {
      calls.push("closeWarm");
    }),
  ).toBe(true);
  expect(isWarmAudioSession(recording)).toBe(true);
  expect(isRecordingAudio()).toBe(false);
  const playback = acquireAudioSession("playback");
  expect(await activateAudioSession(playback)).toBe(true);
  expect(calls).toEqual(["mode", "activate", "closeWarm", "mode", "activate"]);
  expect(isAudioSessionOwner(recording)).toBe(false);
  await releaseAudioSession(playback);
});

it("resumes the recording token without reopening the device or running idle cleanup", async () => {
  calls.length = 0;
  const recording = acquireAudioSession("recording");
  await activateAudioSession(recording);
  const cleanup = vi.fn(async () => {});
  markWarmAudioSession(recording, cleanup);
  expect(resumeWarmAudioSession(recording)).toBe(true);
  expect(isRecordingAudio()).toBe(true);
  expect(calls).toEqual(["mode", "activate"]);
  expect(cleanup).not.toHaveBeenCalled();
  await releaseAudioSession(recording);
  expect(calls).toEqual(["mode", "activate", "mode", "deactivate"]);
});

it("does not prewarm over an existing playback session", async () => {
  const playback = acquireAudioSession("playback");
  await activateAudioSession(playback);
  const cleanup = vi.fn(async () => {});
  expect(tryAcquireWarmAudioSession(cleanup)).toBeNull();
  expect(isAudioSessionOwner(playback)).toBe(true);
  expect(cleanup).not.toHaveBeenCalled();
  await releaseAudioSession(playback);
});
