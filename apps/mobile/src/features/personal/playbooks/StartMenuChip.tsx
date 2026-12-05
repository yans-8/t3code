import { useAtomValue } from "@effect/atom-react";
import { TIDY_REVIEW_PLAYBOOK } from "@t3tools/client-runtime/personal/playbooks";
import type { EnvironmentId, ModelPreset, Playbook, ScopedProjectRef } from "@t3tools/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { useGT } from "gt-react-native";
import { useMemo } from "react";
import { Pressable } from "react-native";

import { Chip } from "../../../components/ui/Chip";
import { Menu } from "../../../components/ui/Menu";
import { environmentServerConfigsAtom } from "../../../state/server";
import { useWorkspaceEnvironments } from "../../../state/workspace";
import { useSelectWorkspaceDetail } from "../../layout/workspace/useSelectWorkspaceDetail";
import { useAppearancePreferences } from "../../settings/appearance/AppearancePreferencesProvider";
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
export function StartMenuChip(props: {
  readonly filteredProject: ScopedProjectRef | null;
  readonly onNewThread: () => void;
}) {
  const gt = useGT();
  const { themeAppearance } = useAppearancePreferences();
  const selectDetail = useSelectWorkspaceDetail();
  const { playbooks, presets, configs } = useStartChoices();
  const environmentCount = new Set(presets.map((entry) => entry.environmentId)).size;
  const actions = useMemo<MenuAction[]>(
    () => [
      { id: "new-thread", title: gt("New thread"), image: "square.and.pencil" },
      ...(PERSONAL_SHELL
        ? [
            { id: "new-folder", title: gt("New folder…"), image: "folder.badge.plus" },
            {
              id: "tidy-threads",
              title: gt("Tidy threads"),
              subtitle: gt("Starts a review thread"),
              image: "paintbrush",
            },
          ]
        : []),
      ...(playbooks.length > 0
        ? [
            {
              id: "playbooks",
              title: gt("Playbooks"),
              displayInline: true,
              subactions: playbooks.map((playbook): MenuAction => ({
                id: `playbook:${playbook.id}`,
                title: playbook.name,
                subtitle: playbook.send ? gt("Sends right away") : gt("Fills the message"),
                image: "bolt.circle",
              })),
            } satisfies MenuAction,
          ]
        : []),
      ...(presets.length > 0
        ? [
            {
              id: "presets",
              title: gt("New thread with preset"),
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

  return (
    <Menu
      title={gt("Start")}
      actions={actions}
      onPressAction={({ nativeEvent }) => select(nativeEvent.event)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Start a thread, a playbook or a preset")}
        hitSlop={6}
      >
        <Chip
          label={gt("Start")}
          icon="plus"
          trailingIcon="chevron.down"
          glass
          colorScheme={themeAppearance}
        />
      </Pressable>
    </Menu>
  );
}
