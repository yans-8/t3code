import { assert, describe, it } from "@effect/vitest";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { RelayAgentActivityState } from "@t3tools/contracts/relay";
import { DEFAULT_SERVER_SETTINGS, type ServerSettings } from "@t3tools/contracts/settings";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import * as TestClock from "effect/testing/TestClock";
import { HttpClient, HttpClientResponse } from "effect/http";

import * as ServerSettingsModule from "../serverSettings.ts";
import * as NtfyAlerts from "./NtfyAlerts.ts";
import {
  buildNtfyAlert,
  NtfyDedupe,
  ntfyAlertKey,
  ntfyDestinationProblem,
  type NtfyAlertSettings,
} from "./NtfyAlerts.logic.ts";

const TOPIC = "Q7mZp2LxV9rT4kWc8YbN3hJd";
const SETTINGS: NtfyAlertSettings = {
  ntfyEnabled: true,
  ntfyTopic: TOPIC,
  ntfyServerUrl: "https://ntfy.sh",
  ntfyNeedsYou: true,
  ntfyFinished: true,
  ntfyGenericText: false,
};

function state(overrides: Partial<RelayAgentActivityState> = {}): RelayAgentActivityState {
  return {
    environmentId: EnvironmentId.make("env-1"),
    threadId: ThreadId.make("thread-1"),
    projectTitle: "Operating Crew",
    threadTitle: "Draft the Venchi reply",
    phase: "waiting_for_approval",
    headline: "Needs approval",
    detail: "rm -rf build — the command the agent wants to run",
    modelTitle: "GPT",
    updatedAt: "2026-12-05T12:00:00.000Z",
    deepLink: "/threads/env-1/thread-1/activity/request/req-1",
    ...overrides,
  };
}

describe("buildNtfyAlert", () => {
  it("sends the thread title and the reason, with a click link to the exact request", () => {
    const alert = buildNtfyAlert(state(), SETTINGS);
    assert.deepStrictEqual(alert, {
      kind: "needs_you",
      url: "https://ntfy.sh/",
      body: {
        topic: TOPIC,
        title: "Draft the Venchi reply",
        message: "Needs you",
        click: "t3code://threads/env-1/thread-1/activity/request/req-1",
        priority: 4,
        tags: ["bell"],
      },
    });
  });

  it("never carries the state's detail or headline", () => {
    const body = JSON.stringify(buildNtfyAlert(state(), SETTINGS));
    assert.notInclude(body, "rm -rf");
    assert.notInclude(body, "Needs approval");
    assert.notInclude(body, "Operating Crew");
  });

  it("marks a finished run and links to it", () => {
    const alert = buildNtfyAlert(
      state({ phase: "completed", deepLink: "/threads/env-1/thread-1/activity/run/run-9" }),
      { ...SETTINGS, ntfyServerUrl: "https://ntfy.example.com/base/" },
    );
    assert.equal(alert?.kind, "finished");
    assert.equal(alert?.url, "https://ntfy.example.com/base/");
    assert.equal(alert?.body.message, "Finished");
    assert.equal(alert?.body.click, "t3code://threads/env-1/thread-1/activity/run/run-9");
    assert.equal(alert?.body.priority, 3);
  });

  it("treats a question like an approval", () => {
    assert.equal(
      buildNtfyAlert(state({ phase: "waiting_for_input" }), SETTINGS)?.kind,
      "needs_you",
    );
  });

  it("sends generic text without the title when asked", () => {
    const needs = buildNtfyAlert(state(), { ...SETTINGS, ntfyGenericText: true });
    assert.equal(needs?.body.title, "T3 Yan");
    assert.equal(needs?.body.message, "A thread needs you");
    assert.notInclude(JSON.stringify(needs), "Venchi");
    const done = buildNtfyAlert(state({ phase: "completed" }), {
      ...SETTINGS,
      ntfyGenericText: true,
    });
    assert.equal(done?.body.message, "A thread finished");
  });

  it("clips long titles to one line", () => {
    const title = buildNtfyAlert(state({ threadTitle: `Line one\n${"x".repeat(300)}` }), SETTINGS)
      ?.body.title;
    assert.isAtMost(title?.length ?? 0, 120);
    assert.notInclude(title ?? "", "\n");
    assert.isTrue(title?.endsWith("…"));
  });

  it("sends nothing when off, for an event turned off, or for other phases", () => {
    assert.isNull(buildNtfyAlert(state(), { ...SETTINGS, ntfyEnabled: false }));
    assert.isNull(buildNtfyAlert(state(), { ...SETTINGS, ntfyNeedsYou: false }));
    assert.isNull(
      buildNtfyAlert(state({ phase: "completed" }), { ...SETTINGS, ntfyFinished: false }),
    );
    assert.isNull(buildNtfyAlert(state({ phase: "running" }), SETTINGS));
    assert.isNull(buildNtfyAlert(state({ phase: "failed" }), SETTINGS));
  });

  it("sends nothing to a short, malformed or missing topic", () => {
    assert.isNull(buildNtfyAlert(state(), { ...SETTINGS, ntfyTopic: "" }));
    assert.isNull(buildNtfyAlert(state(), { ...SETTINGS, ntfyTopic: "short" }));
    assert.isNull(buildNtfyAlert(state(), { ...SETTINGS, ntfyTopic: `${TOPIC}/../x` }));
    assert.isNull(buildNtfyAlert(state(), { ...SETTINGS, ntfyServerUrl: "ftp://ntfy.sh" }));
    assert.isNotNull(ntfyDestinationProblem({ ntfyTopic: TOPIC, ntfyServerUrl: "not a url" }));
  });
});

