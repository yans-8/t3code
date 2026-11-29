import type { EnvironmentId, ProjectId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { buildSessionStartMessage, listSessionStartProjects } from "./sessionStart";

const ENV = "env-a" as EnvironmentId;
const project = (id: string) => ({
  environmentId: ENV,
  id: id as ProjectId,
  title: `Project ${id}`,
  workspaceRoot: `/work/${id}`,
});
const modelSelection = { instanceId: "claude", model: "claude-opus" } as never;
const root = { parentThreadId: null, relationshipToParent: null, rootThreadId: "t" as ThreadId };
const thread = (projectId: string, updatedAt: string, overrides: Record<string, unknown> = {}) => ({
  environmentId: ENV,
  projectId: projectId as ProjectId,
  modelSelection,
  runtimeMode: "full-access" as const,
  archivedAt: null,
  deletedAt: null,
  updatedAt,
  lineage: root,
  ...overrides,
});

describe("listSessionStartProjects", () => {
  it("lists projects with a thread, the most recently active first", () => {
    const starts = listSessionStartProjects(
      [project("a"), project("b"), project("empty")],
      [
        thread("a", "2026-11-27T10:00:00.000Z"),
        thread("b", "2026-11-28T10:00:00.000Z"),
        thread("a", "2026-11-29T10:00:00.000Z", { archivedAt: "2026-11-29T11:00:00.000Z" }),
        thread("a", "2026-11-29T12:00:00.000Z", {
          lineage: { ...root, relationshipToParent: "subagent", parentThreadId: "p" },
        }),
      ],
    );
    expect(starts.map((start) => [start.project.id, start.template.updatedAt])).toEqual([
      ["b", "2026-11-28T10:00:00.000Z"],
      ["a", "2026-11-27T10:00:00.000Z"],
    ]);
  });
});

describe("buildSessionStartMessage", () => {
  it("creates a local coordinator that sends the start prompt", () => {
    const message = buildSessionStartMessage({
      project: project("a"),
      template: thread("a", "2026-11-27T10:00:00.000Z"),
      prompt: "  start atlas in session mode \n",
      threadId: "thread-1",
      messageId: "message-1",
      commandId: "command-1",
      createdAt: "2026-11-29T07:00:00.000Z",
    });
    expect(message).toMatchObject({
      environmentId: ENV,
      threadId: "thread-1",
      text: "start atlas in session mode",
      modelSelection,
      runtimeMode: "full-access",
      interactionMode: "default",
      creation: {
        projectId: "a",
        projectCwd: "/work/a",
        workspaceMode: "local",
        branch: null,
        worktreePath: null,
      },
    });
  });
});
