import type {
  EnvironmentProject,
  EnvironmentThreadShell,
} from "@t3tools/client-runtime/state/shell";
import type { QuickCaptureTarget } from "@t3tools/contracts";

export type QuickCaptureDestination =
  | { readonly kind: "unset" }
  | { readonly kind: "loading" }
  | { readonly kind: "missing" }
  | { readonly kind: "thread"; readonly thread: EnvironmentThreadShell }
  | { readonly kind: "project"; readonly project: EnvironmentProject };

/** `loaded` is whether the target's environment has delivered its threads and projects. */
export function resolveQuickCaptureDestination(input: {
  readonly target: QuickCaptureTarget | null;
  readonly loaded: boolean;
  readonly project: EnvironmentProject | null;
  readonly thread: EnvironmentThreadShell | null;
}): QuickCaptureDestination {
  const { target } = input;
  if (target === null) return { kind: "unset" };
  if (target.kind === "thread") {
    if (input.thread && input.thread.archivedAt === null)
      return { kind: "thread", thread: input.thread };
  } else if (input.project && !input.project.archivedAt) {
    return { kind: "project", project: input.project };
  }
  return input.loaded ? { kind: "missing" } : { kind: "loading" };
}

export function quickCaptureTargetKey(target: QuickCaptureTarget): string {
  return target.kind === "thread"
    ? `thread:${target.environmentId}:${target.threadId}`
    : `project:${target.environmentId}:${target.projectId}`;
}

export interface QuickCaptureOption {
  readonly key: string;
  readonly target: QuickCaptureTarget;
  readonly title: string;
  /** The project a thread belongs to. */
  readonly projectTitle: string | null;
}

/**
 * Projects (pinned first) and the most recently active threads. The saved target stays listed
 * even when it is older than the recent ones.
 */
export function quickCaptureTargetOptions(input: {
  readonly projects: ReadonlyArray<EnvironmentProject>;
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly selected: QuickCaptureTarget | null;
  readonly threadLimit?: number;
  readonly selectedKey?: string;
}) {
  const projectTitles = new Map(
    input.projects.map((project) => [`${project.environmentId}:${project.id}`, project.title]),
  );
  const projects: QuickCaptureOption[] = input.projects
    .filter((project) => !project.archivedAt && !project.isScratch)
    .toSorted(
      (left, right) =>
        Number(Boolean(right.pinnedAt)) - Number(Boolean(left.pinnedAt)) ||
        left.title.localeCompare(right.title),
    )
    .map((project) => {
      const target = {
        kind: "project" as const,
        environmentId: project.environmentId,
        projectId: project.id,
      };
      return {
        key: quickCaptureTargetKey(target),
        target,
        title: project.title,
        projectTitle: null,
      };
    });
  const selectedKey =
    input.selectedKey || (input.selected ? quickCaptureTargetKey(input.selected) : null);
  const limit = input.threadLimit ?? 20;
  const threads: QuickCaptureOption[] = [];
  for (const thread of input.threads
    .filter((candidate) => candidate.archivedAt === null)
    .toSorted((left, right) => right.updatedAt.localeCompare(left.updatedAt))) {
    const target = {
      kind: "thread" as const,
      environmentId: thread.environmentId,
      threadId: thread.id,
    };
    const key = quickCaptureTargetKey(target);
    if (threads.length >= limit && key !== selectedKey) continue;
    threads.push({
      key,
      target,
      title: thread.title,
      projectTitle: projectTitles.get(`${thread.environmentId}:${thread.projectId}`) ?? null,
    });
  }
  return { projects, threads };
}
