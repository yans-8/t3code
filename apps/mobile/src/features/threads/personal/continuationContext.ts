import {
  ContinuationContextReview,
  ProjectId,
  ThreadId,
  type EnvironmentId,
  type ProjectSettingsOverrides,
  type OrchestrationV2RpcSchemas,
} from "@t3tools/contracts";
import { Schema } from "effect";
import { readDeviceMark, useStoredValue, writeDeviceMark } from "./deviceMarks";

const ContextJob = Schema.Struct({
  projectId: ProjectId,
  source: ThreadId,
  target: ThreadId,
  sourceMark: Schema.String,
  review: Schema.optionalKey(ContinuationContextReview),
  assignments: Schema.optionalKey(Schema.Array(ProjectId)),
  message: Schema.optionalKey(Schema.String),
  finished: Schema.optionalKey(Schema.Boolean),
  needsConfiguration: Schema.optionalKey(Schema.Boolean),
  archived: Schema.optionalKey(Schema.Boolean),
});
export type ContextJob = typeof ContextJob.Type;
type Result = typeof OrchestrationV2RpcSchemas.continueThread.output.Type;
const isContextJob = Schema.is(ContextJob);
const decode = (raw: unknown) => (isContextJob(raw) ? raw : null);
const key = (env: EnvironmentId, target: ThreadId) =>
  "t3code:continuation-save:" + JSON.stringify([env, target]);
const active = new Set<string>();

export function readJob(env: EnvironmentId, target: ThreadId) {
  return decode(readDeviceMark(key(env, target)));
}
export function useJob(env: EnvironmentId, target: ThreadId) {
  return useStoredValue(key(env, target), decode, null);
}
export function dismissJob(env: EnvironmentId, target: ThreadId) {
  writeDeviceMark(key(env, target), null);
}
export function saving(env: EnvironmentId, target: ThreadId) {
  return active.has(key(env, target));
}

export async function saveContinuationContext(
  env: EnvironmentId,
  job: ContextJob,
  send: () => Promise<Result>,
  failureMessage: (error: unknown) => string,
) {
  const id = key(env, job.target);
  if (active.has(id)) return true;
  active.add(id);
  writeDeviceMark(id, { ...job });
  let next: ContextJob;
  let completed = false;
  try {
    const result = await send();
    completed = true;
    const failed = ["failed", "not_configured"].includes(result.contextUpdate.status);
    const review = result.contextReview ?? (failed ? job.review : undefined);
    next = {
      projectId: job.projectId,
      source: job.source,
      target: job.target,
      sourceMark: job.sourceMark,
      ...(review && { review }),
      ...(review && job.assignments && { assignments: job.assignments }),
      archived: result.sourceArchived,
      needsConfiguration: result.contextUpdate.status === "not_configured",
      finished: !failed && !result.contextReview,
      message: result.contextUpdate.error ?? result.contextUpdate.status,
    };
    writeDeviceMark(job.sourceMark, result.sourceArchived ? null : job.target);
  } catch (error) {
    next = { ...job, message: failureMessage(error) };
  } finally {
    active.delete(id);
  }
  writeDeviceMark(id, next);
  return completed;
}

export function defaultContextPatch(
  projectId: ProjectId,
  workspaceRoot: string,
  existing?: ProjectSettingsOverrides,
) {
  if (existing?.projectContextPath) return null;
  const root = workspaceRoot.replace(/[\\/]+$/, "");
  const separator = /^[A-Za-z]:/.test(root) || root.startsWith("\\\\") ? "\\" : "/";
  return {
    projectSettingsOverrides: {
      [projectId]: { ...existing, projectContextPath: root + separator + "CONTEXT.md" },
    },
  };
}
