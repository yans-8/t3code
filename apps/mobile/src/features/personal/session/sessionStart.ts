import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import {
  CommandId,
  DEFAULT_PROVIDER_INTERACTION_MODE,
  isListedThreadLineage,
  MessageId,
  ThreadId,
} from "@t3tools/contracts";

import type { QueuedThreadMessage } from "../../../state/thread-outbox-model";

type TemplateThread = Pick<
  EnvironmentThreadShell,
  | "environmentId"
  | "projectId"
  | "modelSelection"
  | "runtimeMode"
  | "archivedAt"
  | "deletedAt"
  | "updatedAt"
  | "lineage"
>;

export interface SessionStartProject<P> {
  readonly project: P;
  /** The newest thread in the project, whose model and access the coordinator reuses. */
  readonly template: TemplateThread;
}

/**
 * Projects a session can start in, the most recently active first. A project needs a thread of
 * its own: the coordinator takes that thread's model and access, as a new thread in the web
 * app takes the project's last choice.
 */
export function listSessionStartProjects<
  P extends Pick<EnvironmentProject, "environmentId" | "id">,
>(projects: ReadonlyArray<P>, threads: ReadonlyArray<TemplateThread>): SessionStartProject<P>[] {
  const newest = new Map<string, TemplateThread>();
  for (const thread of threads) {
    if (thread.archivedAt !== null || thread.deletedAt !== null) continue;
    if (!isListedThreadLineage(thread.lineage)) continue;
    const key = `${thread.environmentId}\u0000${thread.projectId}`;
    const current = newest.get(key);
    if (current === undefined || thread.updatedAt > current.updatedAt) newest.set(key, thread);
  }
  const starts: SessionStartProject<P>[] = [];
  for (const project of projects) {
    const template = newest.get(`${project.environmentId}\u0000${project.id}`);
    if (template !== undefined) starts.push({ project, template });
  }
  return starts.sort((left, right) =>
    right.template.updatedAt.localeCompare(left.template.updatedAt),
  );
}

/**
 * The outbox message that creates a coordinator in the project's folder with the start prompt as
 * its first message. The outbox sends it once the environment can take it.
 */
export function buildSessionStartMessage(input: {
  readonly project: Pick<EnvironmentProject, "environmentId" | "id" | "title" | "workspaceRoot">;
  readonly template: Pick<TemplateThread, "modelSelection" | "runtimeMode">;
  readonly prompt: string;
  readonly threadId: string;
  readonly messageId: string;
  readonly commandId: string;
  readonly createdAt: string;
}): QueuedThreadMessage {
  return {
    environmentId: input.project.environmentId,
    threadId: ThreadId.make(input.threadId),
    messageId: MessageId.make(input.messageId),
    commandId: CommandId.make(input.commandId),
    text: input.prompt.trim(),
    attachments: [],
    modelSelection: input.template.modelSelection,
    runtimeMode: input.template.runtimeMode,
    interactionMode: DEFAULT_PROVIDER_INTERACTION_MODE,
    creation: {
      projectId: input.project.id,
      projectTitle: input.project.title,
      projectCwd: input.project.workspaceRoot,
      workspaceMode: "local",
      branch: null,
      worktreePath: null,
    },
    createdAt: input.createdAt,
  };
}
