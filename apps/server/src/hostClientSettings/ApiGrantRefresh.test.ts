import { expect, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  type ApiGrantAccount,
  type DesktopApiGrantResult,
} from "@t3tools/contracts";
import { applyServerSettingsPatch } from "@t3tools/shared/serverSettings";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";

import { makeApiGrantRefresh, type GrantSettings } from "./ApiGrantRefresh.ts";

const now = Date.parse("2026-12-05T06:00:00Z");
const reading = {
  remainingUsd: 53.3,
  totalUsd: 200,
  startsOn: "2026-11-08",
  expiresOn: "2026-12-08",
  checkedAt: "2026-12-05T06:00:00Z",
};

it.effect(
  "phone entry skips fresh balances, shares a single stale read, and records the host snapshot",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(now);
      const fresh = { ...reading, checkedAt: "2026-12-05T05:45:00Z" };
      const settings = {
        ...DEFAULT_SERVER_SETTINGS,
        apiGrantSnapshots: { yan: { ...reading, checkedAt: "2026-12-05T05:15:00Z" }, sonam: fresh },
      };
      // Widen to the actual server settings shape, including optional grant history.
      let stored: typeof DEFAULT_SERVER_SETTINGS = settings;
      const service: GrantSettings = {
        getSettings: Effect.sync(() => stored),
        updateSettings: (patch) =>
          Effect.sync(() => {
            stored = applyServerSettingsPatch(stored, patch);
            return stored;
          }),
      };
      const calls: ApiGrantAccount[] = [];
      const started = yield* Deferred.make<void>();
      const reply = yield* Deferred.make<DesktopApiGrantResult>();
      const refresh = makeApiGrantRefresh((account) =>
        Effect.sync(() => calls.push(account)).pipe(
          Effect.andThen(Deferred.succeed(started, undefined)),
          Effect.andThen(Deferred.await(reply)),
        ),
      );
      const first = yield* refresh(service).pipe(Effect.forkChild);
      yield* Deferred.await(started);
      // Another paired device opens while the host is still reading.
      yield* refresh(service);
      expect(calls).toEqual(["yan"]);
      yield* Deferred.succeed(reply, { status: "ok", ...reading });
      yield* Fiber.join(first);
      expect(stored.apiGrantSnapshots?.yan).toMatchObject(reading);
      expect(stored.apiGrantSnapshots?.sonam).toEqual(fresh);
      yield* refresh(service);
      expect(calls).toEqual(["yan"]);
    }),
);

it.effect("a missing session retains the last verified balance and throttles retries", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(now);
    const stale = { ...reading, checkedAt: "2026-12-05T05:15:00Z" };
    let stored: typeof DEFAULT_SERVER_SETTINGS = {
      ...DEFAULT_SERVER_SETTINGS,
      apiGrantSnapshots: { yan: stale },
    };
    const service: GrantSettings = {
      getSettings: Effect.sync(() => stored),
      updateSettings: (patch) =>
        Effect.sync(() => {
          stored = applyServerSettingsPatch(stored, patch);
          return stored;
        }),
    };
    const calls: ApiGrantAccount[] = [];
    const refresh = makeApiGrantRefresh((account) =>
      Effect.sync(() => {
        calls.push(account);
        return { status: "sign-in" } as const;
      }),
    );
    yield* refresh(service);
    yield* refresh(service);
    expect(calls).toEqual(["yan", "sonam"]);
    expect(stored.apiGrantSnapshots).toEqual({ yan: stale });
    yield* TestClock.adjust("30 minutes");
    yield* refresh(service);
    expect(calls).toEqual(["yan", "sonam", "yan", "sonam"]);
  }),
);
