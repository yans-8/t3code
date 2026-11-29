import {
  modelPresetHasStaleOptions,
  modelPresetOptionLabels,
} from "@t3tools/client-runtime/personal/model-presets";
import {
  playbookLaunchMode,
  resolvePlaybookTarget,
} from "@t3tools/client-runtime/personal/playbooks";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type {
  EnvironmentId,
  ModelPreset,
  Playbook,
  ProjectId,
  ScopedProjectRef,
  ServerConfig,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { msg } from "gt-react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { m } from "../../../i18n/messages";
import { resolveSelectableModelSelection } from "../../../lib/modelOptions";
import { appAtomRegistry } from "../../../state/atom-registry";
import { mobilePreferencesAtom } from "../../../state/preferences";
import { environmentProjects } from "../../../state/projects";
import { environmentServerConfigsAtom } from "../../../state/server";
import {
  createNewTaskDraft,
  setComposerDraftText,
  updateComposerDraftSettings,
  waitForComposerDraftsLoaded,
} from "../../../state/use-composer-drafts";

export type PlaybookLaunchMode = "send" | "focus";

/** What a playbook's new draft does once its screen shows it; taken exactly once. */
const pendingLaunches = new Map<string, PlaybookLaunchMode>();

export function takePlaybookLaunch(draftKey: string | null): PlaybookLaunchMode | null {
  if (draftKey === null) return null;
  const mode = pendingLaunches.get(draftKey) ?? null;
  pendingLaunches.delete(draftKey);
  return mode;
}

export interface ModelPresetReadiness {
  readonly ready: boolean;
  /** Provider · model · options, as the picker would show it. */
  readonly summary: string;
  readonly reason: string | null;
}

/** Whether a preset can run on `config` for `projectId`, and why not. */
export function modelPresetReadiness(
  config: ServerConfig | undefined,
  preset: ModelPreset,
  projectId: ProjectId | null,
): ModelPresetReadiness {
  const selection = preset.modelSelection;
  const provider = config?.providers.find(
    (candidate) => candidate.instanceId === selection.instanceId,
  );
  const model = provider?.models.find((candidate) => candidate.slug === selection.model);
  const descriptors = model?.capabilities?.optionDescriptors ?? [];
  const summary = [
    provider?.displayName ?? selection.instanceId,
    model?.name ?? selection.model,
    ...modelPresetOptionLabels(selection, descriptors),
  ].join(" · ");
  const unavailable = (reason: string) => ({ ready: false, summary, reason });
  if (provider === undefined) {
    return unavailable(m(msg("The provider account for this preset was removed.")));
  }
  if (resolveSelectableModelSelection(config, selection, projectId) === null) {
    return unavailable(
      m(
        msg("{provider} is not ready. Check provider settings.", {
          provider: provider.displayName ?? selection.instanceId,
        }),
      ),
    );
  }
  if (provider.models.length > 0 && model === undefined) {
    return unavailable(
      m(
        msg("{provider} no longer offers {model}.", {
          provider: provider.displayName ?? selection.instanceId,
          model: selection.model,
        }),
      ),
    );
  }
  if (modelPresetHasStaleOptions(selection, descriptors)) {
    return unavailable(
      m(
        msg("{model} no longer offers some of these settings. Update the preset.", {
          model: model?.name ?? selection.model,
        }),
      ),
    );
  }
  return { ready: true, summary, reason: null };
}

/** The project a launch falls back to: the list's filter, else the last project used. */
function currentProjectRef(filtered: ScopedProjectRef | null): ScopedProjectRef | null {
  if (filtered !== null) return filtered;
  const preferences = appAtomRegistry.get(mobilePreferencesAtom);
  const last = AsyncResult.isSuccess(preferences) ? preferences.value.lastThreadProject : undefined;
  return last === undefined
    ? null
    : {
        environmentId: last.environmentId as EnvironmentId,
        projectId: last.projectId as ProjectId,
      };
}

function findProject(ref: ScopedProjectRef): EnvironmentProject | undefined {
  return appAtomRegistry
    .get(environmentProjects.projectsAtom)
    .find(
      (project) =>
        project.environmentId === ref.environmentId &&
        project.id === ref.projectId &&
        project.archivedAt == null,
    );
}

export interface DraftDestination {
  readonly draftId: string;
  readonly title: string;
}

async function openDraft(input: {
  readonly project: EnvironmentProject;
  readonly message: string;
  readonly preset: ModelPreset | null;
  readonly presetOwner: string;
  readonly launch: PlaybookLaunchMode;
}): Promise<DraftDestination | null> {
  try {
    await waitForComposerDraftsLoaded();
  } catch {
    Dialog.alert(m(msg("Could not start the thread")), m(msg("Drafts could not be loaded.")));
    return null;
  }
  const { project } = input;
  const draftKey = createNewTaskDraft({
    environmentId: project.environmentId,
    projectId: project.id,
  });
  if (input.message !== "") setComposerDraftText(draftKey, input.message);
  let launch = input.launch;
  if (input.preset !== null) {
    const readiness = modelPresetReadiness(
      appAtomRegistry.get(environmentServerConfigsAtom).get(project.environmentId),
      input.preset,
      project.id,
    );
    if (readiness.ready) {
      updateComposerDraftSettings(draftKey, { modelSelection: input.preset.modelSelection });
    } else {
      // A send on the wrong model would surprise; leave it for the user to look at.
      launch = "focus";
      Dialog.alert(
        m(msg("{name} is using the current model", { name: input.presetOwner })),
        readiness.reason ?? undefined,
      );
    }
  }
  pendingLaunches.set(draftKey, launch);
  return { draftId: draftKey, title: project.title };
}

/**
 * Opens a playbook's new thread the way New thread does: its project (else the list's or the
 * last one), its preset's model, and its message, sent right away when it is a sending one.
 */
export async function launchPlaybook(
  playbook: Playbook,
  filteredProject: ScopedProjectRef | null,
): Promise<DraftDestination | null> {
  const configs = appAtomRegistry.get(environmentServerConfigsAtom);
  const projects = appAtomRegistry.get(environmentProjects.projectsAtom);
  const fallbackProject = projects.find((candidate) => candidate.archivedAt == null);
  const currentRef = currentProjectRef(filteredProject);
  const fallbackRef = fallbackProject
    ? { environmentId: fallbackProject.environmentId, projectId: fallbackProject.id }
    : null;
  const presetsFor = (environmentId: EnvironmentId) =>
    configs.get(environmentId)?.settings.modelPresets ?? [];
  const target = resolvePlaybookTarget({
    playbook,
    projects,
    currentProjectRef:
      currentRef !== null && findProject(currentRef) !== undefined ? currentRef : fallbackRef,
    presetsFor,
  });
  const project =
    (target.projectRef === null ? undefined : findProject(target.projectRef)) ?? fallbackProject;
  if (project === undefined) {
    Dialog.alert(m(msg("Add a project to run {name}", { name: playbook.name })));
    return null;
  }
  const preset =
    target.preset ??
    (playbook.presetId !== undefined
      ? (presetsFor(project.environmentId).find(
          (candidate) => candidate.id === playbook.presetId,
        ) ?? null)
      : null);
  return openDraft({
    project,
    message: playbook.message,
    preset,
    presetOwner: playbook.name,
    launch: playbookLaunchMode(playbook),
  });
}

/** A new thread on a preset's model, in the list's or the last project on its environment. */
export async function launchModelPreset(
  preset: ModelPreset,
  environmentId: EnvironmentId,
  filteredProject: ScopedProjectRef | null,
): Promise<DraftDestination | null> {
  const current = currentProjectRef(filteredProject);
  const project =
    (current !== null && current.environmentId === environmentId
      ? findProject(current)
      : undefined) ??
    appAtomRegistry
      .get(environmentProjects.projectsAtom)
      .find(
        (candidate) => candidate.environmentId === environmentId && candidate.archivedAt == null,
      );
  if (project === undefined) {
    Dialog.alert(m(msg("Add a project to use {name}", { name: preset.name })));
    return null;
  }
  return openDraft({ project, message: "", preset, presetOwner: preset.name, launch: "focus" });
}
