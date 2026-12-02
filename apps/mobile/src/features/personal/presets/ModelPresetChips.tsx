import { useAtomValue } from "@effect/atom-react";
import {
  modelPresetOptionLabels,
  moveModelPreset,
} from "@t3tools/client-runtime/personal/model-presets";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  MODEL_PRESET_NAME_MAX_LENGTH,
  type EnvironmentId,
  type ModelPreset,
  type ModelSelection,
  type ProjectId,
  type ServerConfig,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import type { MenuAction } from "@react-native-menu/menu";
import * as Haptics from "../../../lib/appHaptics";
import { useGT } from "gt-react-native";
import { Pressable, ScrollView, View } from "react-native";

import { AppText } from "../../../components/ui/AppText";
import { Chip } from "../../../components/ui/Chip";
import * as Dialog from "../../../components/ui/Dialog";
import { Menu } from "../../../components/ui/Menu";
import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentServerConfigsAtom, serverEnvironment } from "../../../state/server";
import { modelPresetReadiness } from "../playbooks/playbookLaunch";
import { renameModelPreset } from "./renameModelPreset";
import { preservePresetSpeed, resolveRecommendedModelPresets } from "./recommendedModelPresets";

function normalizeOptions(options: ModelSelection["options"]) {
  return [...(options ?? [])].sort((left, right) => left.id.localeCompare(right.id));
}

export function sameSelection(left: ModelSelection, right: ModelSelection | null): boolean {
  if (right === null || left.instanceId !== right.instanceId || left.model !== right.model) {
    return false;
  }
  const leftOptions = normalizeOptions(left.options);
  const rightOptions = normalizeOptions(right.options);
  if (leftOptions.length !== rightOptions.length) return false;
  return leftOptions.every(
    (option, index) =>
      option.id === rightOptions[index]!.id && option.value === rightOptions[index]!.value,
  );
}

function defaultPresetName(config: ServerConfig | undefined, selection: ModelSelection): string {
  const provider = config?.providers.find(
    (candidate) => candidate.instanceId === selection.instanceId,
  );
  const model = provider?.models.find((candidate) => candidate.slug === selection.model);
  const descriptors = model?.capabilities?.optionDescriptors ?? [];
  const label = [model?.name ?? selection.model, ...modelPresetOptionLabels(selection, descriptors)]
    .filter((part) => part.length > 0)
    .join(" · ");
  return label.slice(0, MODEL_PRESET_NAME_MAX_LENGTH);
}

/** Model presets live in each environment's server settings. */
function writePresets(
  environmentId: EnvironmentId,
  next: (current: ReadonlyArray<ModelPreset>) => ReadonlyArray<ModelPreset>,
): void {
  const current =
    appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId)?.settings.modelPresets ??
    [];
  void runAtomCommand(
    appAtomRegistry,
    serverEnvironment.updateSettings,
    { environmentId, input: { patch: { modelPresets: [...next(current)] } } },
    { reportFailure: true },
  );
}

function promptPresetName(input: {
  readonly title: string;
  readonly initialValue: string;
  readonly confirmText: string;
  readonly onName: (name: string) => void;
}) {
  Dialog.prompt({
    title: input.title,
    initialValue: input.initialValue,
    confirmText: input.confirmText,
    onConfirm: (value) => {
      const name = value.replace(/\s+/gu, " ").trim().slice(0, MODEL_PRESET_NAME_MAX_LENGTH);
      if (name.length > 0) input.onName(name);
    },
  });
}

/**
 * Named model picks at the top of the model sheet: tap applies one, long press renames,
 * updates to the current pick, moves or deletes it, and "Save current" adds the current pick.
 */
