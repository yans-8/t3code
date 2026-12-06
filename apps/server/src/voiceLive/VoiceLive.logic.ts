import {
  DEFAULT_VOICE_LIVE_PACE,
  type ProviderInstanceId,
  type SecretReference,
  type ServerSettings,
  VOICE_LIVE_API_KEY_VARIABLE,
  VOICE_LIVE_MODEL,
  type VoiceLiveFailure,
  type VoiceLivePace,
  type VoiceTranscript,
  VOICE_LIVE_STANDBY_AFTER_SECONDS,
  resolveProviderInstanceEnabled,
} from "@t3tools/contracts";

/**
 * The pacing direction for each pace, phrased as OpenAI's Live prompting guide phrases pace: a
 * concrete speed, sentence shape and pause length, held to the end of every reply.
 */
const PACE_INSTRUCTIONS: Record<VoiceLivePace, string> = {
  brisk:
    "Pace: speak briskly, in short sentences, with no filler and minimal pauses. Keep every word complete and intelligible, and keep the same speed through the end of every reply.",
  normal: "Pace: speak at a natural conversational pace.",
};

/** What the voice is told. Trusted: built here, never from a client. */
export function voiceLiveInstructions(pace: VoiceLivePace): string {
  return `You are Yan's voice front-end for one T3 Code thread. An agent does the real work in that thread; you are the voice in front of it.
Be terse. Use as few words as possible: usually one short sentence, at most two. No greetings, preambles, recaps, filler, or offers of more help. Never repeat Yan's words back to him.
${PACE_INSTRUCTIONS[pace]}
Backchannel policy: Use few backchannels. Do not compete with Yan while he talks.
Interruption policy: Stop speaking when Yan interrupts. Listen to what he says.
Delegation policy:
Backend tools:
- Thread agent: does the work in this thread. It reads and changes code and files, runs commands, checks builds, looks things up, and answers questions about the project.
Delegate to the backend when:
- Yan asks for anything to be done, checked, looked up, or answered from the thread's work.
- Yan corrects or adds to a request already sent.
Do not delegate when:
- Yan greets you, asks you to repeat what the agent said, or asks whether the agent is still working. Answer from what you already know.
- You need a brief clarification to understand the request.
Delegate to the backend before giving an answer that depends on the agent's work.
Do not guess the result while waiting. A two-word acknowledgement such as "On it" is enough.
When the agent's reply arrives, give Yan the outcome in one sentence, plus anything he must decide. Never read code, file paths, commands, long lists or tables aloud; say the details are in the thread.`;
}

/** The data-channel events a client may send; the rest stay with the host. */
const ALLOWED_CLIENT_EVENTS = [
  "session.close",
  "session.input_audio.mute",
  "session.input_audio.unmute",
  "session.thinking.append",
  "session.commentary.append",
] as const;

export interface ApiKeySource {
  readonly providerInstanceId: ProviderInstanceId;
  readonly displayName: string;
  readonly value: string | SecretReference;
}

/**
 * The provider instance whose OPENAI_API_KEY pays: the requested one, otherwise the first enabled
 * instance, by id, that has the variable with a value or a secret reference.
 */
export function pickApiKeySource(
  settings: Pick<ServerSettings, "providerInstances">,
  requested?: ProviderInstanceId,
): ApiKeySource | null {
  const entries = Object.entries(settings.providerInstances)
    .filter(([id]) => requested === undefined || id === requested)
    .toSorted(([a], [b]) => a.localeCompare(b));
  for (const [id, instance] of entries) {
    if (requested === undefined && !resolveProviderInstanceEnabled(instance)) continue;
    const variable = instance.environment?.find(
      (entry) => entry.name === VOICE_LIVE_API_KEY_VARIABLE,
    );
    if (variable === undefined) continue;
    if (typeof variable.value === "string" && variable.value.trim() === "") continue;
    return {
      providerInstanceId: id as ProviderInstanceId,
      displayName: instance.displayName ?? id,
      value: typeof variable.value === "string" ? variable.value.trim() : variable.value,
    };
  }
  return null;
}

/** The body of `POST /v1/live/sessions` for a WebRTC client. */
export function liveSessionRequestBody(input: {
  readonly offerSdp: string;
  readonly context?: string | undefined;
  readonly pace?: VoiceLivePace | undefined;
}) {
  const context = input.context?.trim();
  return {
    session: {
      model: VOICE_LIVE_MODEL,
      instructions: voiceLiveInstructions(input.pace ?? DEFAULT_VOICE_LIVE_PACE),
      audio: { output: { voice: "marin" } },
      // Standby: inference waits for speech and pauses after a quiet spell, billed at the lower
      // standby rate; the microphone track stays open throughout.
      wake_policy: { type: "speech" },
      idle_timeout_s: VOICE_LIVE_STANDBY_AFTER_SECONDS,
      // The client sends the request to the thread's agent and appends its reply as commentary.
      delegation: { type: "client", acknowledgement_delay_ms: 0 },
      ...(context
        ? {
            input: [
              {
                type: "message",
                role: "developer",
                content: [
                  {
                    type: "input_text",
                    text: `Background on the thread, for answering questions later. Do not mention it until Yan asks; wait for him to speak first.\n${context}`,
                  },
                ],
              },
            ],
          }
        : {}),
      client: { data_channel: { allowed_client_events: [...ALLOWED_CLIENT_EVENTS] } },
    },
    transport: { type: "webrtc", sdp: input.offerSdp },
  };
}

export function liveSessionRequestJson(input: Parameters<typeof liveSessionRequestBody>[0]) {
  return JSON.stringify(liveSessionRequestBody(input));
}

/** Masks anything shaped like an OpenAI key, so an error message never carries one. */
export function maskKeys(text: string): string {
  return text.replace(/\b(sk|ek)-[A-Za-z0-9_*-]{4,}/gu, "$1-…");
}

/** OpenAI's error message from a failed response body, masked and cut to one line. */
export function openAiErrorDetail(body: string): string | undefined {
  let message: unknown;
  try {
    message = (JSON.parse(body) as { error?: { message?: unknown } }).error?.message;
  } catch {
    message = body;
  }
  if (typeof message !== "string" || message.trim() === "") return undefined;
  return maskKeys(message.replace(/\s+/gu, " ").trim()).slice(0, 300);
}

export function failureForStatus(status: number): VoiceLiveFailure {
  if (status === 401 || status === 403) return "unauthorized";
  // OpenAI answers 429 both for rate limits and for an exhausted balance or spending limit.
  if (status === 402 || status === 429) return "quota";
  if (status >= 400 && status < 500) return "rejected";
  return "failed";
}

function formatOffset(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/**
 * The transcript as plain text, one line per turn with its time into the session. The note's
 * message, for readers that do not render the structured transcript (other agents, old clients).
 */
export function voiceTranscriptText(transcript: VoiceTranscript): string {
  const lines = transcript.lines.map(
    (line) =>
      `${formatOffset(line.atMs)} ${line.speaker === "user" ? "Yan" : "Voice"}: ${line.text}`,
  );
  return [`Voice transcript, started ${transcript.startedAt}`, ...lines].join("\n");
}
