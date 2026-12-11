// oxlint-disable effecttsgo/node-builtin-import -- Node built-ins are needed at this boundary.
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { isAttachmentOnlyBootstrapPrompt } from "@t3tools/shared/composerContextReferences";
import {
  CommandId,
  type ChatAttachment,
  type MessageId,
  type OrchestrationV2AppThread,
  type OrchestrationV2ConversationMessage,
  type RunId,
  type ServerSettingsError,
  TextGenerationError,
  type ThreadId,
  type ThreadTitleSuggestion,
  ThreadTitleSuggestionError,
} from "@t3tools/contracts";
import * as NodeCrypto from "node:crypto";

import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import type * as DateTime from "effect/DateTime";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";

import * as ServerSettings from "../serverSettings.ts";
import * as TextGeneration from "../textGeneration/TextGeneration.ts";
import type { OrchestratorV2Error } from "./Orchestrator.ts";
import * as ProjectStore from "./ProjectStore.ts";
import { forkInheritedRunOrdinals, ProjectionStoreThreadNotFoundError } from "./ProjectionStore.ts";
import * as ThreadManagementService from "./ThreadManagementService.ts";
import * as ThreadTitleSuggestionRequests from "./ThreadTitleSuggestionRequests.ts";

import { formatThreadTitleContext } from "@t3tools/provider-core/server/threadTitleContext";

export class ThreadTitleRegenerationService extends Context.Service<
  ThreadTitleRegenerationService,
  {
    readonly execute: (input: {
      readonly threadId: ThreadId;
      readonly requestId: CommandId;
      readonly kind:
        | { readonly type: "initial"; readonly messageId: MessageId }
        | {
            readonly type: "regenerate";
            readonly confirmedPrompts?: ReadonlyArray<string> | undefined;
          };
    }) => Effect.Effect<
      void,
      | OrchestratorV2Error
      | ProjectStore.ProjectStoreV2Error
      | ServerSettingsError
      | ThreadManagementService.ThreadManagementProviderInstanceDisabledError
    >;
    /** The title a regeneration would pick now, without saving it or touching the thread. */
    readonly suggest: (
      threadId: ThreadId,
    ) => Effect.Effect<ThreadTitleSuggestion, ThreadTitleSuggestionError>;
  }
>()("t3/orchestration-v2/ThreadTitleRegenerationService") {}

type Outcome =
  | { readonly status: "renamed"; readonly title: string }
  | { readonly status: "unchanged" }
  | { readonly status: "failed"; readonly message: string };

const MAX_FAILURE_MESSAGE_LENGTH = 300;
const MAX_CACHED_SUGGESTIONS = 200;
const isTextGenerationError = Schema.is(TextGenerationError);
const isProjectionStoreThreadNotFoundError = Schema.is(ProjectionStoreThreadNotFoundError);
// An auth, permission or quota refusal fails the same way on every attempt.
const PROVIDER_REFUSAL = /\b(?:40[13]|forbidden|unauthori[sz]ed|quota|usage limit)\b/iu;

const isRetryableFailure = (error: unknown) =>
  !(isTextGenerationError(error) && PROVIDER_REFUSAL.test(error.detail));

function failureMessage(cause: Cause.Cause<unknown>): string {
  const error = Cause.squash(cause);
  const lines = isTextGenerationError(error)
    ? error.detail
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.length > 0)
    : [];
  const detail = lines.at(-1);
  if (detail === undefined) return "Title generation failed.";
  if (detail.length <= MAX_FAILURE_MESSAGE_LENGTH) return detail;
  const keep = MAX_FAILURE_MESSAGE_LENGTH - 1;
  const last = detail.charCodeAt(keep - 1);
  const end = keep - (last >= 0xd800 && last <= 0xdbff ? 1 : 0);
  return `${detail.slice(0, end)}…`;
}

