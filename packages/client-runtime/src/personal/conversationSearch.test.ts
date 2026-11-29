import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  canSearchConversations,
  conversationSearchResultAction,
  searchableConversationQuery,
} from "./conversationSearch.ts";

const env = EnvironmentId.make("env-1");

describe("searchableConversationQuery", () => {
  it("trims and needs two characters", () => {
    expect(searchableConversationQuery("  kusshi  ")).toBe("kusshi");
    expect(canSearchConversations(" a ")).toBe(false);
    expect(canSearchConversations("ab")).toBe(true);
    expect(searchableConversationQuery("x".repeat(500))).toHaveLength(200);
  });
});

describe("conversationSearchResultAction", () => {
  it("opens T3 thread links in the searched environment when the link names none", () => {
    expect(
      conversationSearchResultAction({ id: "t3:abc", url: "t3-thread://v1/thread-1" }, env),
    ).toMatchObject({ kind: "thread", environmentId: env, threadId: "thread-1" });
  });

  it("opens other links and copies the id of a result without one", () => {
    expect(
      conversationSearchResultAction({ id: "claude:1", url: "https://example.com/c/1" }, env),
    ).toEqual({ kind: "link", url: "https://example.com/c/1" });
    expect(conversationSearchResultAction({ id: "codex:9", url: null }, env)).toEqual({
      kind: "copy-id",
      id: "codex:9",
    });
    expect(conversationSearchResultAction({ id: null, url: null }, env)).toEqual({ kind: "none" });
  });
});
