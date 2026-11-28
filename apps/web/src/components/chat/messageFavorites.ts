import type { ScopedThreadRef } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { useSyncExternalStore } from "react";

import {
  readLocalStorageValue,
  subscribeLocalStorageKey,
  writeLocalStorageValue,
} from "~/hooks/useLocalStorage";

// Starred messages live in this device's storage, one key per thread. No server state holds
// per-message marks, so they do not follow the user to another device or browser.
const STORAGE_PREFIX = "t3code:message-favorites:v1:";
const StoredFavoriteIds = Schema.NullOr(Schema.Array(Schema.String));
const NO_FAVORITES: ReadonlySet<string> = new Set();

// One decoded set per key, so every reader of a thread gets the same object until it changes.
const cache = new Map<string, ReadonlySet<string>>();
const subscriptions = new Map<string, { listeners: Set<() => void>; stop: () => void }>();

export function messageFavoritesKey(
  threadRef: Pick<ScopedThreadRef, "environmentId" | "threadId"> | null | undefined,
): string | null {
  return threadRef ? `${STORAGE_PREFIX}${threadRef.environmentId}:${threadRef.threadId}` : null;
}

export function readMessageFavorites(key: string | null): ReadonlySet<string> {
  if (key === null) return NO_FAVORITES;
  const cached = cache.get(key);
  if (cached) return cached;
  const ids = readLocalStorageValue(key, null, StoredFavoriteIds);
  const favorites = ids === null || ids.length === 0 ? NO_FAVORITES : new Set(ids);
  cache.set(key, favorites);
  return favorites;
}

function subscribeMessageFavorites(key: string | null, listener: () => void): () => void {
  if (key === null) return () => {};
  let subscription = subscriptions.get(key);
  if (!subscription) {
    const listeners = new Set<() => void>();
    // Hears this tab's writes and other tabs', so each change decodes once.
    const stop = subscribeLocalStorageKey(key, () => {
      cache.delete(key);
      for (const notify of listeners) notify();
    });
    subscription = { listeners, stop };
    subscriptions.set(key, subscription);
  }
  const { listeners } = subscription;
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0 || subscriptions.get(key) !== subscription) return;
    subscription.stop();
    subscriptions.delete(key);
    // Unwatched, another tab's write would leave the cached set stale.
    cache.delete(key);
  };
}

export function toggleMessageFavorite(key: string | null, messageId: string): void {
  if (key === null) return;
  const next = new Set(readMessageFavorites(key));
  if (next.has(messageId)) next.delete(messageId);
  else next.add(messageId);
  cache.delete(key);
  writeLocalStorageValue(key, next.size === 0 ? null : [...next], null, StoredFavoriteIds);
}

export function useMessageFavorites(key: string | null): ReadonlySet<string> {
  return useSyncExternalStore(
    (listener) => subscribeMessageFavorites(key, listener),
    () => readMessageFavorites(key),
    () => NO_FAVORITES,
  );
}

export function useIsMessageFavorite(key: string | null, messageId: string): boolean {
  return useMessageFavorites(key).has(messageId);
}
