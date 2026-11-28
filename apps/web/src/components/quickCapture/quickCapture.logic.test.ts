import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { quickCaptureTargetOptions, resolveQuickCaptureDestination } from "./quickCapture.logic";

const environmentId = EnvironmentId.make("env-1");

const project = (id: string, title: string, extra: Partial<EnvironmentProject> = {}) =>
  ({
    environmentId,
    id: ProjectId.make(id),
    title,
    archivedAt: null,
    pinnedAt: null,
    ...extra,
  }) as EnvironmentProject;

const thread = (id: string, updatedAt: string, extra: Partial<EnvironmentThreadShell> = {}) =>
  ({
    environmentId,
    id: ThreadId.make(id),
    projectId: ProjectId.make("p1"),
    title: `Thread ${id}`,
    updatedAt,
    archivedAt: null,
    ...extra,
  }) as EnvironmentThreadShell;

describe("resolveQuickCaptureDestination", () => {
  const threadTarget = { kind: "thread" as const, environmentId, threadId: ThreadId.make("t1") };
  const projectTarget = {
    kind: "project" as const,
    environmentId,
    projectId: ProjectId.make("p1"),
  };

  it("is unset without a target", () => {
    expect(
      resolveQuickCaptureDestination({ target: null, loaded: true, project: null, thread: null }),
    ).toEqual({ kind: "unset" });
  });

  it("waits for the environment before calling a target missing", () => {
    const input = { target: threadTarget, project: null, thread: null };
    expect(resolveQuickCaptureDestination({ ...input, loaded: false }).kind).toBe("loading");
    expect(resolveQuickCaptureDestination({ ...input, loaded: true }).kind).toBe("missing");
  });

  it("treats an archived thread or project as missing", () => {
    expect(
      resolveQuickCaptureDestination({
        target: threadTarget,
        loaded: true,
        project: null,
        thread: thread("t1", "2026-01-01T00:00:00Z", { archivedAt: "2026-01-02T00:00:00Z" }),
      }).kind,
    ).toBe("missing");
    expect(
      resolveQuickCaptureDestination({
        target: projectTarget,
        loaded: true,
        project: project("p1", "App", { archivedAt: "2026-01-02T00:00:00.000Z" }),
        thread: null,
      }).kind,
    ).toBe("missing");
  });

  it("resolves a live thread or project", () => {
    const live = thread("t1", "2026-01-01T00:00:00Z");
    expect(
      resolveQuickCaptureDestination({
        target: threadTarget,
        loaded: false,
        project: null,
        thread: live,
      }),
    ).toEqual({ kind: "thread", thread: live });
    expect(
      resolveQuickCaptureDestination({
        target: projectTarget,
        loaded: true,
        project: project("p1", "App"),
        thread: null,
      }).kind,
    ).toBe("project");
  });
});

describe("quickCaptureTargetOptions", () => {
  it("lists pinned projects first and recent threads newest first", () => {
    const options = quickCaptureTargetOptions({
      projects: [
        project("p2", "Beta"),
        project("p1", "Alpha"),
        project("p3", "Zed", { pinnedAt: "2026-01-01T00:00:00.000Z" }),
        project("p4", "Old", { archivedAt: "2026-01-01T00:00:00.000Z" }),
      ],
      threads: [
        thread("t1", "2026-01-01T00:00:00Z"),
        thread("t2", "2026-01-03T00:00:00Z"),
        thread("t3", "2026-01-02T00:00:00Z", { archivedAt: "2026-01-04T00:00:00Z" }),
      ],
      selected: null,
    });
    expect(options.projects.map((option) => option.title)).toEqual(["Zed", "Alpha", "Beta"]);
    expect(options.threads.map((option) => option.title)).toEqual(["Thread t2", "Thread t1"]);
    expect(options.threads[0]?.projectTitle).toBe("Alpha");
  });

  it("keeps the saved thread listed past the recent limit", () => {
    const options = quickCaptureTargetOptions({
      projects: [],
      threads: [
        thread("t1", "2026-01-01T00:00:00Z"),
        thread("t2", "2026-01-02T00:00:00Z"),
        thread("t3", "2026-01-03T00:00:00Z"),
      ],
      selected: { kind: "thread", environmentId, threadId: ThreadId.make("t1") },
      threadLimit: 1,
    });
    expect(options.threads.map((option) => option.title)).toEqual(["Thread t3", "Thread t1"]);
  });
});
