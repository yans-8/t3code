import {
  EMAIL_CARD_STATES,
  type EmailCardState,
} from "@t3tools/client-runtime/personal/email-cards";
import { useSyncExternalStore } from "react";

// What one phone remembers about a thread's messages: answered email cards, starred messages and
// the pinned reply. Like the web's browser storage, none of it reaches the server or another
// device. Each key holds one small JSON value, read once and then served from memory.

type KeyValueStore = typeof import("expo-sqlite/kv-store").default;
let keyValueStore: KeyValueStore | null | undefined;

// Required on first use: the SQLite store opens only once a thread reads a mark, and tests that
// render the feed without the native module keep the marks in memory.
function storage(): KeyValueStore | null {
  if (keyValueStore === undefined) {
    try {
      keyValueStore = (require("expo-sqlite/kv-store") as { default: KeyValueStore }).default;
    } catch {
      keyValueStore = null;
    }
  }
  return keyValueStore;
}

const cache = new Map<string, unknown>();
const listeners = new Map<string, Set<() => void>>();

export function readDeviceMark(key: string): unknown {
  if (cache.has(key)) return cache.get(key);
  let value: unknown = null;
  try {
    const stored = storage()?.getItemSync(key) ?? null;
    value = stored === null ? null : (JSON.parse(stored) as unknown);
  } catch {
    value = null;
  }
  cache.set(key, value);
  return value;
}

export function writeDeviceMark(key: string, value: unknown): void {
  if (cache.has(key) && Object.is(cache.get(key), value)) return;
  cache.set(key, value);
  try {
    if (value === null) storage()?.removeItemSync(key);
    else storage()?.setItemSync(key, JSON.stringify(value));
  } catch {
    // Memory keeps the change for this session when the device store refuses it.
  }
  for (const listener of listeners.get(key) ?? []) listener();
}

export function subscribeDeviceMark(key: string, listener: () => void): () => void {
  let set = listeners.get(key);
  if (!set) {
    set = new Set();
    listeners.set(key, set);
  }
  set.add(listener);
  return () => {
    set.delete(listener);
    if (set.size === 0) listeners.delete(key);
  };
}

const decoded = new Map<string, { readonly raw: unknown; readonly value: unknown }>();

/** One decoded value per stored value, so every reader gets the same object until it changes. */
function readDecoded<T>(key: string, decode: (raw: unknown) => T): T {
  const raw = readDeviceMark(key);
  const previous = decoded.get(key);
  if (previous && previous.raw === raw) return previous.value as T;
  const value = decode(raw);
  decoded.set(key, { raw, value });
  return value;
}

export function useStoredValue<T>(key: string | null, decode: (raw: unknown) => T, empty: T): T {
  return useSyncExternalStore(
    (listener) => (key === null ? () => {} : subscribeDeviceMark(key, listener)),
    () => (key === null ? empty : readDecoded(key, decode)),
  );
}

// Email cards: which cards in a thread were already answered, so a reopened thread keeps them.
const NO_STATES: Readonly<Record<string, EmailCardState>> = {};
const isCardState = (value: unknown): value is EmailCardState =>
  typeof value === "string" && (EMAIL_CARD_STATES as ReadonlyArray<string>).includes(value);

function decodeCardStates(raw: unknown): Readonly<Record<string, EmailCardState>> {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return NO_STATES;
  const states: Record<string, EmailCardState> = {};
  for (const [key, value] of Object.entries(raw)) if (isCardState(value)) states[key] = value;
  return states;
}

export const emailCardStatesKey = (threadKey: string) => `t3code:email-cards:v1:${threadKey}`;

export function useEmailCardStates(threadKey: string): Readonly<Record<string, EmailCardState>> {
  return useStoredValue(emailCardStatesKey(threadKey), decodeCardStates, NO_STATES);
}

export function updateEmailCardStates(
  threadKey: string,
  update: (
    current: Readonly<Record<string, EmailCardState>>,
  ) => Readonly<Record<string, EmailCardState>>,
): void {
  const key = emailCardStatesKey(threadKey);
  const next = update(readDecoded(key, decodeCardStates));
  writeDeviceMark(key, Object.keys(next).length === 0 ? null : next);
}

// Starred messages: per thread, per device, as on the web.
const NO_STARS: ReadonlySet<string> = new Set();

function decodeStars(raw: unknown): ReadonlySet<string> {
  if (!Array.isArray(raw)) return NO_STARS;
  const ids = raw.filter((id): id is string => typeof id === "string");
  return ids.length === 0 ? NO_STARS : new Set(ids);
}

export const starredMessagesKey = (environmentId: string, threadId: string) =>
  `t3code:message-favorites:v1:${environmentId}:${threadId}`;

export function useStarredMessages(environmentId: string, threadId: string): ReadonlySet<string> {
  return useStoredValue(starredMessagesKey(environmentId, threadId), decodeStars, NO_STARS);
}

export function toggleStarredMessage(
  environmentId: string,
  threadId: string,
  messageId: string,
): void {
  const key = starredMessagesKey(environmentId, threadId);
  const next = new Set(readDecoded(key, decodeStars));
  if (next.has(messageId)) next.delete(messageId);
  else next.add(messageId);
  writeDeviceMark(key, next.size === 0 ? null : [...next]);
}

// The pinned reply: one per thread, read live from the thread by its turn item id.
const decodePin = (raw: unknown): string | null =>
  typeof raw === "string" && raw.length > 0 ? raw : null;

export const pinnedReplyKey = (threadKey: string) => `t3code:pinned-reply:v1:${threadKey}`;

export function usePinnedReply(threadKey: string): string | null {
  return useStoredValue(pinnedReplyKey(threadKey), decodePin, null);
}

export function setPinnedReply(threadKey: string, itemId: string | null): void {
  writeDeviceMark(pinnedReplyKey(threadKey), itemId);
}

/** For tests: the stored value behind a key, as this session holds it. */
export const readDeviceMarkForTest = (key: string): unknown => readDeviceMark(key);
