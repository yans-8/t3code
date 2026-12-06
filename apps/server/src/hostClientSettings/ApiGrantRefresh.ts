import type { ApiGrantAccount, DesktopApiGrantResult } from "@t3tools/contracts";
import { dueApiGrantAccounts } from "@t3tools/shared/apiGrants";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { ServerSettingsService } from "../serverSettings.ts";

export type GrantSettings = Pick<
  ServerSettingsService["Service"],
  "getSettings" | "updateSettings"
>;

/** One coordinator per desktop host, not per client or WebSocket. The desktop's
 * reader also shares its in-flight/cache state with the local Usage screen. */
export function makeApiGrantRefresh(
  read: (account: ApiGrantAccount) => Effect.Effect<DesktopApiGrantResult>,
) {
  const attemptedAt: Partial<Record<ApiGrantAccount, number>> = {};
  return (settings: GrantSettings) =>
    Effect.gen(function* () {
      const snapshots = (yield* settings.getSettings).apiGrantSnapshots;
      if (snapshots === null) return;
      const now = yield* Clock.currentTimeMillis;
      const accounts = dueApiGrantAccounts(snapshots, now, attemptedAt);
      // Claim every due account before the asynchronous reads, so concurrent
      // iPhone/Web requests cannot each start their own check.
      for (const account of accounts) attemptedAt[account] = now;
      for (const account of accounts) {
        const result = yield* read(account);
        if (result.status !== "ok") continue;
        const { status: _, ...reading } = result;
        yield* settings
          .updateSettings({ recordApiGrantReading: { account, reading } })
          .pipe(
            Effect.catchCause(() =>
              Effect.logWarning("could not save an API credit grant balance"),
            ),
          );
      }
    }).pipe(
      Effect.catchCause(() => Effect.logWarning("could not refresh API credit grant balances")),
    );
}