const make = Effect.gen(function* () {
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const projects = yield* ProjectStore.ProjectStoreV2;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  const textGeneration = yield* TextGeneration.TextGeneration;
  const fileSystem = yield* FileSystem.FileSystem;
  const suggestionRequests = yield* ThreadTitleSuggestionRequests.ThreadTitleSuggestionRequests;

  const complete = (input: {
    readonly threadId: ThreadId;
    readonly requestId: CommandId;
    readonly kind: { readonly type: "initial" | "regenerate" };
    readonly outcome: Outcome;
  }) =>
    threads
      .dispatch({
        type: "thread.title.regeneration.complete",
        commandId: CommandId.make(`${input.requestId}:title-complete`),
        threadId: input.threadId,
        requestId: input.requestId,
        ...(input.outcome.status === "renamed" ? { title: input.outcome.title } : {}),
        ...(input.kind.type === "regenerate"
          ? {
              outcome: {
                status: input.outcome.status,
                ...(input.outcome.status === "failed" ? { message: input.outcome.message } : {}),
              },
            }
          : {}),
      })
      .pipe(Effect.asVoid);

  const messagesThroughRun = Effect.fn("ThreadTitleRegenerationService.messagesThroughRun")(
    function* (threadId: ThreadId, runId: RunId, forkCreatedAt: DateTime.Utc) {
      const source = yield* threads.getThreadRecords(threadId, ["messages", "runs"], {
        messageRoles: ["user", "assistant"],
      });
      const ordinals = forkInheritedRunOrdinals(source.runs, forkCreatedAt);
      const forkOrdinal = ordinals.get(runId);
      if (forkOrdinal === undefined) return undefined;
      const messages = source.messages.filter((message) => {
        if (message.streaming) return false;
        if (message.runId === null) return source.thread.historyOrigin === "v1_import";
        return (ordinals.get(message.runId) ?? Infinity) <= forkOrdinal;
      });
      return { thread: source.thread, messages };
    },
  );

  // A fork starts with no messages of its own, so its subject lives in the history it inherited.
  const forkSource = Effect.fn("ThreadTitleRegenerationService.forkSource")(function* (
    thread: OrchestrationV2AppThread,
  ) {
    let title: string | undefined;
    const history: Array<ReadonlyArray<OrchestrationV2ConversationMessage>> = [];
    const seen = new Set([thread.id]);
    let current = thread;
    while (
      current.forkedFrom?.type === "run" &&
      current.lineage.sideChat !== true &&
      !seen.has(current.forkedFrom.threadId)
    ) {
      const { threadId, runId } = current.forkedFrom;
      seen.add(threadId);
      const source = yield* messagesThroughRun(threadId, runId, current.createdAt);
      if (source === undefined) break;
      history.push(source.messages);
      title ??= source.thread.title;
      current = source.thread;
    }
    const context = formatThreadTitleContext(history.reverse().flat());
    return title === undefined || context.message.length === 0
      ? undefined
      : { title, history: context.message };
  });

  /** Everything a title call reads, or why there is nothing to title. Calls no model. */
  const prepare = Effect.fn("ThreadTitleRegenerationService.prepare")(function* (input: {
    readonly threadId: ThreadId;
    /** Absent for a suggestion, which no pending regeneration owns. */
    readonly requestId?: CommandId;
    readonly kind: Parameters<ThreadTitleRegenerationService["Service"]["execute"]>[0]["kind"];
  }) {
    const confirmedPrompts =
      input.kind.type === "regenerate" ? input.kind.confirmedPrompts : undefined;
    const projection = yield* threads.getThreadRecords(
      input.threadId,
      confirmedPrompts === undefined ? ["messages"] : [],
      input.kind.type === "initial"
        ? { messageIds: [input.kind.messageId] }
        : confirmedPrompts === undefined
          ? { messageRoles: ["user", "assistant"] }
          : {},
    );
    if (
      input.requestId !== undefined &&
      projection.thread.titleRegeneration?.requestId !== input.requestId
    ) {
      return { status: "stale" as const };
    }

    const project = yield* projects.get(projection.thread.projectId);
    if (Option.isNone(project)) {
      return { status: "failed" as const, message: "This thread's project no longer exists." };
    }

    let context: {
      readonly message: string;
      readonly attachments: ReadonlyArray<ChatAttachment>;
    };
    if (input.kind.type === "initial") {
      const messageId = input.kind.messageId;
      const message = projection.messages.find(
        (candidate) => candidate.id === messageId && !candidate.streaming,
      );
      context =
        message === undefined
          ? { message: "", attachments: [] }
          : {
              message: isAttachmentOnlyBootstrapPrompt(message.text) ? "" : message.text,
              attachments: message.attachments,
            };
    } else if (confirmedPrompts !== undefined) {
      context = formatThreadTitleContext(confirmedPrompts.map((text) => ({ role: "user", text })));
    } else {
      context = formatThreadTitleContext(
        projection.messages.filter((message) => !message.streaming),
      );
    }
    // A deleted source should not cost the fork its title.
    const inherited =
      confirmedPrompts === undefined
        ? yield* forkSource(projection.thread).pipe(
            Effect.catchTags({
              OrchestratorProjectionError: (error) =>
                isProjectionStoreThreadNotFoundError(error.cause)
                  ? Effect.undefined
                  : Effect.fail(error),
            }),
          )
        : undefined;
    if (
      context.message.length === 0 &&
      context.attachments.length === 0 &&
      inherited === undefined
    ) {
      return {
        status: "failed" as const,
        message: "This thread has no messages to title yet.",
      };
    }
    const settings = resolveProjectSettings(
      yield* serverSettings.getSettings,
      projection.thread.projectId,
    ).settings;
    // Storage cleanup removes worktrees but keeps the path; CLIs cannot spawn in a missing cwd.
    const worktreePath = projection.thread.worktreePath;
    const worktreeExists =
      worktreePath !== null &&
      (yield* fileSystem.exists(worktreePath).pipe(Effect.orElseSucceed(() => false)));
    return {
      status: "ready" as const,
      thread: projection.thread,
      request: {
        cwd: worktreeExists ? worktreePath : project.value.workspaceRoot,
        message: context.message,
        projectTitle: project.value.title,
        attachments: context.attachments,
        ...(input.kind.type === "regenerate" ? { previousTitle: projection.thread.title } : {}),
        ...(inherited === undefined ? {} : { forkSource: inherited }),
        instructions: settings.threadTitleInstructions,
        modelSelection: settings.textGenerationModelSelection,
        projectId: projection.thread.projectId,
      },
    };
  });

  const generate = Effect.fn("ThreadTitleRegenerationService.generate")(function* (
    kind: { readonly type: "initial" | "regenerate" },
    prepared: Extract<Effect.Success<ReturnType<typeof prepare>>, { readonly status: "ready" }>,
  ) {
    const result = yield* textGeneration.generateThreadTitle(prepared.request);
    const generatedTitle = result.title.trim();
    return generatedTitle === "New thread" ||
      (kind.type === "regenerate" && generatedTitle === prepared.thread.title.trim())
      ? { status: "unchanged" as const }
      : { status: "renamed" as const, title: result.title };
  });

  const propose = Effect.fn("ThreadTitleRegenerationService.propose")(function* (
    input: Parameters<typeof prepare>[0],
  ) {
    const prepared = yield* prepare(input);
    return prepared.status === "ready" ? yield* generate(input.kind, prepared) : prepared;
  });

  const execute: ThreadTitleRegenerationService["Service"]["execute"] = Effect.fn(
    "ThreadTitleRegenerationService.execute",
  )(function* (input) {
    const outcome: Outcome | { readonly status: "stale" } = yield* propose(input).pipe(
      Effect.retry({
        times: input.kind.type === "initial" ? 2 : 0,
        schedule: Schedule.exponential("2 seconds"),
        while: isRetryableFailure,
      }),
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.logWarning("Thread title generation failed", {
              threadId: input.threadId,
              requestId: input.requestId,
              cause,
            }).pipe(Effect.as({ status: "failed" as const, message: failureMessage(cause) })),
      ),
    );

    if (outcome.status === "stale") {
      return;
    }
    yield* complete({ ...input, outcome });
    // An automatic retitle that kept the title leaves the drift hint up; write its preview now.
    if (
      input.kind.type === "regenerate" &&
      input.kind.confirmedPrompts !== undefined &&
      outcome.status === "unchanged"
    ) {
      yield* suggestionRequests.offer(input.threadId);
    }
  });

  // One title call per thread state: the key is everything the call reads, so a flagged thread's
  // suggestion, written ahead, answers the hover until the conversation or title changes. Only
  // answers are kept; a failure is dropped so the next hover may try once more.
  type SuggestionAnswer = Deferred.Deferred<ThreadTitleSuggestion, ThreadTitleSuggestionError>;
  const suggestions = new Map<string, SuggestionAnswer>();
  const suggestionKey = (threadId: ThreadId, request: unknown) =>
    `${threadId}\n${NodeCrypto.createHash("sha256").update(JSON.stringify(request)).digest("base64url")}`;

  /** The answer already written or being written for this state, or a fresh one this caller owns. */
  const claim = (key: string) =>
    Effect.sync((): { readonly owner: boolean; readonly answer: SuggestionAnswer } => {
      const known = suggestions.get(key);
      if (known) return { owner: false, answer: known };
      const answer: SuggestionAnswer = Deferred.makeUnsafe();
      suggestions.set(key, answer);
      if (suggestions.size > MAX_CACHED_SUGGESTIONS) {
        suggestions.delete(suggestions.keys().next().value!);
      }
      return { owner: true, answer };
    });
  const settle = (
    key: string,
    answer: SuggestionAnswer,
    exit: Exit.Exit<ThreadTitleSuggestion, ThreadTitleSuggestionError>,
  ) =>
    Effect.suspend(() => {
      if (Exit.isFailure(exit) && suggestions.get(key) === answer) suggestions.delete(key);
      return Deferred.done(answer, exit);
    });
  const asSuggestion = (
    outcome: Outcome,
  ): Exit.Exit<ThreadTitleSuggestion, ThreadTitleSuggestionError> =>
    outcome.status === "failed"
      ? Exit.fail(new ThreadTitleSuggestionError({ message: outcome.message }))
      : Exit.succeed({ title: outcome.status === "renamed" ? outcome.title.trim() : null });

  const suggest: ThreadTitleRegenerationService["Service"]["suggest"] = Effect.fn(
    "ThreadTitleRegenerationService.suggest",
  )(function* (threadId) {
    const kind = { type: "regenerate" } as const;
    const prepared = yield* prepare({ threadId, kind }).pipe(
      Effect.catchCause((cause) =>
        Cause.hasInterruptsOnly(cause)
          ? Effect.interrupt
          : Effect.logWarning("Thread title suggestion failed", { threadId, cause }).pipe(
              Effect.as({ status: "failed" as const, message: failureMessage(cause) }),
            ),
      ),
    );
    if (prepared.status !== "ready") {
      return yield* new ThreadTitleSuggestionError({
        message: prepared.status === "failed" ? prepared.message : "Title generation failed.",
      });
    }
    const key = suggestionKey(threadId, prepared.request);
    // Uninterruptible so a hover that leaves never strands another caller waiting on this answer.
    const exit = yield* Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const { owner, answer } = yield* claim(key);
        if (!owner) return yield* restore(Effect.exit(Deferred.await(answer)));
        const outcome: Outcome = yield* generate(kind, prepared).pipe(
          Effect.catchCause((cause) =>
            Effect.logWarning("Thread title suggestion failed", { threadId, cause }).pipe(
              Effect.as({ status: "failed" as const, message: failureMessage(cause) }),
            ),
          ),
        );
        const exit = asSuggestion(outcome);
        yield* settle(key, answer, exit);
        return exit;
      }),
    );
    return yield* exit;
  });

  // Writes the suggestion for a thread the orchestrator just flagged, one thread at a time.
  yield* suggestionRequests.take.pipe(
    Effect.flatMap((threadId) =>
      threads.getThreadRecords(threadId, []).pipe(
        Effect.flatMap(({ thread }) =>
          thread.titleDrift !== true ||
          thread.titleRenamed ||
          thread.titleRegeneration ||
          thread.archivedAt ||
          thread.deletedAt
            ? Effect.void
            : suggest(threadId).pipe(Effect.asVoid),
        ),
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.interrupt
            : Effect.logDebug("Could not write a title suggestion ahead", { threadId, cause }),
        ),
      ),
    ),
    Effect.forever,
    Effect.forkScoped,
  );

  return ThreadTitleRegenerationService.of({ execute, suggest });
});

export const layer = Layer.effect(ThreadTitleRegenerationService, make);
