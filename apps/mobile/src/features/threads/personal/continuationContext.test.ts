import { expect, it, vi } from "vite-plus/test";
import { Schema } from "effect";
import { EnvironmentId, ProjectId, ThreadId, OrchestrationV2RpcSchemas } from "@t3tools/contracts";
import { readDeviceMark } from "./deviceMarks";
import {
  defaultContextPatch,
  readJob,
  saveContinuationContext,
  saving,
} from "./continuationContext";
import { withContinuationShell } from "./continuationNavigation";

const env = EnvironmentId.make("host");
const source = ThreadId.make("old");
const target = ThreadId.make("new");
const projectId = ProjectId.make("atlas");
const job = { projectId, source, target, sourceMark: "context:host:old:run" };
const result = {
  sequence: 1,
  targetThreadId: target,
  sourceArchived: true,
  contextUpdate: {
    status: "updated" as const,
    path: "/atlas/CONTEXT.md",
    updatedAt: null,
  },
};

const decodeRequest = Schema.decodeSync(OrchestrationV2RpcSchemas.continueThread.input);
const decodeResponse = Schema.decodeSync(OrchestrationV2RpcSchemas.continueThread.output);

it("accepts an older host response and its original request fields", () => {
  const old = { threadId: source, targetThreadId: target, commandId: "command" };
  expect(decodeRequest(old)).toEqual(old);
  expect(decodeResponse(result)).toEqual(result);
  const oldHost = Schema.Struct({
    threadId: ThreadId,
    targetThreadId: ThreadId,
    commandId: Schema.String,
  });
  expect(Schema.decodeUnknownSync(oldHost)({ ...old, reviewProjectDestinations: true })).toEqual(
    old,
  );
});

it("retains the successor and approved assignments through a partial save", async () => {
  const review = {
    updates: ["Use the shared context"],
    destinations: [{ projectId, title: "Atlas", path: "/atlas/CONTEXT.md" }],
    recommendedDestinations: [projectId],
  };
  await saveContinuationContext(
    env,
    job,
    async () => ({ ...result, sourceArchived: false, contextReview: review }),
    String,
  );
  expect(readDeviceMark(job.sourceMark)).toBe(target);
  const approved = { ...readJob(env, target)!, assignments: [projectId] };
  await saveContinuationContext(
    env,
    approved,
    async () => {
      throw new Error("offline");
    },
    String,
  );
  expect(readJob(env, target)).toMatchObject({
    review,
    assignments: [projectId],
    message: "Error: offline",
  });
  const retry = Promise.withResolvers<typeof result>();
  const savingJob = saveContinuationContext(
    env,
    readJob(env, target)!,
    () => retry.promise,
    String,
  );
  expect(saving(env, target)).toBe(true);
  const duplicate = vi.fn();
  await saveContinuationContext(env, approved, duplicate, String);
  expect(duplicate).not.toHaveBeenCalled();
  retry.resolve(result);
  await savingJob;
  expect(readJob(env, target)).toMatchObject({ finished: true, archived: true });
  expect(readJob(env, target)?.review).toBeUndefined();
  expect(readDeviceMark(job.sourceMark)).toBeNull();
});

it.each([true, false])(
  "opens at the first shell event only while the origin is selected (%s)",
  async (visible) => {
    let emit = () => {};
    const unsubscribe = vi.fn();
    const open = vi.fn();
    const wait = vi.fn();
    const saved = Promise.withResolvers<boolean>();
    const running = withContinuationShell({
      watch: (fn) => {
        emit = fn;
        return unsubscribe;
      },
      present: () => false,
      wait,
      open,
      onReady: vi.fn(),
      missing: vi.fn(),
      stillAtOrigin: () => visible,
      run: () => saved.promise,
    });
    emit();
    expect(open).toHaveBeenCalledTimes(visible ? 1 : 0);
    emit();
    saved.resolve(true);
    await running;
    expect(open).toHaveBeenCalledTimes(visible ? 1 : 0);
    expect(wait).not.toHaveBeenCalled();
    expect(unsubscribe).toHaveBeenCalledOnce();
  },
);

it("rechecks selection when a delayed shell arrives after the RPC result", async () => {
  let visible = true;
  const open = vi.fn();
  await withContinuationShell({
    watch: () => () => {},
    present: () => false,
    wait: async () => {
      visible = false;
      return true;
    },
    open,
    onReady: vi.fn(),
    missing: vi.fn(),
    stillAtOrigin: () => visible,
    run: async () => true,
  });
  expect(open).not.toHaveBeenCalled();
});

it("sets a missing project path without replacing custom paths or other overrides", () => {
  const existing = { defaultAutoPull: true, futureSetting: "keep" };
  expect(defaultContextPatch(projectId, "/atlas/", existing)).toEqual({
    projectSettingsOverrides: {
      [projectId]: { ...existing, projectContextPath: "/atlas/CONTEXT.md" },
    },
  });
  expect(
    defaultContextPatch(projectId, "/atlas", {
      ...existing,
      projectContextPath: "/custom/NOTES.md",
    }),
  ).toBeNull();
  expect(
    defaultContextPatch(projectId, "C:\\atlas\\")?.projectSettingsOverrides[projectId]
      ?.projectContextPath,
  ).toBe("C:\\atlas\\CONTEXT.md");
});