describe("ntfyAlertKey", () => {
  it("keys on the request or run, not on the title or time", () => {
    const first = ntfyAlertKey(state(), "needs_you");
    assert.equal(
      ntfyAlertKey(
        state({ threadTitle: "Renamed", updatedAt: "2026-12-05T13:00:00.000Z" }),
        "needs_you",
      ),
      first,
    );
    assert.notEqual(
      ntfyAlertKey(
        state({ deepLink: "/threads/env-1/thread-1/activity/request/req-2" }),
        "needs_you",
      ),
      first,
    );
  });
});

describe("NtfyDedupe", () => {
  it("admits each key once and forgets the oldest past capacity", () => {
    const dedupe = new NtfyDedupe(2);
    assert.isTrue(dedupe.admit("a"));
    assert.isFalse(dedupe.admit("a"));
    assert.isTrue(dedupe.admit("b"));
    assert.isTrue(dedupe.admit("c"));
    assert.isTrue(dedupe.admit("a"));
    assert.isFalse(dedupe.admit("c"));
  });
});

interface Posted {
  readonly url: string;
  readonly body: unknown;
}

const withService = <A, E>(
  run: (input: {
    readonly service: NtfyAlerts.NtfyAlerts["Service"];
    readonly posted: Array<Posted>;
    readonly settings: Ref.Ref<ServerSettings>;
  }) => Effect.Effect<A, E>,
  options: {
    readonly settings?: Partial<ServerSettings>;
    readonly respond?: (attempt: number) => Effect.Effect<number>;
  } = {},
) =>
  Effect.gen(function* () {
    const posted: Array<Posted> = [];
    const settings = yield* Ref.make<ServerSettings>({
      ...DEFAULT_SERVER_SETTINGS,
      ...SETTINGS,
      ...options.settings,
    });
    const http = HttpClient.make((request) =>
      Effect.gen(function* () {
        posted.push({
          url: request.url,
          body:
            request.body._tag === "Uint8Array"
              ? JSON.parse(new TextDecoder().decode(request.body.body))
              : null,
        });
        const status = yield* options.respond?.(posted.length) ?? Effect.succeed(200);
        return HttpClientResponse.fromWeb(request, new Response("refused", { status }));
      }),
    );
    const service = yield* NtfyAlerts.make.pipe(
      Effect.provide(
        Layer.mergeAll(
          Layer.succeed(HttpClient.HttpClient, http),
          Layer.mock(ServerSettingsModule.ServerSettingsService)({
            getSettings: Ref.get(settings),
          }),
        ),
      ),
    );
    return yield* run({ service, posted, settings });
  }).pipe(Effect.scoped);