export function ModelPresetChips(props: {
  readonly environmentId: EnvironmentId | null;
  readonly projectId: ProjectId | null;
  readonly currentSelection: ModelSelection | null;
  readonly now: number;
  readonly lockedProviderInstanceId?: ModelSelection["instanceId"] | undefined;
  readonly onApply: (selection: ModelSelection) => void;
}) {
  const gt = useGT();
  const configs = useAtomValue(environmentServerConfigsAtom);
  const { environmentId, currentSelection } = props;
  if (environmentId === null) return null;
  const config = configs.get(environmentId);
  const presets = config?.settings.modelPresets ?? [];
  const recommendations =
    config &&
    resolveRecommendedModelPresets(
      config,
      props.projectId,
      resolveProjectSettings(config.settings, props.projectId).settings.defaultModelSelection,
      props.now,
      props.lockedProviderInstanceId,
    );

  // The recommended row already offers each mode on its best account: a saved preset that picks
  // the same model would only repeat it, and one that shares a name needs its account to tell apart.
  const recommended = (config && recommendations ? recommendations : []).map((recommendation) => {
    const modeName =
      recommendation.mode === "quick"
        ? gt("Quick")
        : recommendation.mode === "work"
          ? gt("Work")
          : gt("Deep");
    const selection =
      recommendation.usesSavedDefault || !config
        ? recommendation.selection
        : preservePresetSpeed(recommendation.selection, currentSelection, config.providers);
    return { recommendation, modeName, selection };
  });
  const savedPresets = presets.flatMap((preset, index) =>
    recommended.some((entry) => sameSelection(entry.selection, preset.modelSelection))
      ? []
      : [{ preset, index }],
  );
  const savedPresetLabel = (preset: ModelPreset) => {
    const name = preset.name.trim().toLocaleLowerCase();
    const shared =
      recommended.some((entry) => entry.modeName.toLocaleLowerCase() === name) ||
      presets.some(
        (other) => other.id !== preset.id && other.name.trim().toLocaleLowerCase() === name,
      );
    if (!shared) return preset.name;
    const instanceId = preset.modelSelection.instanceId;
    const account =
      config?.providers.find((provider) => provider.instanceId === instanceId)?.displayName ??
      instanceId;
    return gt("{name} · {account}", { name: preset.name, account });
  };

  const saveCurrent = () => {
    if (currentSelection === null) return;
    promptPresetName({
      title: gt("Save as preset"),
      initialValue: defaultPresetName(config, currentSelection),
      confirmText: gt("Save", { $context: "verb, save a model preset" }),
      onName: (name) =>
        writePresets(environmentId, (current) => [
          ...current,
          { id: uuidv4(), name, modelSelection: currentSelection },
        ]),
    });
  };

  const presetActions = (preset: ModelPreset, index: number): MenuAction[] => [
    { id: "rename", title: gt("Rename preset"), image: "square.and.pencil" },
    ...(currentSelection !== null && !sameSelection(preset.modelSelection, currentSelection)
      ? [{ id: "update", title: gt("Update to the current model"), image: "arrow.clockwise" }]
      : []),
    ...(index > 0 ? [{ id: "move-up", title: gt("Move left"), image: "arrow.left" }] : []),
    ...(index < presets.length - 1
      ? [{ id: "move-down", title: gt("Move right"), image: "arrow.right" }]
      : []),
    {
      id: "delete",
      title: gt("Delete preset"),
      image: "trash",
      attributes: { destructive: true },
    },
  ];

  const handlePresetAction = (preset: ModelPreset, event: string) => {
    if (event === "rename") {
      promptPresetName({
        title: gt("Rename preset"),
        initialValue: preset.name,
        confirmText: gt("Rename", { $context: "verb, rename a model preset" }),
        onName: (name) => void renameModelPreset(environmentId, preset.id, name),
      });
    }
    if (event === "update" && currentSelection !== null) {
      writePresets(environmentId, (current) =>
        current.map((candidate) =>
          candidate.id === preset.id
            ? { ...candidate, modelSelection: currentSelection }
            : candidate,
        ),
      );
    }
    if (event === "move-up" || event === "move-down") {
      writePresets(environmentId, (current) =>
        moveModelPreset(current, preset.id, event === "move-up" ? -1 : 1),
      );
    }
    if (event === "delete") {
      writePresets(environmentId, (current) =>
        current.filter((candidate) => candidate.id !== preset.id),
      );
    }
  };

  return (
    <>
      {config && recommendations && recommendations.length > 0 ? (
        <View>
          <AppText className="px-5 text-sm font-t3-semibold">{gt("Recommended")}</AppText>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={{
              paddingHorizontal: 16,
              paddingTop: 4,
              paddingBottom: 4,
              gap: 8,
            }}
          >
            {recommended.map(({ recommendation, modeName, selection }) => {
              const { mode, provider } = recommendation;
              const account = provider.displayName ?? provider.instanceId;
              const name = gt("{name} · {account}", { name: modeName, account });
              const selected = sameSelection(selection, currentSelection);
              return (
                <Pressable
                  key={mode}
                  accessibilityRole="button"
                  accessibilityLabel={name}
                  accessibilityState={{ selected }}
                  onPress={() => {
                    if (!selected) void Haptics.selectionAsync();
                    props.onApply(selection);
                  }}
                  className="min-h-11 justify-center"
                >
                  <Chip label={name} selected={selected} />
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ) : null}
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 16, paddingTop: 6, paddingBottom: 8, gap: 8 }}
      >
        {savedPresets.map(({ preset, index }) => {
          const readiness = modelPresetReadiness(config, preset, props.projectId);
          return (
            <Menu
              key={preset.id}
              actions={presetActions(preset, index)}
              shouldOpenOnLongPress
              onPressAction={({ nativeEvent }) => handlePresetAction(preset, nativeEvent.event)}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Use preset {name}: {summary}", {
                  name: preset.name,
                  summary: readiness.summary,
                })}
                accessibilityHint={readiness.reason ?? undefined}
                onPress={() => {
                  if (!readiness.ready) {
                    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
                    Dialog.alert(
                      gt("{name} unavailable", { name: preset.name }),
                      readiness.reason ?? gt("This preset is not available right now."),
                    );
                    return;
                  }
                  void Haptics.selectionAsync();
                  props.onApply(preset.modelSelection);
                }}
                className="min-h-11 justify-center"
                style={{ opacity: readiness.ready ? 1 : 0.45 }}
              >
                <Chip
                  label={savedPresetLabel(preset)}
                  icon="slider.horizontal.3"
                  selected={sameSelection(preset.modelSelection, currentSelection)}
                />
              </Pressable>
            </Menu>
          );
        })}
        {currentSelection !== null ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Save the current model as a preset")}
            onPress={saveCurrent}
            className="min-h-11 justify-center"
          >
            <Chip label={gt("Save current")} icon="plus" />
          </Pressable>
        ) : null}
      </ScrollView>
    </>
  );
}
