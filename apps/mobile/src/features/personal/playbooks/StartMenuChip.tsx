import { useAtomValue } from "@effect/atom-react";
import { TIDY_REVIEW_PLAYBOOK } from "@t3tools/client-runtime/personal/playbooks";
import type { EnvironmentId, ModelPreset, Playbook, ScopedProjectRef } from "@t3tools/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { useGT, useMessages } from "gt-react-native";
import { createContext, use, useMemo, type ReactNode } from "react";
import { useAdaptiveWorkspaceLayout } from "../../layout/adaptive-workspace-context";

import type { AppBarMenu } from "../../../components/ui/AppBar.types";
import { appBarMenuItemsFromActions } from "../../../components/ui/menuActionItems";
import { useProjects } from "../../../state/entities";
import { buildHomeProjectScopes, resolveHomeProjectFilterScope } from "../../home/homeThreadList";
import { useHomeListOptions } from "../../home/home-list-options";
import { environmentServerConfigsAtom } from "../../../state/server";
import { useWorkspaceEnvironments } from "../../../state/workspace";
import { useSelectWorkspaceDetail } from "../../layout/workspace/useSelectWorkspaceDetail";
import { useAskT3 } from "../../threads/useAskT3";
import { createThreadFolder } from "../folders/threadFolderActions";
import { PERSONAL_SHELL } from "../personal-shell";
import { launchModelPreset, launchPlaybook, modelPresetReadiness } from "./playbookLaunch";

interface EnvironmentPreset {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly preset: ModelPreset;
}

/** Playbooks of every connected environment, once each; and every environment's presets. */
function useStartChoices() {
  const environments = useWorkspaceEnvironments();
  const configs = useAtomValue(environmentServerConfigsAtom);
  return useMemo(() => {
    const seen = new Set<string>();
    const playbooks: Playbook[] = [];
    const presets: EnvironmentPreset[] = [];
    for (const environment of environments) {
      const config = configs.get(environment.environmentId);
      if (environment.connectionState !== "connected" || config === undefined) continue;
      for (const playbook of config.settings.playbooks) {
        if (seen.has(playbook.id)) continue;
        seen.add(playbook.id);
        playbooks.push(playbook);
      }
      for (const preset of config.settings.modelPresets) {
        presets.push({
          environmentId: environment.environmentId,
          environmentLabel: environment.environmentLabel,
          preset,
        });
      }
    }
    return { playbooks, presets, configs };
  }, [configs, environments]);
}

/**
 * The Threads list's start menu: a new thread, a folder, a Tidy review, a playbook (its project,
 * preset and first message), or a new thread on a model preset. Outside the personal shell it is
 * hidden until there is a playbook or a preset.
 */
