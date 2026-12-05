import type { NtfySendTestResult } from "@t3tools/contracts";
import type { RelayAgentActivityState } from "@t3tools/contracts/relay";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpClient, HttpClientRequest } from "effect/http";

import * as ServerSettings from "../serverSettings.ts";
import {
  buildNtfyAlert,
  buildNtfyTestAlert,
  NtfyDedupe,
  ntfyAlertKey,
  ntfyDestinationProblem,
  type NtfyAlertSettings,
  type NtfyRequest,
} from "./NtfyAlerts.logic.ts";

const DELIVERY_TIMEOUT = "5 seconds";

/**
 * Phone alerts through ntfy (https://ntfy.sh or a self-hosted server), for phones that cannot get
 * APNs pushes. Fed by the agent awareness producer that also feeds the relay; it has no timers of
 * its own, and each alert is one POST.
 */
export class NtfyAlerts extends Context.Service<
  NtfyAlerts,
  {
    /** True when alerts are on, so the producer runs even without a relay link. */
    readonly enabled: Effect.Effect<boolean>;
    /** Alerts once per request or run. Returns at once; never fails. */
    readonly notify: (state: RelayAgentActivityState | null) => Effect.Effect<void>;
    readonly sendTest: Effect.Effect<NtfySendTestResult>;
  }
>()("t3/ntfy/NtfyAlerts") {}

export const make = Effect.gen(function* () {
  const settingsService = yield* ServerSettings.ServerSettingsService;
  const http = yield* HttpClient.HttpClient;
  const scope = yield* Effect.scope;
  const dedupe = new NtfyDedupe();

  const settings = settingsService.getSettings.pipe(
    Effect.map((current): NtfyAlertSettings | null => current),
    Effect.orElseSucceed(() => null),
  );

  /** One POST, retried once. Never fails: a refusal or timeout comes back as `sent: false`. */
  const deliver = (request: NtfyRequest) =>
    http
      .execute(
        HttpClientRequest.post(request.url).pipe(
          HttpClientRequest.bodyText(JSON.stringify(request.body), "application/json"),
        ),
      )
      .pipe(
        Effect.timeout(DELIVERY_TIMEOUT),
        Effect.flatMap((response) =>
          response.status >= 200 && response.status < 300
            ? Effect.succeed({ sent: true as const, status: response.status, detail: null })
            : response.text.pipe(
                Effect.orElseSucceed(() => ""),
                Effect.flatMap((text) =>
                  Effect.fail({
                    sent: false as const,
                    status: response.status as number | null,
                    detail: `The ntfy server answered ${response.status}${text ? `: ${text.trim().slice(0, 200)}` : "."}`,
                  }),
                ),
              ),
        ),
        Effect.retry({ times: 1 }),
        Effect.catch((failure) =>
          Effect.succeed(
            "sent" in failure
              ? failure
              : {
                  sent: false as const,
                  status: null,
                  detail:
                    "The ntfy server could not be reached or did not answer within 5 seconds.",
                },
          ),
        ),
      );

  const enabled: NtfyAlerts["Service"]["enabled"] = settings.pipe(
    Effect.map((current) => current?.ntfyEnabled === true),
  );

  const notify: NtfyAlerts["Service"]["notify"] = Effect.fnUntraced(
    function* (state) {
      if (state === null) return;
      const current = yield* settings;
      if (current === null) return;
      const alert = buildNtfyAlert(state, current);
      if (alert === null || !dedupe.admit(ntfyAlertKey(state, alert.kind))) return;
      // Off the producer's worker: a slow ntfy server must not hold back the relay.
      yield* deliver(alert).pipe(
        Effect.flatMap((result) =>
          result.sent
            ? Effect.logDebug("ntfy alert sent", { threadId: state.threadId, kind: alert.kind })
            : Effect.logWarning("ntfy alert failed", {
                threadId: state.threadId,
                kind: alert.kind,
                status: result.status,
                detail: result.detail,
              }),
        ),
        Effect.forkIn(scope),
      );
    },
    (effect) =>
      effect.pipe(
        Effect.catchCause((cause) => Effect.logWarning("ntfy alert failed", { cause })),
        Effect.asVoid,
      ),
  );

  const sendTest: NtfyAlerts["Service"]["sendTest"] = Effect.gen(function* () {
    const current = yield* settings;
    if (current === null) {
      return { sent: false, status: null, detail: "The server could not read its settings." };
    }
    const problem = ntfyDestinationProblem(current);
    if (problem !== null) return { sent: false, status: null, detail: problem };
    return yield* deliver(buildNtfyTestAlert(current));
  }).pipe(Effect.withSpan("NtfyAlerts.sendTest"));

  return NtfyAlerts.of({ enabled, notify, sendTest });
});

export const layer = Layer.effect(NtfyAlerts, make);
