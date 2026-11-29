import type { OrchestrationV2Run, ScopedThreadRef } from "@t3tools/contracts";

import type { EnvironmentThreadShell } from "../state/shell.ts";

/**
 * Both threads of a comparison carry this tag, so the pair survives reloads and other clients
 * see it. The group id keeps two comparisons from the same thread apart.
 */
const COMPARE_TAG_PREFIX = "compare:";

export function compareThreadTag(groupId: string): string {
  return `${COMPARE_TAG_PREFIX}${groupId}`;
}

export function compareTagsOf(tags: ReadonlyArray<string> | undefined): ReadonlyArray<string> {
  return (tags ?? []).filter((tag) => tag.startsWith(COMPARE_TAG_PREFIX));
}

/** The run a comparison forks from: the latest completed one, so a later failure is left out. */
export function compareForkRunId(
  runs: ReadonlyArray<Pick<OrchestrationV2Run, "id" | "status" | "ordinal">>,
): OrchestrationV2Run["id"] | null {
  let latest: Pick<OrchestrationV2Run, "id" | "status" | "ordinal"> | null = null;
  for (const run of runs) {
    if (run.status !== "completed") continue;
    if (latest === null || run.ordinal > latest.ordinal) latest = run;
  }
  return latest?.id ?? null;
}

type CompareShell = Pick<
  EnvironmentThreadShell,
  "environmentId" | "id" | "archivedAt" | "deletedAt" | "createdAt"
> & { readonly source: { readonly tags?: ReadonlyArray<string> | undefined } };

/**
 * The other live thread of `thread`'s comparison. A tag shared by more or fewer than one other
 * thread is a finished or tangled comparison and shows nothing. The newest pair wins.
 */
export function findComparePartner<Shell extends CompareShell>(
  thread: CompareShell,
  shells: ReadonlyArray<Shell>,
): Shell | null {
  let found: Shell | null = null;
  for (const tag of compareTagsOf(thread.source.tags)) {
    const others = shells.filter(
      (shell) =>
        shell.environmentId === thread.environmentId &&
        shell.id !== thread.id &&
        shell.archivedAt === null &&
        shell.deletedAt === null &&
        shell.source.tags?.includes(tag) === true,
    );
    const [only] = others;
    if (others.length !== 1 || only === undefined) continue;
    if (found === null || only.createdAt > found.createdAt) found = only;
  }
  return found;
}

/** When the comparison started: the newer thread of the pair was made for it. */
export function compareStartedAt(
  left: Pick<EnvironmentThreadShell, "createdAt">,
  right: Pick<EnvironmentThreadShell, "createdAt">,
): string {
  return left.createdAt > right.createdAt ? left.createdAt : right.createdAt;
}

/** A side's reply is done once it ran a turn since the comparison started and is idle again. */
export function compareSideFinished(
  shell: Pick<EnvironmentThreadShell, "latestRun" | "runtime">,
  startedAt: string,
): boolean {
  const run = shell.latestRun;
  if (run === null || run.completedAt === null || run.completedAt < startedAt) return false;
  return shell.runtime?.activeRunId == null;
}

export interface CompareKeepPlan {
  readonly archive: ScopedThreadRef;
  /** Set when the archived thread is on the main screen, which then shows the kept one. */
  readonly navigateTo: ScopedThreadRef | null;
  /** The thread whose right panel shows the archived one as a tab, to close it. */
  readonly closeTabIn: ScopedThreadRef | null;
}

export function resolveCompareKeep(input: {
  readonly kept: ScopedThreadRef;
  readonly other: ScopedThreadRef;
  /** The thread on the main screen. */
  readonly onScreen: ScopedThreadRef;
}): CompareKeepPlan {
  const otherOnScreen =
    input.onScreen.environmentId === input.other.environmentId &&
    input.onScreen.threadId === input.other.threadId;
  return otherOnScreen
    ? { archive: input.other, navigateTo: input.kept, closeTabIn: null }
    : { archive: input.other, navigateTo: null, closeTabIn: input.onScreen };
}