export function useStartMenu(props: {
  readonly filteredProject: ScopedProjectRef | null;
  readonly onNewThread: () => void;
}) {
  const gt = useGT();
  const selectDetail = useSelectWorkspaceDetail();
  const askT3 = useAskT3();
  const { playbooks, presets, configs } = useStartChoices();
  const environmentCount = new Set(presets.map((entry) => entry.environmentId)).size;
  const actions = useMemo<MenuAction[]>(
    () => [
      { id: "new-thread", title: gt`New thread`, image: "square.and.pencil" },
      ...(PERSONAL_SHELL
        ? [
            { id: "start-by-voice", title: gt`Ask T3 by voice`, image: "mic" },
            { id: "new-folder", title: gt`New folder…`, image: "folder.badge.plus" },
            {
              id: "tidy-threads",
              title: gt`Tidy threads`,
              subtitle: gt`Starts a review thread`,
              image: "paintbrush",
            },
          ]
        : []),
      ...(playbooks.length > 0
        ? [
            {
              id: "playbooks",
              title: gt`Playbooks`,
              displayInline: true,
              subactions: playbooks.map((playbook): MenuAction => ({
                id: `playbook:${playbook.id}`,
                title: playbook.name,
                subtitle: playbook.send ? gt`Sends right away` : gt`Fills the message`,
                image: "bolt.circle",
              })),
            } satisfies MenuAction,
          ]
        : []),
      ...(presets.length > 0
        ? [
            {
              id: "presets",
              title: gt`New thread with preset`,
              image: "slider.horizontal.3",
              ...(presets.length <= 4 ? { displayInline: true } : {}),
              subactions: presets.map((entry, index): MenuAction => ({
                id: `preset:${index}`,
                title:
                  environmentCount > 1
                    ? `${entry.preset.name} · ${entry.environmentLabel}`
                    : entry.preset.name,
                subtitle: modelPresetReadiness(configs.get(entry.environmentId), entry.preset, null)
                  .summary,
              })),
            } satisfies MenuAction,
          ]
        : []),
    ],
    [configs, environmentCount, gt, playbooks, presets],
  );
  if (!PERSONAL_SHELL && playbooks.length === 0 && presets.length === 0) return null;

  const open = (destination: Awaited<ReturnType<typeof launchPlaybook>>) => {
    if (destination === null) return;
    selectDetail({ name: "Thread", params: { draft: destination } });
  };
  const select = (id: string) => {
    if (id === "new-thread") {
      props.onNewThread();
      return;
    }
    if (id === "start-by-voice") {
      askT3();
      return;
    }
    if (id === "new-folder") {
      void createThreadFolder();
      return;
    }
    if (id === "tidy-threads") {
      // The same review the Mac's Tidy threads starts: the playbook's message, sent right away.
      void launchPlaybook(TIDY_REVIEW_PLAYBOOK, props.filteredProject).then(open);
      return;
    }
    if (id.startsWith("playbook:")) {
      const playbook = playbooks.find((candidate) => `playbook:${candidate.id}` === id);
      if (playbook) void launchPlaybook(playbook, props.filteredProject).then(open);
      return;
    }
    if (id.startsWith("preset:")) {
      const entry = presets[Number(id.slice("preset:".length))];
      if (entry) {
        void launchModelPreset(entry.preset, entry.environmentId, props.filteredProject).then(open);
      }
    }
  };

  return {
    actions,
    select,
    menu: {
      title: gt`Start`,
      icon: "square.and.pencil",
      items: appBarMenuItemsFromActions(actions, select).map((item, index) =>
        "items" in item ? { ...item, inline: actions[index]?.displayInline } : item,
      ),
    } satisfies AppBarMenu,
  } as const;
}

/** Uses the live list filters and the same project selection as the old Start chip. */
function useResolvedStartMenu(onNewThread: () => void) {
  const m = useMessages();
  const projects = useProjects();
  const environments = useWorkspaceEnvironments();
  const { options } = useHomeListOptions(
    new Set(environments.filter((env) => env.isEnabled).map((env) => env.environmentId)),
  );
  const scope = useMemo(
    () =>
      options.selectedProjectKey === null
        ? null
        : resolveHomeProjectFilterScope(
            buildHomeProjectScopes(
              {
                projects,
                environmentId: options.selectedEnvironmentId,
                projectGroupingMode: options.projectGroupingMode,
              },
              m,
            ),
            projects,
            {
              selectedProjectKey: options.selectedProjectKey,
              projectGroupingMode: options.projectGroupingMode,
            },
          ),
    [
      options.selectedProjectKey,
      options.selectedEnvironmentId,
      options.projectGroupingMode,
      projects,
      m,
    ],
  );
  const filteredProject = useMemo(() => {
    const refs = scope?.projectRefs ?? [];
    const connected = new Set(
      environments
        .filter((env) => env.connectionState === "connected")
        .map((env) => env.environmentId),
    );
    const isUnarchived = (ref: ScopedProjectRef) =>
      projects.find(
        (project) => project.environmentId === ref.environmentId && project.id === ref.projectId,
      )?.archivedAt == null;
    return (
      refs.find(
        (ref) => ref.environmentId === options.selectedEnvironmentId && isUnarchived(ref),
      ) ??
      refs.find((ref) => connected.has(ref.environmentId) && isUnarchived(ref)) ??
      refs.find(isUnarchived) ??
      refs[0] ??
      null
    );
  }, [scope, environments, projects, options.selectedEnvironmentId]);
  return useStartMenu({ filteredProject, onNewThread });
}

const WorkspaceStartMenuContext = createContext<ReturnType<typeof useResolvedStartMenu>>(null);

function PersonalWorkspaceStartMenuProvider({ children }: { readonly children: ReactNode }) {
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  const start = useResolvedStartMenu(startNewTask);
  return <WorkspaceStartMenuContext value={start}>{children}</WorkspaceStartMenuContext>;
}

export function WorkspaceStartMenuProvider({ children }: { readonly children: ReactNode }) {
  return PERSONAL_SHELL ? (
    <PersonalWorkspaceStartMenuProvider>{children}</PersonalWorkspaceStartMenuProvider>
  ) : (
    children
  );
}

export function useWorkspaceStartMenu() {
  return use(WorkspaceStartMenuContext);
}
