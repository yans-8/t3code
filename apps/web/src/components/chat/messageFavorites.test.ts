import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  messageFavoritesKey,
  readMessageFavorites,
  toggleMessageFavorite,
} from "./messageFavorites";

const threadRef = (threadId: string) => ({
  environmentId: EnvironmentId.make("env-1"),
  threadId: ThreadId.make(threadId),
});

describe("message favorites", () => {
  it("keys favorites by environment and thread", () => {
    expect(messageFavoritesKey(threadRef("thread-1"))).toBe(
      "t3code:message-favorites:v1:env-1:thread-1",
    );
    expect(messageFavoritesKey(null)).toBeNull();
    expect(readMessageFavorites(null).size).toBe(0);
  });

  it("stars and unstars a message, keeping other threads apart", () => {
    const key = messageFavoritesKey(threadRef("thread-toggle"));
    const otherKey = messageFavoritesKey(threadRef("thread-other"));
    toggleMessageFavorite(key, "message-1");
    toggleMessageFavorite(key, "message-2");
    expect([...readMessageFavorites(key)]).toEqual(["message-1", "message-2"]);
    expect(readMessageFavorites(otherKey).size).toBe(0);

    toggleMessageFavorite(key, "message-1");
    expect([...readMessageFavorites(key)]).toEqual(["message-2"]);
    toggleMessageFavorite(key, "message-2");
    expect(readMessageFavorites(key).size).toBe(0);
  });

  it("returns the same set until the thread's favorites change", () => {
    const key = messageFavoritesKey(threadRef("thread-identity"));
    toggleMessageFavorite(key, "message-1");
    const first = readMessageFavorites(key);
    expect(readMessageFavorites(key)).toBe(first);
    toggleMessageFavorite(key, "message-2");
    expect(readMessageFavorites(key)).not.toBe(first);
  });
});
