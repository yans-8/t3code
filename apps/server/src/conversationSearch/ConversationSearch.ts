// oxlint-disable effecttsgo/node-builtin-import -- Node built-ins are needed at this boundary.
import * as NodePath from "node:path";

import {
  CONVERSATION_SEARCH_RESULT_LIMIT,
  ConversationSearchError,
  type ConversationSearchInput,
  type ConversationSearchResult,
  type ConversationSearchResults,
  type EnvironmentId,
} from "@t3tools/contracts";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { parseThreadLinkHref, threadLinkHref } from "@t3tools/shared/threadLinks";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import type { ThreadSearch, ThreadSearchHit } from "../orchestration-v2/ThreadSearch.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";

const TIMEOUT = "30 seconds";
const MAX_OUTPUT_BYTES = 1024 * 1024;
// Schemes that would run or read something when opened instead of naming a conversation.
const REFUSED_URL_PROTOCOLS = new Set(["javascript:", "data:", "file:", "blob:", "vbscript:"]);

export class ConversationSearch extends Context.Service<
  ConversationSearch,
  {
    /** Runs the configured command with the query as its only argument and reads its JSON. */
    readonly search: (
      input: ConversationSearchInput,
    ) => Effect.Effect<ConversationSearchResults, ConversationSearchError>;
  }
>()("t3/conversationSearch/ConversationSearch") {}

