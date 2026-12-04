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

const DAY = 24 * 60 * 60_000;
const STALE_AFTER = DAY;

type Snapshot = NonNullable<ClientSettings["apiGrantSnapshots"]["yan"]>;

/**
 * Credit that will lapse if spending carries on as it has. Uses the rate since an earlier reading,
 * else the average since the grant began; says nothing until there is half a day or two days of it.
 */
export function grantProjection(snapshot: Snapshot | undefined, now: number) {
  if (!snapshot) return null;
  const { remainingUsd, totalUsd, earlier } = snapshot;
  const checkedAt = Date.parse(snapshot.checkedAt);
  const endsAt = Date.parse(snapshot.expiresOn ?? "");
  const startsAt = Date.parse(snapshot.startsOn ?? "");
  if (totalUsd === undefined || !(endsAt > now) || !(checkedAt < endsAt) || remainingUsd <= 0)
    return null;
  const sinceEarlier = (checkedAt - Date.parse(earlier?.checkedAt ?? "")) / DAY;
  const sinceStart = (checkedAt - startsAt) / DAY;
  const perDayUsd =
    earlier && sinceEarlier >= 0.5
      ? Math.max(0, earlier.remainingUsd - remainingUsd) / sinceEarlier
      : sinceStart >= 2
        ? Math.max(0, totalUsd - remainingUsd) / sinceStart
        : null;
  if (perDayUsd === null) return null;
  const unusedUsd = remainingUsd - perDayUsd * ((endsAt - checkedAt) / DAY);
  if (unusedUsd < Math.max(5, totalUsd * 0.05)) return null;
  return { unusedUsd, perDayUsd, neededPerDayUsd: remainingUsd / ((endsAt - now) / DAY) };
}

/** Keeps the older reading until the last one is a day old, so quick refreshes don't erase the rate. */
export function earlierReading(previous: Snapshot | undefined, next: Snapshot) {
  if (
    !previous ||
    previous.startsOn !== next.startsOn ||
    previous.expiresOn !== next.expiresOn ||
    next.remainingUsd > previous.remainingUsd
  )
    return undefined;
  return previous.earlier && Date.parse(next.checkedAt) - Date.parse(previous.checkedAt) < DAY
    ? previous.earlier
    : { remainingUsd: previous.remainingUsd, checkedAt: previous.checkedAt };
}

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
      projection: grantProjection(snapshot, now),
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
        const next = {
          remainingUsd: result.remainingUsd,
          checkedAt: result.checkedAt,
          ...(result.expiresOn ? { expiresOn: result.expiresOn } : {}),
          ...(result.startsOn && result.totalUsd !== undefined
            ? { startsOn: result.startsOn, totalUsd: result.totalUsd }
            : {}),
        };
        const snapshots = getClientSettings().apiGrantSnapshots;
        const earlier = earlierReading(snapshots[account], next);
        await persistClientSettingsPatch({
          apiGrantSnapshots: {
            ...snapshots,
            [account]: earlier ? { ...next, earlier } : next,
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
