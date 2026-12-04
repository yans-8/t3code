import type { ClientSettings } from "@t3tools/contracts/settings";
import { useSyncExternalStore } from "react";

import {
  getClientSettings,
  persistClientSettingsPatch,
  useClientSettings,
} from "../../hooks/useSettings";

export type ApiGrantAccount = "yan" | "sonam";
const API_GRANT_ACCOUNTS = [
  ["yan", "Yan"],
  ["sonam", "Sonam"],
] as const;

const STALE_AFTER = 24 * 60 * 60_000;

function apiGrants(snapshots: ClientSettings["apiGrantSnapshots"], now: number) {
  return API_GRANT_ACCOUNTS.map(([id, label]) => {
    const snapshot = snapshots[id];
    const checkedAt = Date.parse(snapshot?.checkedAt ?? "");
    const endsAt = Date.parse(snapshot?.expiresOn ?? "");
    const startsAt = Date.parse(snapshot?.startsOn ?? "");
    const recorded = snapshot !== undefined && Number.isFinite(checkedAt);
    const total = snapshot?.totalUsd;
    const measured =
      recorded &&
      total !== undefined &&
      total > 0 &&
      snapshot.remainingUsd <= total &&
      checkedAt >= startsAt &&
      checkedAt < endsAt;
    return {
      id,
      label,
      remainingUsd: recorded ? snapshot.remainingUsd : null,
      totalUsd: measured ? total : null,
      startsAt: measured ? startsAt : null,
      endsAt: Number.isFinite(endsAt) ? endsAt : null,
      checkedAt: recorded ? checkedAt : null,
      stale: recorded && now - checkedAt > STALE_AFTER,
    };
  });
}

export function useApiGrants(now: number) {
  return apiGrants(
    useClientSettings((settings) => settings.apiGrantSnapshots),
    now,
  );
}

interface RefreshState {
  readonly refreshing: boolean;
  readonly failed: Partial<Record<ApiGrantAccount, "sign-in" | "unavailable">>;
}

let state: RefreshState = { refreshing: false, failed: {} };
const listeners = new Set<() => void>();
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

/** Reads both balances through the desktop app. Only an explicit Refresh calls this. */
export async function refreshApiGrants(): Promise<void> {
  const bridge = window.desktopBridge;
  if (!bridge?.refreshDiaApiGrant || state.refreshing) return;
  setState({ refreshing: true, failed: {} });
  for (const [account] of API_GRANT_ACCOUNTS) {
    let failure: "sign-in" | "unavailable" | null = null;
    try {
      const result = await bridge.refreshDiaApiGrant(account);
      if (result.status === "ok") {
        await persistClientSettingsPatch({
          apiGrantSnapshots: {
            ...getClientSettings().apiGrantSnapshots,
            [account]: {
              remainingUsd: result.remainingUsd,
              checkedAt: result.checkedAt,
              ...(result.expiresOn ? { expiresOn: result.expiresOn } : {}),
              ...(result.startsOn && result.totalUsd !== undefined
                ? { startsOn: result.startsOn, totalUsd: result.totalUsd }
                : {}),
            },
          },
        });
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
