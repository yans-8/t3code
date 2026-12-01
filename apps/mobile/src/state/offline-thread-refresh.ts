import { AsyncResult } from "effect/reactivity";
import * as Network from "expo-network";

import { isAppActive, subscribeAppState } from "../lib/appState";
import { appAtomRegistry } from "./atom-registry";
import { clearClientCacheAtom } from "./client-cache-state";
import { downloadOfflineThreadsAtom } from "./offline-thread-download";
import { mobilePreferencesAtom } from "./preferences";
import { connectedEnvironmentIdsAtom } from "./presentation";

const REFRESH_INTERVAL_MS = 30 * 60 * 1_000;

export function installOfflineThreadRefresh(): () => void {
  let networkSubscription: ReturnType<typeof Network.addNetworkStateListener> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let controller: AbortController | undefined;
  let onWifi = false;

  const update = () => {
    if (!onWifi || !isAppActive() || !appAtomRegistry.get(connectedEnvironmentIdsAtom).length) {
      clearTimeout(timer);
      timer = undefined;
      controller?.abort();
      controller = undefined;
      return;
    }

    if (
      timer !== undefined ||
      appAtomRegistry.get(downloadOfflineThreadsAtom).waiting ||
      appAtomRegistry.get(clearClientCacheAtom).waiting
    ) {
      return;
    }

    timer = setTimeout(() => {
      timer = undefined;
      update();
    }, REFRESH_INTERVAL_MS);
    controller = new AbortController();
    appAtomRegistry.set(downloadOfflineThreadsAtom, { scope: "all", signal: controller.signal });
  };

  const stopObservingNetwork = () => {
    networkSubscription?.remove();
    networkSubscription = undefined;
    onWifi = false;
    update();
  };

  const observeNetwork = () => {
    const preferences = appAtomRegistry.get(mobilePreferencesAtom);
    if (
      !isAppActive() ||
      !AsyncResult.isSuccess(preferences) ||
      preferences.value.refreshOfflineThreadsOnWifi !== true
    ) {
      stopObservingNetwork();
      return;
    }
    if (networkSubscription) return;

    let receivedChange = false;
    const record = (state: Network.NetworkState) => {
      onWifi = state.isConnected === true && state.type === Network.NetworkStateType.WIFI;
      update();
    };
    const subscription = Network.addNetworkStateListener((state) => {
      if (networkSubscription !== subscription) return;
      receivedChange = true;
      record(state);
    });
    networkSubscription = subscription;
    void Network.getNetworkStateAsync().then(
      (state) => {
        if (networkSubscription === subscription && !receivedChange) record(state);
      },
      () => undefined,
    );
  };

  const unsubscribe = [
    appAtomRegistry.subscribe(connectedEnvironmentIdsAtom, update),
    appAtomRegistry.subscribe(downloadOfflineThreadsAtom, update),
    appAtomRegistry.subscribe(clearClientCacheAtom, update),
    appAtomRegistry.subscribe(mobilePreferencesAtom, observeNetwork, { immediate: true }),
    subscribeAppState(observeNetwork),
  ];
  return () => {
    for (const release of unsubscribe) release();
    stopObservingNetwork();
  };
}
