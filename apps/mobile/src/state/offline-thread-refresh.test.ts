import * as Network from "expo-network";
import { AsyncResult, Atom } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { appAtomRegistry } from "./atom-registry";
import { clearClientCacheAtom } from "./client-cache-state";
import { installOfflineThreadRefresh } from "./offline-thread-refresh";
import { mobilePreferencesAtom } from "./preferences";
import { connectedEnvironmentIdsAtom } from "./presentation";

const mocks = vi.hoisted(() => ({
  isAppActive: vi.fn(),
  subscribeAppState: vi.fn(),
  addNetworkStateListener: vi.fn(),
  getNetworkStateAsync: vi.fn(),
  download: vi.fn(),
}));

vi.mock("../lib/appState", () => ({
  isAppActive: mocks.isAppActive,
  subscribeAppState: mocks.subscribeAppState,
}));
vi.mock("expo-network", () => ({
  NetworkStateType: { WIFI: "WIFI", CELLULAR: "CELLULAR" },
  addNetworkStateListener: mocks.addNetworkStateListener,
  getNetworkStateAsync: mocks.getNetworkStateAsync,
}));
vi.mock("./atom-registry", async () => {
  const { AtomRegistry } = await import("effect/reactivity");
  return { appAtomRegistry: AtomRegistry.make() };
});
vi.mock("./preferences", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  return { mobilePreferencesAtom: Atom.make(AsyncResult.success({})) };
});
vi.mock("./presentation", async () => {
  const { Atom } = await import("effect/reactivity");
  return { connectedEnvironmentIdsAtom: Atom.make(["fixture"]) };
});
vi.mock("./offline-thread-download", async () => {
  const { Atom } = await import("effect/reactivity");
  return { downloadOfflineThreadsAtom: Atom.writable(() => ({ waiting: false }), mocks.download) };
});
vi.mock("./client-cache-state", async () => {
  const { Atom } = await import("effect/reactivity");
  return { clearClientCacheAtom: Atom.make({ waiting: false }) };
});

it("starts only on foreground Wi-Fi and cancels automatic downloads when eligibility changes", async () => {
  vi.useFakeTimers();
  mocks.isAppActive.mockReturnValue(true);
  let appStateChanged = () => {};
  mocks.subscribeAppState.mockImplementation((listener: () => void) => {
    appStateChanged = listener;
    return () => {};
  });
  let networkChanged = (_state: Network.NetworkState) => {};
  mocks.addNetworkStateListener.mockImplementation((listener: typeof networkChanged) => {
    networkChanged = listener;
    return { remove: vi.fn() };
  });
  const wifi = { type: Network.NetworkStateType.WIFI, isConnected: true };
  const cellular = { type: Network.NetworkStateType.CELLULAR, isConnected: true };
  mocks.getNetworkStateAsync.mockResolvedValue(cellular);
  const preferences = mobilePreferencesAtom as Atom.Writable<
    AsyncResult.AsyncResult<{ refreshOfflineThreadsOnWifi?: boolean }>
  >;
  const connected = connectedEnvironmentIdsAtom as unknown as Atom.Writable<ReadonlyArray<string>>;
  const clearCache = clearClientCacheAtom as unknown as Atom.Writable<{ waiting: boolean }>;
  const stop = installOfflineThreadRefresh();
  try {
    expect(mocks.addNetworkStateListener).not.toHaveBeenCalled();

    appAtomRegistry.set(preferences, AsyncResult.success({ refreshOfflineThreadsOnWifi: true }));
    await Promise.resolve();
    expect(mocks.download).not.toHaveBeenCalled();

    appAtomRegistry.set(connected, []);
    networkChanged(wifi);
    expect(mocks.download).not.toHaveBeenCalled();
    appAtomRegistry.set(connected, ["fixture"]);
    expect(mocks.download).toHaveBeenCalledTimes(1);
    const request = mocks.download.mock.calls[0]?.[1] as { scope: string; signal: AbortSignal };
    expect(request.scope).toBe("all");
    const { signal } = request;
    expect(signal.aborted).toBe(false);

    networkChanged(cellular);
    expect(signal.aborted).toBe(true);
    vi.advanceTimersByTime(30 * 60 * 1_000);
    expect(mocks.download).toHaveBeenCalledTimes(1);

    appAtomRegistry.set(clearCache, { waiting: true });
    networkChanged(wifi);
    expect(mocks.download).toHaveBeenCalledTimes(1);
    appAtomRegistry.set(clearCache, { waiting: false });
    expect(mocks.download).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(30 * 60 * 1_000);
    expect(mocks.download).toHaveBeenCalledTimes(3);

    mocks.isAppActive.mockReturnValue(false);
    appStateChanged();
    expect(
      (mocks.download.mock.calls[2]?.[1] as { signal: AbortSignal } | undefined)?.signal.aborted,
    ).toBe(true);
    networkChanged(wifi);
    vi.advanceTimersByTime(30 * 60 * 1_000);
    expect(mocks.download).toHaveBeenCalledTimes(3);
  } finally {
    stop();
    vi.useRealTimers();
  }
});
