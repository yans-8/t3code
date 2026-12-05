import type { ApiGrantAccount, ApiGrantSnapshots } from "@t3tools/contracts";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { API_GRANT_ACCOUNTS, apiGrantRows, dueApiGrantAccounts } from "@t3tools/shared/apiGrants";
import { useSyncExternalStore } from "react";

import { usePrimarySettings } from "../../hooks/useSettings";
import { appAtomRegistry } from "../../rpc/atomRegistry";
import { readPrimaryEnvironmentId } from "../../state/environments";
import { serverEnvironment } from "../../state/server";

export type { ApiGrantAccount };

/** The host keeps the balances, so the phone shows the same grants. */
export function useApiGrants(now: number) {
  return apiGrantRows(
    usePrimarySettings((settings) => settings.apiGrantSnapshots),
    now,
  );
}

interface RefreshState {
  readonly refreshing: boolean;
  readonly failed: Partial<Record<ApiGrantAccount, "sign-in" | "unavailable">>;
}

let state: RefreshState = { refreshing: false, failed: {} };
const listeners = new Set<() => void>();
const attemptedAt: Partial<Record<ApiGrantAccount, number>> = {};
const setState = (next: RefreshState) => {
  state = next;
  for (const listener of listeners) listener();
};

export const useApiGrantRefresh = () =>
  useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
    () => state,
  );

/** Page entry skips fresh accounts. Explicit Refresh ignores the throttle. */
export async function refreshStaleApiGrants(snapshots: ApiGrantSnapshots): Promise<void> {
  return refreshApiGrants(dueApiGrantAccounts(snapshots, Date.now(), attemptedAt), false, true);
}

export async function refreshApiGrants(
  accounts: readonly ApiGrantAccount[] = API_GRANT_ACCOUNTS.map(([account]) => account),
  connect = false,
  automatic = false,
): Promise<void> {
  const bridge = window.desktopBridge;
  const environmentId = readPrimaryEnvironmentId();
  if (!bridge?.refreshDiaApiGrant || !environmentId || state.refreshing || accounts.length === 0)
    return;
  const failed = { ...state.failed };
  for (const account of accounts) delete failed[account];
  setState({ refreshing: true, failed });
  for (const account of accounts) {
    attemptedAt[account] = Date.now();
    let failure: "sign-in" | "unavailable" | null = null;
    try {
      const result = await bridge.refreshDiaApiGrant(account, connect, automatic);
      if (result.status === "ok") {
        const saved = await runAtomCommand(
          appAtomRegistry,
          serverEnvironment.updateSettings,
          {
            environmentId,
            input: {
              patch: {
                recordApiGrantReading: {
                  account,
                  reading: {
                    remainingUsd: result.remainingUsd,
                    checkedAt: result.checkedAt,
                    ...(result.expiresOn ? { expiresOn: result.expiresOn } : {}),
                    ...(result.startsOn && result.totalUsd !== undefined
                      ? { startsOn: result.startsOn, totalUsd: result.totalUsd }
                      : {}),
                  },
                },
              },
            },
          },
          { reportFailure: false },
        );
        if (saved._tag !== "Success") failure = "unavailable";
      } else {
        failure = result.status;
      }
    } catch {
      failure = "unavailable";
    }
    if (failure) setState({ ...state, failed: { ...state.failed, [account]: failure } });
  }
  setState({ ...state, refreshing: false });
}
