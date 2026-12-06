import { assert, describe, it } from "@effect/vitest";
import {
  type ProviderInstanceConfig,
  ProviderInstanceId,
  type SecretReference,
  VOICE_LIVE_MODEL,
} from "@t3tools/contracts";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts/settings";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as ServerSettingsModule from "../serverSettings.ts";
import * as VoiceLive from "./VoiceLive.ts";
import {
  liveSessionRequestBody,
  maskKeys,
  pickApiKeySource,
  voiceLiveInstructions,
  voiceTranscriptText,
} from "./VoiceLive.logic.ts";

const KEY = "sk-proj-test0123456789abcdefghij";
const OFFER = "v=0\r\no=- 1 2 IN IP4 127.0.0.1\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\n";

const sonam = (
  value: NonNullable<ProviderInstanceConfig["environment"]>,
): ProviderInstanceConfig => ({
  driver: "opencode" as ProviderInstanceConfig["driver"],
  displayName: "Sonam OpenCode API",
  enabled: true,
  environment: value,
});

const settingsWith = (
  providerInstances: Record<string, ProviderInstanceConfig>,
): ServerSettings => ({
  ...DEFAULT_SERVER_SETTINGS,
  providerInstances: providerInstances as ServerSettings["providerInstances"],
});

interface Posted {
  readonly url: string;
  readonly authorization: string | undefined;
  readonly body: unknown;
}

const withService = <A, E>(
  options: {
    readonly settings: ServerSettings;
    readonly respond?: () => Response;
    readonly secrets?: Record<string, string>;
  },
  run: (input: {
    readonly service: VoiceLive.VoiceLive["Service"];
    readonly posted: Array<Posted>;
  }) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const posted: Array<Posted> = [];
    const http = HttpClient.make((request) =>
      Effect.sync(() => {
        posted.push({
          url: request.url,
          authorization: request.headers.authorization,
          body:
            request.body._tag === "Uint8Array"
              ? JSON.parse(new TextDecoder().decode(request.body.body))
              : null,
        });
        return HttpClientResponse.fromWeb(
          request,
          options.respond?.() ??
            new Response(
              JSON.stringify({
                session: { id: "live_123" },
                transport: { type: "webrtc", sdp: "v=0 answer" },
              }),
              { status: 201 },
            ),
        );
      }),
    );
    const service = yield* VoiceLive.make.pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(HttpClient.HttpClient, http),
          Layer.mock(ServerSettingsModule.ServerSettingsService)({
            getSettings: Effect.succeed(options.settings),
          }),
          Layer.mock(SecretResolver.SecretResolver)({
            read: (references: ReadonlyArray<SecretReference>) =>
              Effect.succeed(references.map((ref) => options.secrets?.[ref.reference])),
          }),
        ),
      ),
    );
    return yield* run({ service, posted });
  });

