import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ChildProcessSpawner } from "effect/process";

import * as ProcessRunner from "../processRunner.ts";
import * as AntigravityInstallation from "../provider/AntigravityInstallation.ts";
import * as AntigravityCliQuota from "./AntigravityCliQuota.ts";

// Shape of `agy usage --json` (identical to `agy -p /quota --output-format json`).
const QUOTA_OUTPUT = JSON.stringify({
  conversation_id: "",
  status: "SUCCESS",
  response: "Gemini Models\tWeekly Limit Remaining\t76%\t2026-12-03T18:53:50Z\n",
  command: {
    name: "usage",
    data: {
      description: "Within each group, models share a weekly limit and a 5-hour limit.",
      groups: [
        {
          name: "Gemini Models",
          description: "Models within this group: Gemini 4 Neon",
          buckets: [
            {
              id: "gemini-weekly",
              name: "Weekly Limit Remaining",
              window: "weekly",
              remaining_fraction: 0.7586994767189026,
              reset_time: "2026-12-03T18:53:50Z",
            },
            {
              id: "gemini-5h",
              name: "Five Hour Limit Remaining",
              window: "5h",
              remaining_fraction: 0.9936231970787048,
              reset_time: "2026-11-28T11:28:27Z",
            },
          ],
        },
        {
          name: "Claude and GPT models",
          buckets: [
            {
              id: "3p-weekly",
              name: "Weekly Limit Remaining",
              window: "weekly",
              remaining_fraction: 1,
              reset_time: "1970-01-01T00:00:00Z",
            },
          ],
        },
      ],
    },
  },
});

const output = (stdout: string, code = 0): ProcessRunner.ProcessRunOutput => ({
  stdout,
  stderr: "",
  code: ChildProcessSpawner.ExitCode(code),
  timedOut: false,
  stdoutTruncated: false,
  stderrTruncated: false,
  stdoutInvalidUtf8: false,
  stderrInvalidUtf8: false,
});

const readWith = (input: {
  readonly resolve?: AntigravityInstallation.AntigravityInstallation["Service"]["resolve"];
  readonly run: ProcessRunner.ProcessRunner["Service"]["run"];
}) =>
  AntigravityCliQuota.make.pipe(
    Effect.flatMap((service) => service.read),
    Effect.provide([
      Layer.mock(AntigravityInstallation.AntigravityInstallation)({
        managedDirectory: "/unused",
        supported: true,
        resolve:
          input.resolve ??
          (() =>
            Effect.succeed({
              executablePath: "/opt/agy/bin/agy",
              source: "path",
              version: null,
              managedVersionDirectory: null,
            })),
      }),
      Layer.succeed(
        ProcessRunner.ProcessRunner,
        ProcessRunner.ProcessRunner.of({ run: input.run }),
      ),
    ]),
  );

it.effect("reads each model group's weekly and 5-hour windows without a shell", () =>
  Effect.gen(function* () {
    const runs: Array<ProcessRunner.ProcessRunInput> = [];
    const accounts = yield* readWith({
      run: (input) =>
        Effect.sync(() => {
          runs.push(input);
          return output(QUOTA_OUTPUT);
        }),
    });
    expect(runs.map(({ command, args }) => [command, args])).toEqual([
      ["/opt/agy/bin/agy", ["usage", "--json"]],
    ]);
    expect(accounts).toEqual([
      {
        id: "gemini-models",
        label: "Gemini Models",
        windows: [
          {
            id: "weekly",
            kind: "weekly",
            label: "Weekly",
            usedPercent: 24.1,
            resetsAt: "2026-12-03T18:53:50.000Z",
          },
          {
            id: "5h",
            kind: "session",
            label: "5-hour",
            usedPercent: 0.6,
            resetsAt: "2026-11-28T11:28:27.000Z",
          },
        ],
      },
      {
        id: "claude-and-gpt-models",
        label: "Claude and GPT models",
        // An untouched window reports the Unix epoch as its reset, which is no reset at all.
        windows: [{ id: "weekly", kind: "weekly", label: "Weekly", usedPercent: 0 }],
      },
    ]);
  }),
);

it.effect.each([
  {
    name: "a missing CLI",
    resolve: () =>
      Effect.fail(
        new AntigravityInstallation.AntigravityInstallationError({
          operation: "resolve",
          detail: "not installed",
        }),
      ),
    run: () => Effect.succeed(output(QUOTA_OUTPUT)),
    reason: "missing",
  },
  {
    name: "a signed-out CLI",
    run: () =>
      Effect.succeed(
        output(JSON.stringify({ status: "ERROR", error: "authentication failed or timed out" }), 1),
      ),
    reason: "signedOut",
  },
  {
    name: "a CLI that does not answer",
    run: () =>
      Effect.fail(
        new ProcessRunner.ProcessTimeoutError({
          command: "/opt/agy/bin/agy",
          argumentCount: 4,
          timeoutMs: 15_000,
        }),
      ),
    reason: "timeout",
  },
  {
    name: "output that is not quota JSON",
    run: () => Effect.succeed(output("Usage of agy:\n")),
    reason: "unreadable",
  },
  {
    name: "a failed run without JSON",
    run: () => Effect.succeed(output("", 2)),
    reason: "failed",
  },
] as const)("reports $name as a plain reason", ({ reason, ...input }) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(readWith(input));
    expect(error.reason).toBe(reason);
    expect(error.message).not.toContain("authentication failed");
  }),
);
