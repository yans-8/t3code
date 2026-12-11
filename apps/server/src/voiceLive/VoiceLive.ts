import {
  VOICE_LIVE_ACTIVE_USD_PER_MINUTE,
  VOICE_LIVE_IDLE_STOP_SECONDS,
  VOICE_LIVE_MAX_SESSION_SECONDS,
  VOICE_LIVE_MODEL,
  VOICE_LIVE_STANDBY_USD_PER_MINUTE,
  VoiceLiveError,
  type VoiceLiveSession,
  type VoiceLiveStartInput,
} from "@t3tools/contracts";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { HttpClient, HttpClientRequest } from "effect/http";

import * as ServerSettings from "../serverSettings.ts";
import {
  failureForStatus,
  liveSessionRequestJson,
  openAiErrorDetail,
  pickApiKeySource,
} from "./VoiceLive.logic.ts";

const LIVE_SESSIONS_URL = "https://api.openai.com/v1/live/sessions";
const TIMEOUT = "15 seconds";

const LiveSessionResponse = Schema.Struct({
  session: Schema.Struct({ id: Schema.String }),
  transport: Schema.Struct({ sdp: Schema.String }),
});
const decodeLiveSessionResponse = Schema.decodeUnknownOption(
  Schema.fromJsonString(LiveSessionResponse),
);

export class VoiceLive extends Context.Service<
  VoiceLive,
  {
    /**
     * Creates a GPT-Live WebRTC session for the client's SDP offer, paid by a provider instance's
     * OPENAI_API_KEY. The key stays on the host; the client gets only the SDP answer.
     */
    readonly start: (input: VoiceLiveStartInput) => Effect.Effect<VoiceLiveSession, VoiceLiveError>;
  }
>()("t3/voiceLive/VoiceLive") {}

export const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const secrets = yield* SecretResolver.SecretResolver;
  const http = yield* HttpClient.HttpClient;

  const start = Effect.fn("VoiceLive.start")(function* (input: VoiceLiveStartInput) {
    const current = yield* settings.getSettings.pipe(
      Effect.mapError((cause) => new VoiceLiveError({ reason: "failed", cause })),
    );
    const source = pickApiKeySource(current, input.providerInstanceId);
    if (source === null) return yield* new VoiceLiveError({ reason: "no-api-key" });
    const apiKey =
      typeof source.value === "string"
        ? source.value
        : ((yield* secrets.read([source.value]))[0] ?? "").trim();
    if (apiKey === "") return yield* new VoiceLiveError({ reason: "no-api-key" });

    const response = yield* http
      .execute(
        HttpClientRequest.post(LIVE_SESSIONS_URL).pipe(
          HttpClientRequest.bearerToken(apiKey),
          HttpClientRequest.bodyText(
            liveSessionRequestJson({
              offerSdp: input.offerSdp,
              context: input.context,
              pace: input.pace,
            }),
            "application/json",
          ),
        ),
      )
      .pipe(
        Effect.mapError((cause) => new VoiceLiveError({ reason: "failed", cause })),
        Effect.timeoutOrElse({
          duration: TIMEOUT,
          orElse: () => Effect.fail(new VoiceLiveError({ reason: "timed-out" })),
        }),
      );
    const body = yield* response.text.pipe(Effect.orElseSucceed(() => ""));
    if (response.status < 200 || response.status >= 300) {
      const detail = openAiErrorDetail(body);
      return yield* new VoiceLiveError({
        reason: failureForStatus(response.status),
        status: response.status,
        ...(detail === undefined ? {} : { detail }),
      });
    }
    const decoded = decodeLiveSessionResponse(body);
    if (decoded._tag === "None") {
      return yield* new VoiceLiveError({
        reason: "failed",
        detail: "OpenAI answered without a session id and SDP answer.",
      });
    }
    yield* Effect.logInfo("live voice session started", {
      sessionId: decoded.value.session.id,
      providerInstanceId: source.providerInstanceId,
    });
    return {
      sessionId: decoded.value.session.id,
      answerSdp: decoded.value.transport.sdp,
      model: VOICE_LIVE_MODEL,
      billedTo: { providerInstanceId: source.providerInstanceId, displayName: source.displayName },
      pricing: {
        activeUsdPerMinute: VOICE_LIVE_ACTIVE_USD_PER_MINUTE,
        standbyUsdPerMinute: VOICE_LIVE_STANDBY_USD_PER_MINUTE,
      },
      limits: {
        maxSessionSeconds: VOICE_LIVE_MAX_SESSION_SECONDS,
        idleStopSeconds: VOICE_LIVE_IDLE_STOP_SECONDS,
      },
    } satisfies VoiceLiveSession;
  });

  return VoiceLive.of({ start });
});

export const layer = Layer.effect(VoiceLive, make);
