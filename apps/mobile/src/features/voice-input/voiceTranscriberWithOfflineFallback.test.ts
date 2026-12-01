import { expect, it, vi } from "vite-plus/test";

import { voiceTranscriberWithOfflineFallback } from "./voiceTranscriberWithOfflineFallback";

it("transcribes a recorded voice send on the phone when the host disconnects", async () => {
  let disconnected = false;
  const issue = new Error("host disconnected");
  const remote = vi.fn(async () => {
    disconnected = true;
    throw issue;
  });
  const local = vi.fn(async () => "send when connected");
  const transcriber = voiceTranscriberWithOfflineFallback(
    { prepare: async () => ({ locale: "auto", transcribe: remote }) },
    () => ({ prepare: async () => ({ locale: "en-US", transcribe: local }) }),
    () => disconnected,
  );
  const input = { signal: new AbortController().signal };
  const prepared = await transcriber.prepare(input);

  await expect(prepared.transcribe("file:///recording.m4a", input)).resolves.toBe(
    "send when connected",
  );
  expect(local).toHaveBeenCalledWith("file:///recording.m4a", input);
  expect(prepared.locale).toBe("en-US");
});

it("keeps a connected transcription error on the selected route", async () => {
  const issue = new Error("provider rejected the recording");
  const local = vi.fn(() => null);
  const transcriber = voiceTranscriberWithOfflineFallback(
    {
      prepare: async () => ({
        locale: "auto",
        transcribe: async () => {
          throw issue;
        },
      }),
    },
    local,
    () => false,
  );
  const input = { signal: new AbortController().signal };
  const prepared = await transcriber.prepare(input);

  await expect(prepared.transcribe("file:///recording.m4a", input)).rejects.toBe(issue);
  expect(local).not.toHaveBeenCalled();
});
