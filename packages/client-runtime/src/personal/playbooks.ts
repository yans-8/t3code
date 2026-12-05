import type { EnvironmentId, ModelPreset, Playbook, ScopedProjectRef } from "@t3tools/contracts";

interface PlaybookProjectCandidate {
  readonly id: string;
  readonly environmentId: EnvironmentId;
  readonly archivedAt?: string | null | undefined;
}

/** The playbook's own project while it still exists and is not archived. */
function findPlaybookProject(
  playbook: Pick<Playbook, "project">,
  projects: ReadonlyArray<PlaybookProjectCandidate>,
): ScopedProjectRef | null {
  const ref = playbook.project;
  if (!ref) return null;
  const found = projects.some(
    (project) =>
      project.id === ref.projectId &&
      project.environmentId === ref.environmentId &&
      project.archivedAt == null,
  );
  return found ? ref : null;
}

function findPlaybookPreset(
  playbook: Pick<Playbook, "presetId">,
  presets: ReadonlyArray<ModelPreset>,
): ModelPreset | null {
  if (playbook.presetId === undefined) return null;
  return presets.find((preset) => preset.id === playbook.presetId) ?? null;
}

export interface PlaybookIssues {
  readonly projectMissing: boolean;
  readonly presetMissing: boolean;
}

/** A named project or preset that no longer exists; running falls back to the current one. */
export function playbookIssues(
  playbook: Playbook,
  projects: ReadonlyArray<PlaybookProjectCandidate>,
  presets: ReadonlyArray<ModelPreset>,
): PlaybookIssues {
  return {
    projectMissing:
      playbook.project !== undefined && findPlaybookProject(playbook, projects) === null,
    presetMissing:
      playbook.presetId !== undefined && findPlaybookPreset(playbook, presets) === null,
  };
}

export interface PlaybookTarget {
  /** Null when neither the playbook nor the current context names a project. */
  readonly projectRef: ScopedProjectRef | null;
  /** Null means the new thread keeps the model it would get anyway. */
  readonly preset: ModelPreset | null;
}

/**
 * Where a run goes: the playbook's project, else the current one. Presets belong to an
 * environment, so the preset is looked up on the environment the thread lands in.
 */
export function resolvePlaybookTarget(input: {
  readonly playbook: Playbook;
  readonly projects: ReadonlyArray<PlaybookProjectCandidate>;
  readonly currentProjectRef: ScopedProjectRef | null;
  readonly presetsFor: (environmentId: EnvironmentId) => ReadonlyArray<ModelPreset>;
}): PlaybookTarget {
  const projectRef = findPlaybookProject(input.playbook, input.projects) ?? input.currentProjectRef;
  return {
    projectRef,
    preset:
      projectRef === null
        ? null
        : findPlaybookPreset(input.playbook, input.presetsFor(projectRef.environmentId)),
  };
}

/**
 * Tidy is a review turn, not a client heuristic: the agent reads every open thread with the
 * calendar, Atlas and project notes (the `tidy-threads` skill), proposes folders, archives,
 * snoozes and renames, and applies them only after the user approves in the thread. It runs as a
 * playbook with no project or preset, so it lands in the current project on its current model.
 */
export const TIDY_REVIEW_PLAYBOOK: Playbook = {
  id: "tidy-threads-review",
  name: "Tidy threads",
  message:
    // oxlint-disable-next-line t3code/no-untranslated-copy -- an instruction to the agent, not interface copy
    "Tidy my threads. Use the tidy-threads skill: review every open thread against my calendar, Atlas and project notes, show the proposed folders, archives, snoozes, renames and Atlas check-offs, and apply them only after I approve.",
  send: true,
};

/** A send with nothing to send would only show a validation error, so it focuses instead. */
export function playbookLaunchMode(playbook: Pick<Playbook, "message" | "send">): "send" | "focus" {
  return playbook.send && playbook.message.trim().length > 0 ? "send" : "focus";
}

export function movePlaybook(
  playbooks: ReadonlyArray<Playbook>,
  id: string,
  direction: -1 | 1,
): ReadonlyArray<Playbook> {
  const index = playbooks.findIndex((playbook) => playbook.id === id);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= playbooks.length) return playbooks;
  const next = [...playbooks];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}

export function replacePlaybook(
  playbooks: ReadonlyArray<Playbook>,
  next: Playbook,
): ReadonlyArray<Playbook> {
  return playbooks.map((playbook) => (playbook.id === next.id ? next : playbook));
}