/** Lets the forked delivery run. */
const settle = Effect.yieldNow.pipe(Effect.repeat({ times: 20 }));

describe("NtfyAlerts", () => {
  it.effect("posts one alert per request, however often the state repeats", () =>
    withService(({ service, posted }) =>
      Effect.gen(function* () {
        yield* service.notify(state());
        yield* service.notify(state({ threadTitle: "Renamed" }));
        yield* service.notify(state());
        yield* settle;
        assert.equal(posted.length, 1);
        assert.equal(posted[0]?.url, "https://ntfy.sh/");
        assert.deepInclude(posted[0]?.body as object, { topic: TOPIC, message: "Needs you" });

        yield* service.notify(
          state({ phase: "completed", deepLink: "/threads/env-1/thread-1/activity/run/run-1" }),
        );
        yield* settle;
        assert.equal(posted.length, 2);
        assert.deepInclude(posted[1]?.body as object, { message: "Finished" });
      }),
    ),
  );

  it.effect("posts nothing while off, and does not use up the alert", () =>
    withService(
      ({ service, posted, settings }) =>
        Effect.gen(function* () {
          assert.isFalse(yield* service.enabled);
          yield* service.notify(state());
          yield* service.notify(null);
          yield* settle;
          assert.equal(posted.length, 0);

          yield* Ref.update(settings, (current) => ({ ...current, ntfyEnabled: true }));
          assert.isTrue(yield* service.enabled);
          yield* service.notify(state());
          yield* settle;
          assert.equal(posted.length, 1);
        }),
      { settings: { ntfyEnabled: false } },
    ),
  );

  it.effect("retries a refused alert once, then logs and moves on", () =>
    withService(
      ({ service, posted }) =>
        Effect.gen(function* () {
          yield* service.notify(state());
          yield* settle;
          assert.equal(posted.length, 2);
          // The next alert still goes out.
          yield* service.notify(state({ deepLink: "/threads/env-1/thread-1/activity/request/r2" }));
          yield* settle;
          assert.equal(posted.length, 4);
        }),
      { respond: () => Effect.succeed(500) },
    ),
  );

  it.effect("gives up on a server that does not answer within 5 seconds", () =>
    withService(
      ({ service, posted }) =>
        Effect.gen(function* () {
          // notify returns at once even though the server hangs.
          yield* service.notify(state());
          yield* settle;
          assert.equal(posted.length, 1);
          yield* TestClock.adjust("5 seconds");
          yield* settle;
          assert.equal(posted.length, 2);
          yield* TestClock.adjust("5 seconds");
          yield* settle;
          assert.equal(posted.length, 2);
        }),
      { respond: () => Effect.never },
    ),
  );

  it.effect("reports what the server said to a test", () =>
    withService(({ service, posted }) =>
      Effect.gen(function* () {
        const result = yield* service.sendTest;
        assert.deepStrictEqual(result, { sent: true, status: 200, detail: null });
        assert.equal(posted.length, 1);
        assert.deepInclude(posted[0]?.body as object, { topic: TOPIC, title: "T3 Yan" });
      }),
    ),
  );

  it.effect("tests nothing against a topic that cannot be used", () =>
    withService(
      ({ service, posted }) =>
        Effect.gen(function* () {
          const result = yield* service.sendTest;
          assert.isFalse(result.sent);
          assert.include(result.detail ?? "", "at least 24");
          assert.equal(posted.length, 0);
        }),
      { settings: { ntfyTopic: "short" } },
    ),
  );

  it.effect("reports a refused test with the server's status", () =>
    withService(
      ({ service, posted }) =>
        Effect.gen(function* () {
          const result = yield* service.sendTest;
          assert.isFalse(result.sent);
          assert.equal(result.status, 429);
          assert.include(result.detail ?? "", "429");
          assert.equal(posted.length, 2);
        }),
      { respond: () => Effect.succeed(429) },
    ),
  );
});
