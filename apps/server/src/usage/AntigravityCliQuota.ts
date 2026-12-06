import { HttpQuotaAccount } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import * as ProcessRunner from "../processRunner.ts";
import * as AntigravityInstallation from "../provider/AntigravityInstallation.ts";

const TIMEOUT_SECONDS = 15;
const MAX_OUTPUT_BYTES = 256 * 1024;

const AgyQuotaOutput = Schema.Struct({
  status: Schema.String,
  error: Schema.optional(Schema.NullOr(Schema.String)),
  command: Schema.optional(
    Schema.Struct({
      data: Schema.Struct({
        groups: Schema.Array(
          Schema.Struct({
            name: Schema.String,
            buckets: Schema.Array(
              Schema.Struct({
                name: Schema.String,
                window: Schema.String,
                remaining_fraction: Schema.Number,
                reset_time: Schema.optional(Schema.NullOr(Schema.String)),
              }),
            ),
          }),
        ),
      }),
    }),
  ),
});
const decodeAgyQuotaOutput = Schema.decodeUnknownEffect(Schema.fromJsonString(AgyQuotaOutput));
const decodeQuotaAccounts = Schema.decodeUnknownEffect(Schema.Array(HttpQuotaAccount));

const REASON_MESSAGES = {
  missing:
    "The agy CLI was not found. Install Google's agy CLI or the Antigravity runtime in provider settings.",
  signedOut: "The agy CLI is not signed in. Run agy in a terminal to sign in.",
  timeout: `The agy CLI did not answer within ${TIMEOUT_SECONDS} seconds. Run agy in a terminal to check that it is signed in.`,
  failed: "The agy CLI could not report quota.",
  unreadable: "Could not read the agy CLI's quota output.",
} as const;

export class AntigravityCliQuotaError extends Schema.TaggedError<AntigravityCliQuotaError>()(
  "AntigravityCliQuotaError",
  {
    reason: Schema.Literals(["missing", "signedOut", "timeout", "failed", "unreadable"]),
    cause: Schema.optional(Schema.Defect()),
  },
) {
  override get message(): string {
    return REASON_MESSAGES[this.reason];
  }
}

export class AntigravityCliQuota extends Context.Service<
  AntigravityCliQuota,
  {
    /** Runs `agy usage --json`, which reads the terminal agy sign-in and spends no tokens. */
    readonly read: Effect.Effect<ReadonlyArray<HttpQuotaAccount>, AntigravityCliQuotaError>;
  }
>()("t3/usage/AntigravityCliQuota") {}

type AgyQuotaGroup = NonNullable<(typeof AgyQuotaOutput.Type)["command"]>["data"]["groups"][number];

function windowOf(bucket: AgyQuotaGroup["buckets"][number], index: number) {
  const remaining = Math.min(1, Math.max(0, bucket.remaining_fraction));
  // agy reports an untouched window's reset as the Unix epoch.
  const resetsAt = Option.filter(
    DateTime.make(bucket.reset_time ?? ""),
    (at) => DateTime.toEpochMillis(at) > 0,
  );
  const kind = bucket.window === "weekly" ? "weekly" : bucket.window === "5h" ? "session" : "other";
  return {
    id: bucket.window.trim() || `window-${index + 1}`,
    kind,
    label: kind === "weekly" ? "Weekly" : kind === "session" ? "5-hour" : bucket.name,
    usedPercent: Math.round((1 - remaining) * 1000) / 10,
    ...(Option.isSome(resetsAt) ? { resetsAt: DateTime.formatIso(resetsAt.value) } : {}),
  };
}

function accountsOf(groups: ReadonlyArray<AgyQuotaGroup>) {
  return groups.map((group, index) => ({
    id:
      group.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") || `group-${index + 1}`,
    label: group.name,
    windows: group.buckets.map(windowOf),
  }));
}

/** @public */
export const make = Effect.gen(function* () {
  const installation = yield* AntigravityInstallation.AntigravityInstallation;
  const runner = yield* ProcessRunner.ProcessRunner;

  const read = Effect.gen(function* () {
    const executable = yield* installation
      .resolve()
      .pipe(Effect.mapError((cause) => new AntigravityCliQuotaError({ reason: "missing", cause })));
    const output = yield* runner
      .run({
        command: executable.executablePath,
        // The command Google approved for quota reads (agy 1.5.22+); same output as `-p /quota`.
        args: ["usage", "--json"],
        // Print mode may write session files next to its working directory.
        spawnCwd: yield* HostProcess.HomeDirectory,
        stdin: "",
        timeout: `${TIMEOUT_SECONDS} seconds`,
        maxOutputBytes: MAX_OUTPUT_BYTES,
      })
      .pipe(
        Effect.mapError(
          (cause) =>
            new AntigravityCliQuotaError({
              reason: cause._tag === "ProcessTimeoutError" ? "timeout" : "failed",
              cause,
            }),
        ),
      );
    const parsed = yield* decodeAgyQuotaOutput(output.stdout.trim()).pipe(
      Effect.mapError(
        (cause) =>
          new AntigravityCliQuotaError({
            reason: output.code === 0 ? "unreadable" : "failed",
            cause,
          }),
      ),
    );
    if (parsed.status !== "SUCCESS") {
      return yield* new AntigravityCliQuotaError({
        reason: /auth|sign.?in|log.?in/i.test(parsed.error ?? "") ? "signedOut" : "failed",
      });
    }
    const groups = parsed.command?.data.groups ?? [];
    if (groups.length === 0) return yield* new AntigravityCliQuotaError({ reason: "unreadable" });
    return yield* decodeQuotaAccounts(accountsOf(groups)).pipe(
      Effect.mapError((cause) => new AntigravityCliQuotaError({ reason: "unreadable", cause })),
    );
  }).pipe(Effect.withSpan("AntigravityCliQuota.read"));

  return AntigravityCliQuota.of({ read });
});

export const layer = Layer.effect(AntigravityCliQuota, make).pipe(
  Layer.provide(ProcessRunner.layer),
);