const boundedText = (value: unknown, maxLength: number): string | null => {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/gu, " ").trim();
  if (text.length === 0) return null;
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1).trimEnd()}…`;
};

const openableUrl = (value: unknown): string | null => {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value.trim());
    return REFUSED_URL_PROTOCOLS.has(url.protocol) ? null : url.href;
  } catch {
    return null;
  }
};

const decodeResult = (value: unknown): ConversationSearchResult | null => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const entry = value as Record<string, unknown>;
  const id = boundedText(entry.id, 300);
  const snippet = boundedText(entry.snippet, 400);
  const title =
    boundedText(entry.title, 200) ?? (snippet === null ? id : boundedText(snippet, 200));
  if (title === null) return null;
  return {
    id,
    title,
    source: boundedText(entry.source, 60),
    date: boundedText(entry.date, 64),
    snippet,
    url: openableUrl(entry.url),
  };
};

/** Entries that do not fit the contract are dropped one at a time, so one bad row costs only itself. */
const decodeJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));

const decodeOutput = (stdout: string) =>
  decodeJson(stdout).pipe(
    Effect.mapError((cause) => new ConversationSearchError({ reason: "invalid-output", cause })),
    Effect.flatMap((parsed) => {
      const entries = Array.isArray(parsed)
        ? parsed
        : typeof parsed === "object" && parsed !== null && "results" in parsed
          ? (parsed as { readonly results: unknown }).results
          : undefined;
      if (!Array.isArray(entries)) {
        return Effect.fail(new ConversationSearchError({ reason: "invalid-output" }));
      }
      const results: ConversationSearchResult[] = [];
      for (const entry of entries) {
        const result = decodeResult(entry);
        if (result !== null) results.push(result);
        if (results.length === CONVERSATION_SEARCH_RESULT_LIMIT) break;
      }
      return Effect.succeed({ results });
    }),
  );

function mergeResults(
  environmentId: EnvironmentId,
  live: ReadonlyArray<ThreadSearchHit>,
  indexed: ReadonlyArray<ConversationSearchResult>,
): ConversationSearchResults {
  const current = live.map((hit): ConversationSearchResult => ({
    id: `t3:${environmentId}_${hit.threadId}`,
    title: hit.title,
    source: "T3 Code",
    date: hit.messageCreatedAt ?? null,
    snippet: hit.snippet ?? null,
    ...(hit.messageId === undefined ? {} : { messageId: hit.messageId }),
    url: threadLinkHref({ environmentId, threadId: hit.threadId }),
  }));
  const results: ConversationSearchResult[] = [];
  const seen = new Set<string>();
  const add = (result: ConversationSearchResult | undefined) => {
    if (!result || results.length >= CONVERSATION_SEARCH_RESULT_LIMIT) return;
    const thread = result.url === null ? null : parseThreadLinkHref(result.url);
    const key = thread
      ? threadLinkHref({
          environmentId: thread.environmentId ?? environmentId,
          threadId: thread.threadId,
        })
      : (result.url ?? result.id ?? JSON.stringify([result.title, result.date, result.source]));
    if (seen.has(key)) return;
    seen.add(key);
    results.push(result);
  };
  // Use the current title and snippet if the index also matched this thread.
  for (let index = 0; index < Math.max(current.length, indexed.length); index++) {
    add(current[index]);
    const historical = indexed[index];
    const thread = historical?.url ? parseThreadLinkHref(historical.url) : null;
    const liveResult =
      thread && (thread.environmentId === null || thread.environmentId === environmentId)
        ? current.find(
            (result) => result.url === threadLinkHref({ environmentId, threadId: thread.threadId }),
          )
        : undefined;
    add(liveResult ?? historical);
  }
  return { results };
}

export const searchCombined = Effect.fn("ConversationSearch.searchCombined")(function* (
  input: ConversationSearchInput,
  environmentId: EnvironmentId,
  liveSearch: ThreadSearch["Service"]["searchThreads"],
  indexedSearch: ConversationSearch["Service"]["search"],
) {
  const liveInput = { query: input.query, includeArchived: true, withMessageAnchors: true };
  if (input.liveOnly === true) {
    const live = yield* liveSearch(liveInput).pipe(
      Effect.mapError((cause) => new ConversationSearchError({ reason: "failed", cause })),
    );
    return mergeResults(environmentId, live.matches, []);
  }
  if (input.indexedOnly === true) return yield* indexedSearch(input);
  const [live, indexed] = yield* Effect.all(
    [
      liveSearch(liveInput).pipe(
        Effect.tapError((cause) => Effect.logWarning("Live conversation search failed", cause)),
        Effect.orElseSucceed(() => ({ matches: [] })),
      ),
      indexedSearch(input).pipe(Effect.result),
    ],
    { concurrency: 2 },
  );
  if (indexed._tag === "Failure" && live.matches.length === 0) return yield* indexed.failure;
  return mergeResults(
    environmentId,
    live.matches,
    indexed._tag === "Success" ? indexed.success.results : [],
  );
});

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const processRunner = yield* ProcessRunner.ProcessRunner;

  const search = Effect.fn("ConversationSearch.search")(function* (input: ConversationSearchInput) {
    const configured = (yield* settings.getSettings.pipe(
      Effect.mapError((cause) => new ConversationSearchError({ reason: "failed", cause })),
    )).conversationSearchCommand;
    if (configured === "") {
      return yield* new ConversationSearchError({ reason: "not-configured" });
    }
    const home = yield* HostProcess.HomeDirectory;
    const command = expandHomePath(configured, home);
    // An absolute path runs exactly the program the owner chose, never a PATH lookup.
    if (!NodePath.isAbsolute(command)) {
      return yield* new ConversationSearchError({ reason: "invalid-command" });
    }
    const output = yield* processRunner
      .run({
        command,
        args: [input.query],
        cwd: home,
        timeout: TIMEOUT,
        maxOutputBytes: MAX_OUTPUT_BYTES,
      })
      .pipe(
        Effect.catchTags({
          ProcessTimeoutError: (cause) =>
            Effect.fail(new ConversationSearchError({ reason: "timed-out", cause })),
          ProcessOutputLimitError: (cause) =>
            Effect.fail(new ConversationSearchError({ reason: "output-too-large", cause })),
          ProcessSpawnError: (cause) =>
            Effect.fail(new ConversationSearchError({ reason: "failed", cause })),
          ProcessStdinError: (cause) =>
            Effect.fail(new ConversationSearchError({ reason: "failed", cause })),
          ProcessReadError: (cause) =>
            Effect.fail(new ConversationSearchError({ reason: "failed", cause })),
        }),
      );
    if (output.code !== 0) {
      return yield* new ConversationSearchError({
        reason: "failed",
        ...(output.code === null ? {} : { exitCode: Number(output.code) }),
      });
    }
    return yield* decodeOutput(output.stdout);
  });

  return ConversationSearch.of({ search });
});

export const layer = Layer.effect(ConversationSearch, make);
