import { type VoiceTranscriber } from "@t3tools/client-runtime/voice-input";

/** A remote recording already on disk can finish locally if its host drops mid-dictation. */
export function voiceTranscriberWithOfflineFallback(
  remote: VoiceTranscriber,
  readLocal: () => VoiceTranscriber | null,
  isDisconnected: () => boolean,
): VoiceTranscriber {
  return {
    async prepare(options) {
      const prepared = await remote.prepare(options);
      const canUseLocal = (signal: AbortSignal) =>
        !signal.aborted && isDisconnected() && readLocal();
      const { start } = prepared;
      let localRecording: VoiceTranscriber | null = null;
      let localLocale: string | undefined;
      return {
        get locale() {
          return localLocale ?? prepared.locale;
        },
        ...(start
          ? {
              start: async (...[uri, input]: Parameters<typeof start>) => {
                try {
                  return await start(uri, input);
                } catch (error) {
                  const local = canUseLocal(input.signal);
                  if (!local) throw error;
                  localRecording = local;
                  return null;
                }
              },
            }
          : {}),
        async transcribe(uri, input) {
          let local = localRecording || canUseLocal(input.signal);
          if (!local) {
            try {
              return await prepared.transcribe(uri, input);
            } catch (error) {
              local = canUseLocal(input.signal);
              if (!local) throw error;
            }
          }
          const transcription = await local.prepare(input);
          const text = await transcription.transcribe(uri, input);
          localLocale = transcription.locale;
          return text;
        },
      };
    },
  };
}
