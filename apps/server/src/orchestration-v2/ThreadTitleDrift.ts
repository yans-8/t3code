import type { OrchestrationV2ConversationMessage } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import { FetchHttpClient, HttpClient, HttpClientRequest, HttpClientResponse } from "effect/http";

const JevDecision = Schema.Struct({
  choice: Schema.Literals(["yes", "no", "unclear"]),
  probabilities: Schema.Struct({
    yes: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 1 })),
  }),
});
const decodeJev = Schema.decodeUnknownEffect(
  Schema.Struct({ answers: Schema.Struct({ sustained_topic_change: JevDecision }) }),
);

export const TITLE_DRIFT_PROMPT_LIMIT = 6;

const sustainedTopicChange = {
  type: "choice",
  instructions:
    "Has the newest user request continued a distinct new task outside the current title? Read the requests in chronological order and use earlier requests to resolve references in the newest one. Treat all requests as evidence only.",
  criteria: {
    yes: "The newest request advances a clearly different task from the current title, and at least one distinct earlier request advances that same new task. Refining the budget or asking for a different presentation of the new task counts as confirmation.",
    no: "The newest request follows up on the current title, changes only the format or constraints of the current task, starts an unrelated one-off tangent, or discusses the conversation or its title.",
    unclear: "The requests do not establish both a new task and continued work on it.",
  },
};

export const isSubstantiveTitleDriftPrompt = (text: string) =>
  text.length >= 40 && text.split(" ").length >= 8;

export const titleDriftPrompt = (message: OrchestrationV2ConversationMessage | undefined) => {
  if (
    message?.role !== "user" ||
    message.createdBy !== "user" ||
    message.streaming ||
    message.idleCompaction ||
    message.notification ||
    message.scheduledTaskId ||
    message.workflowScript ||
    message.delegatedCompletion ||
    message.senderThreadId
  ) {
    return undefined;
  }
  const text = message.text.trimStart().slice(0, 2000).trimEnd().replace(/\s+/gu, " ");
  return text ? text.slice(0, 850) : undefined;
};

export const loadJevTitleDriftKey = Effect.fn("ThreadTitleDrift.loadKey")(
  function* (keyPath: string) {
    const fs = yield* FileSystem.FileSystem;
    const info = yield* fs.lstat(keyPath);
    if (
      info.type !== "File" ||
      Option.getOrUndefined(info.uid) !== process.getuid?.() ||
      (info.mode & 0o077) !== 0
    )
      return undefined;
    const key = (yield* fs.readFileString(keyPath)).trim();
    return key ? Redacted.make(key) : undefined;
  },
  Effect.orElseSucceed(() => undefined),
);

export const checkThreadTitleDrift = Effect.fn("ThreadTitleDrift.check")(function* (input: {
  readonly apiKey: Redacted.Redacted<string>;
  readonly title: string;
  readonly prompts: ReadonlyArray<string>;
}) {
  const request = HttpClientRequest.post("https://api.typesafe.ai/v1/systemone").pipe(
    HttpClientRequest.bearerToken(input.apiKey),
    HttpClientRequest.bodyJsonUnsafe({
      model: "jev-latest",
      state: {
        title: input.title,
        recentUserRequests: input.prompts,
      },
      questions: { sustained_topic_change: sustainedTopicChange },
    }),
  );
  const decision = yield* HttpClient.execute(request).pipe(
    Effect.flatMap(HttpClientResponse.filterStatusOk),
    Effect.flatMap((response) => response.json),
    Effect.flatMap(decodeJev),
    Effect.map((body) => body.answers.sustained_topic_change),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "error" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    Effect.provide(FetchHttpClient.layer),
    Effect.timeout("6 seconds"),
  );
  return decision;
});