describe("VoiceLive.start", () => {
  it.effect("relays the offer with the provider's key and returns only the answer", () =>
    withService(
      {
        settings: settingsWith({
          codex: { driver: "codex" as ProviderInstanceConfig["driver"], enabled: true },
          opencode_sonam: sonam([{ name: "OPENAI_API_KEY", value: KEY, sensitive: true }]),
        }),
      },
      ({ service, posted }) =>
        Effect.gen(function* () {
          const session = yield* service.start({ offerSdp: OFFER, context: "Thread: Fix build" });
          assert.equal(posted.length, 1);
          assert.equal(posted[0]?.url, "https://api.openai.com/v1/live/sessions");
          assert.equal(posted[0]?.authorization, `Bearer ${KEY}`);
          const body = posted[0]?.body as {
            session: Record<string, unknown>;
            transport: unknown;
          };
          assert.deepEqual(body.transport, { type: "webrtc", sdp: OFFER });
          assert.equal(body.session.model, VOICE_LIVE_MODEL);
          assert.deepInclude(body.session.delegation as object, { type: "client" });
          assert.include(JSON.stringify(body.session.input), "Thread: Fix build");
          assert.deepEqual(session, {
            sessionId: "live_123",
            answerSdp: "v=0 answer",
            model: VOICE_LIVE_MODEL,
            billedTo: {
              providerInstanceId: ProviderInstanceId.make("opencode_sonam"),
              displayName: "Sonam OpenCode API",
            },
            pricing: { activeUsdPerMinute: 0.05, standbyUsdPerMinute: 0.02 },
            limits: { maxSessionSeconds: 900, idleStopSeconds: 60 },
          });
          assert.notInclude(JSON.stringify(session), KEY);
        }),
    ),
  );

  it.effect("reads a key held as a secret reference", () =>
    withService(
      {
        settings: settingsWith({
          opencode_sonam: sonam([
            {
              name: "OPENAI_API_KEY",
              value: { provider: "op", reference: "op://vault/item/api key" } as SecretReference,
              sensitive: true,
            },
          ]),
        }),
        secrets: { "op://vault/item/api key": KEY },
      },
      ({ service, posted }) =>
        Effect.gen(function* () {
          yield* service.start({ offerSdp: OFFER });
          assert.equal(posted[0]?.authorization, `Bearer ${KEY}`);
        }),
    ),
  );

  it.effect("fails without calling OpenAI when no provider has a key", () =>
    withService({ settings: settingsWith({}) }, ({ service, posted }) =>
      Effect.gen(function* () {
        const error = yield* Effect.flip(service.start({ offerSdp: OFFER }));
        assert.equal(error.reason, "no-api-key");
        assert.equal(posted.length, 0);
      }),
    ),
  );

  it.effect("reports an exhausted key as quota, with any key in the message masked", () =>
    withService(
      {
        settings: settingsWith({
          opencode_sonam: sonam([{ name: "OPENAI_API_KEY", value: KEY, sensitive: true }]),
        }),
        respond: () =>
          new Response(
            JSON.stringify({ error: { message: `You exceeded your current quota for ${KEY}.` } }),
            { status: 429 },
          ),
      },
      ({ service }) =>
        Effect.gen(function* () {
          const error = yield* Effect.flip(service.start({ offerSdp: OFFER }));
          assert.equal(error.reason, "quota");
          assert.equal(error.status, 429);
          assert.notInclude(error.message, KEY);
          assert.include(error.message, "exceeded your current quota");
        }),
    ),
  );

  it.effect("reports a refused key as unauthorized", () =>
    withService(
      {
        settings: settingsWith({
          opencode_sonam: sonam([{ name: "OPENAI_API_KEY", value: KEY, sensitive: true }]),
        }),
        respond: () => new Response("{}", { status: 401 }),
      },
      ({ service }) =>
        Effect.gen(function* () {
          const error = yield* Effect.flip(service.start({ offerSdp: OFFER }));
          assert.equal(error.reason, "unauthorized");
        }),
    ),
  );
});

describe("pickApiKeySource", () => {
  it("skips disabled instances and empty keys unless one is requested by id", () => {
    const settings = settingsWith({
      a_disabled: {
        ...sonam([{ name: "OPENAI_API_KEY", value: KEY, sensitive: true }]),
        enabled: false,
      },
      b_empty: sonam([{ name: "OPENAI_API_KEY", value: " ", sensitive: true }]),
      c_key: sonam([{ name: "OPENAI_API_KEY", value: KEY, sensitive: true }]),
    });
    assert.equal(pickApiKeySource(settings)?.providerInstanceId, "c_key");
    assert.equal(
      pickApiKeySource(settings, ProviderInstanceId.make("a_disabled"))?.providerInstanceId,
      "a_disabled",
    );
    assert.equal(pickApiKeySource(settings, ProviderInstanceId.make("b_empty")), null);
  });

  it("masks key-shaped text", () => {
    assert.equal(maskKeys(`bad key ${KEY} and ek_x`), "bad key sk-… and ek_x");
  });
});

describe("live voice pace", () => {
  it("defaults to the brisk pace and keeps replies terse", () => {
    const body = liveSessionRequestBody({ offerSdp: OFFER });
    assert.equal(body.session.instructions, voiceLiveInstructions("brisk"));
    assert.include(body.session.instructions, "speak briskly, in short sentences");
    assert.include(body.session.instructions, "Be terse.");
  });

  it("uses the requested pace", () => {
    const body = liveSessionRequestBody({ offerSdp: OFFER, pace: "normal" });
    assert.include(body.session.instructions, "natural conversational pace");
    assert.notInclude(body.session.instructions, "briskly");
    // GPT-Live has no speaking-rate parameter; the session sends only the voice.
    assert.deepEqual(body.session.audio, { output: { voice: "marin" } });
  });
});

describe("live voice standby", () => {
  it("pauses after a quiet spell and wakes on speech", () => {
    const body = liveSessionRequestBody({ offerSdp: OFFER });
    assert.deepEqual(body.session.wake_policy, { type: "speech" });
    assert.equal(body.session.idle_timeout_s, 10);
  });
});

describe("voiceTranscriptText", () => {
  it("writes one line per turn with its time into the session", () => {
    assert.equal(
      voiceTranscriptText({
        startedAt: "2026-12-06T15:00:00.000Z",
        durationMs: 75_000,
        lines: [
          { speaker: "user", text: "Ship it?", atMs: 900 },
          { speaker: "voice", text: "Sent.", atMs: 64_000 },
        ],
      }),
      "Voice transcript, started 2026-12-06T15:00:00.000Z\n0:00 Yan: Ship it?\n1:04 Voice: Sent.",
    );
  });
});
