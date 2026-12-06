import {
  type ProviderInstanceId,
  type SecretReference,
  type ServerSettings,
  VOICE_LIVE_API_KEY_VARIABLE,
  VOICE_LIVE_MODEL,
  type VoiceLiveFailure,
  resolveProviderInstanceEnabled,
} from "@t3tools/contracts";

/** What the voice is told. Trusted: built here, never from a client. */
const VOICE_LIVE_INSTRUCTIONS = `You are Yan's voice front-end for one T3 Code thread. An agent does the real work in that thread; you are the voice in front of it.
Speak warmly and naturally, briefly: usually one or two short sentences.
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
Do not guess the result while waiting. A short acknowledgement such as "On it" is fine.
When the agent's reply arrives, tell Yan the gist conversationally: the outcome and anything he needs to decide. Never read code, file paths, commands, long lists or tables aloud; say the details are in the thread.`;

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
}) {
  const context = input.context?.trim();
  return {
    session: {
      model: VOICE_LIVE_MODEL,
      instructions: VOICE_LIVE_INSTRUCTIONS,
      audio: { output: { voice: "marin" } },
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
