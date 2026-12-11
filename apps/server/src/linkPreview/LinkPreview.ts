// oxlint-disable effecttsgo/node-builtin-import -- Node built-ins are needed at this boundary.
import * as NodePath from "node:path";

import {
  LINK_PREVIEW_MESSAGE_LIMIT,
  type LinkPreview as LinkPreviewResult,
  LinkPreviewError,
  type LinkPreviewInput,
  type LinkPreviewMessage,
  previewableLinkSource,
} from "@t3tools/contracts";
import { expandHomePath } from "@t3tools/provider-core/server/pathExpansion";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import * as ProcessRunner from "../processRunner.ts";
import * as ServerSettings from "../serverSettings.ts";
import { publicLinkFallback, readPublicLinkPreview } from "./PublicLinkPreview.ts";

const TIMEOUT = "20 seconds";
const MAX_OUTPUT_BYTES = 256 * 1024;
const PEOPLE_LIMIT = 20;

export class LinkPreview extends Context.Service<
  LinkPreview,
  {
    /** Runs the configured command with the link as its only argument and reads its JSON. */
    readonly fetch: (
      input: LinkPreviewInput,
      localDesktop?: boolean,
    ) => Effect.Effect<LinkPreviewResult, LinkPreviewError>;
  }
>()("t3/linkPreview/LinkPreview") {}

const boundedText = (value: unknown, maxLength: number): string | null => {
  if (typeof value !== "string") return null;
  const text = value.replace(/\s+/gu, " ").trim();
  if (text.length === 0) return null;
  return text.length <= maxLength ? text : `${text.slice(0, maxLength - 1).trimEnd()}…`;
};

const decodeMessage = (value: unknown): LinkPreviewMessage | null => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const entry = value as Record<string, unknown>;
  const text = boundedText(entry.text, 1000);
  if (text === null) return null;
  return { from: boundedText(entry.from, 100) ?? "", at: boundedText(entry.at, 64), text };
};

/** One field that does not fit the contract costs only itself; a missing title fails the preview. */
const decodeLinkPreviewOutput = (url: string, parsed: unknown): LinkPreviewResult | null => {
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  const output = parsed as Record<string, unknown>;
  const summary = boundedText(output.summary, 2000);
  const title =
    boundedText(output.title, 200) ?? (summary === null ? null : boundedText(summary, 200));
  if (title === null) return null;
  const people = Array.isArray(output.people)
    ? output.people
        .map((person) => boundedText(person, 100))
        .filter((person): person is string => person !== null)
        .slice(0, PEOPLE_LIMIT)
    : [];
  const messages = Array.isArray(output.messages)
    ? output.messages
        .map(decodeMessage)
        .filter((message): message is LinkPreviewMessage => message !== null)
        .slice(-LINK_PREVIEW_MESSAGE_LIMIT)
    : [];
  return {
    url,
    source: boundedText(output.source, 40)?.toLowerCase() ?? "other",
    title,
    ...(output.displayOnly === true ? { displayOnly: true as const } : {}),
    people,
    when: boundedText(output.when, 64),
    messages,
    summary,
  };
};

const decodeJson = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));

const make = Effect.gen(function* () {
  const settings = yield* ServerSettings.ServerSettingsService;
  const processRunner = yield* ProcessRunner.ProcessRunner;

  const fetch = Effect.fn("LinkPreview.fetch")(function* (
    input: LinkPreviewInput,
    localDesktop = false,
  ) {
    const configured = (yield* settings.getSettings.pipe(
      Effect.mapError((cause) => new LinkPreviewError({ reason: "failed", cause })),
    )).linkPreviewCommand;
    if (configured === "") {
      return yield* new LinkPreviewError({ reason: "not-configured" });
    }
    const source = previewableLinkSource(input.url);
    if (source === null) return yield* new LinkPreviewError({ reason: "failed" });
    if (source === "web") {
      return yield* Effect.tryPromise({
        try: (signal) => readPublicLinkPreview(input.url, signal),
        catch: () => new LinkPreviewError({ reason: "failed" }),
      }).pipe(
        Effect.timeoutOrElse({
          duration: "7 seconds",
          orElse: () => Effect.succeed(publicLinkFallback(input.url)),
        }),
      );
    }
    const home = yield* HostProcess.HomeDirectory;
    const command = expandHomePath(configured, home);
    // An absolute path runs exactly the program the owner chose, never a PATH lookup.
    if (!NodePath.isAbsolute(command)) {
      return yield* new LinkPreviewError({ reason: "invalid-command" });
    }
    const output = yield* processRunner
      .run({
        command,
        args: [input.url],
        cwd: home,
        env: { T3_LINK_PREVIEW_LOCAL_DESKTOP: localDesktop ? "1" : "0" },
        timeout: TIMEOUT,
        maxOutputBytes: MAX_OUTPUT_BYTES,
      })
      .pipe(
        Effect.catchTags({
          ProcessTimeoutError: (cause) =>
            Effect.fail(new LinkPreviewError({ reason: "timed-out", cause })),
          ProcessOutputLimitError: (cause) =>
            Effect.fail(new LinkPreviewError({ reason: "output-too-large", cause })),
          ProcessSpawnError: (cause) =>
            Effect.fail(new LinkPreviewError({ reason: "failed", cause })),
          ProcessStdinError: (cause) =>
            Effect.fail(new LinkPreviewError({ reason: "failed", cause })),
          ProcessReadError: (cause) =>
            Effect.fail(new LinkPreviewError({ reason: "failed", cause })),
        }),
      );
    if (output.code !== 0) {
      return yield* new LinkPreviewError({
        reason: "failed",
        ...(output.code === null ? {} : { exitCode: Number(output.code) }),
      });
    }
    const parsed = yield* decodeJson(output.stdout).pipe(
      Effect.mapError((cause) => new LinkPreviewError({ reason: "invalid-output", cause })),
    );
    const preview = decodeLinkPreviewOutput(input.url, parsed);
    if (preview === null) {
      return yield* new LinkPreviewError({ reason: "invalid-output" });
    }
    return preview;
  });

  return LinkPreview.of({ fetch });
});

export const layer = Layer.effect(LinkPreview, make);
