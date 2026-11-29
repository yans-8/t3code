import { useAtomValue } from "@effect/atom-react";
import { moveModelPreset } from "@t3tools/client-runtime/personal/model-presets";
import { movePlaybook, replacePlaybook } from "@t3tools/client-runtime/personal/playbooks";
import {
  isThreadMenuSlotHidden,
  resolveThreadMenuSlotOrder,
  THREAD_MENU_ESSENTIAL_SLOTS,
  touchThreadMenuLayout,
  type ThreadMenuSlot,
} from "@t3tools/client-runtime/personal/thread-menu-layout";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  PLAYBOOK_NAME_MAX_LENGTH,
  type EnvironmentId,
  type ModelPreset,
  type Playbook,
  type ProjectId,
  type ServerSettingsPatch,
  type ThreadMenuLayout,
} from "@t3tools/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { AsyncResult } from "effect/reactivity";
import { msg, useGT, useMessages } from "gt-react-native";
import { useNavigation } from "@react-navigation/native";
import { useState } from "react";
import { Pressable, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { Menu } from "../../../components/ui/Menu";
import { ScreenScrollView as ScrollView } from "../../../components/ui/ScreenScrollView";
import { appAtomRegistry } from "../../../state/atom-registry";
import { mobilePreferencesAtom } from "../../../state/preferences";
import { environmentProjects } from "../../../state/projects";
import { environmentServerConfigsAtom, serverEnvironment } from "../../../state/server";
import { useWorkspaceEnvironments } from "../../../state/workspace";
import { SettingsSection } from "../../settings/components/SettingsSection";
import { SettingsScreen } from "../../settings/components/SettingsScreen";
import {
  createThreadFolder,
  deleteThreadFolder,
  renameThreadFolder,
  useThreadFolders,
} from "../folders/threadFolderActions";
import { uuidv4 } from "../../../lib/uuid";
import { modelPresetReadiness } from "../playbooks/playbookLaunch";
import {
  copyDesktopClientSettings,
  savePersonalClientSettings,
  usePersonalClientSettings,
} from "../personalSettings";

const SLOT_LABELS = {
  find: msg("Find in thread"),
  "open-session-mode": msg("Open in session mode"),
  "new-thread-on-branch": msg("New thread on branch"),
  "continue-in-new-thread": msg("Continue in new thread"),
  pin: msg("Pin thread"),
  settle: msg("Settle thread"),
  snooze: msg("Snooze", { $context: "verb, snooze the thread" }),
  "move-to-folder": msg("Move to folder"),
  rename: msg("Rename thread"),
  "regenerate-title": msg("Regenerate title"),
  "mark-unread": msg("Mark unread"),
  "share-guest": msg("Share with guest"),
  "filter-by-project": msg("Filter by project"),
  "turn-into-project": msg("Turn into project"),
  "auto-settle": msg("Auto-settle behavior"),
  copy: msg("Copy", { $context: "submenu of things to copy" }),
  "project-settings": msg("Project settings"),
  archive: msg("Archive thread"),
  delete: msg("Delete", { $context: "verb, delete the thread" }),
} satisfies Record<ThreadMenuSlot, string>;

/** Slots the phone's menu has; the others are desktop-only and stay out of this list. */
const PHONE_SLOTS: ReadonlySet<string> = new Set<ThreadMenuSlot>([
  "new-thread-on-branch",
  "pin",
  "settle",
  "snooze",
  "move-to-folder",
  "rename",
  "regenerate-title",
  "mark-unread",
  "share-guest",
  "turn-into-project",
  "auto-settle",
  "copy",
  "archive",
  "delete",
]);

function hourLabel(hour: number): string {
  const date = new Date(2000, 0, 1, hour, 0, 0, 0);
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

/** A settings row that opens a native menu when tapped. */
function MenuRow(props: {
  readonly icon?: AppSymbolName;
  readonly label: string;
  readonly description?: string;
  readonly detail?: string;
  readonly title?: string;
  readonly disabled?: boolean;
  readonly actions: MenuAction[];
  readonly onAction: (id: string) => void;
}) {
  return (
    <Menu
      title={props.title ?? props.label}
      actions={props.actions}
      onPressAction={({ nativeEvent }) => props.onAction(nativeEvent.event)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[props.label, props.detail].filter(Boolean).join(", ")}
        accessibilityHint={props.description}
        disabled={props.disabled}
        className="bg-grouped-card"
      >
        <ListRowLayout
          {...(props.icon ? { icon: props.icon } : {})}
          label={props.label}
          {...(props.description ? { description: props.description } : {})}
          {...(props.detail ? { detail: props.detail } : {})}
          {...(props.disabled ? { disabled: true } : {})}
          accessory={
            <SymbolView
              name="chevron.right"
              size={12}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          }
        />
      </Pressable>
    </Menu>
  );
}

/** Connected environments with their settings, first one first. */
function useConnectedSettings() {
  const environments = useWorkspaceEnvironments();
  const configs = useAtomValue(environmentServerConfigsAtom);
  return environments.flatMap((environment) => {
    const config = configs.get(environment.environmentId);
    return environment.connectionState === "connected" && config !== undefined
      ? [{ environmentId: environment.environmentId, label: environment.environmentLabel, config }]
      : [];
  });
}

function writeServerSettings(environmentId: EnvironmentId, patch: ServerSettingsPatch) {
  void runAtomCommand(
    appAtomRegistry,
    serverEnvironment.updateSettings,
    { environmentId, input: { patch } },
    { reportFailure: true },
  );
}

function ThreadMenuSection(props: { readonly layout: ThreadMenuLayout }) {
  const gt = useGT();
  const m = useMessages();
  const effective = touchThreadMenuLayout(props.layout);
  const slots = resolveThreadMenuSlotOrder(effective).filter((slot) => PHONE_SLOTS.has(slot));
  const isDefault = props.layout.order.length === 0 && props.layout.hidden.length === 0;
  const save = (layout: ThreadMenuLayout) =>
    void savePersonalClientSettings({ threadMenuLayout: layout });
  const move = (index: number, to: number) => {
    const next = [...slots];
    const [slot] = next.splice(index, 1);
    if (slot === undefined) return;
    next.splice(Math.max(0, Math.min(next.length, to)), 0, slot);
    save({ order: next, hidden: props.layout.hidden });
  };
  const setShown = (slot: ThreadMenuSlot, shown: boolean) => {
    const hidden = props.layout.hidden.filter((id) => id !== slot);
    save({ order: [...slots], hidden: shown ? hidden : [...hidden, slot] });
  };
  return (
    <SettingsSection
      title={gt("Thread menu")}
      footer={gt(
        "The long-press menu on a thread, top first. Items that do not apply to a thread stay out of its menu. Rename, Archive and Delete can move but not hide.",
      )}
    >
      {slots.map((slot, index) => {
        const hidden = isThreadMenuSlotHidden(effective, slot);
        return (
          <MenuRow
            key={slot}
            label={m(SLOT_LABELS[slot])}
            detail={hidden ? gt("Hidden") : undefined}
            actions={[
              ...(index > 0
                ? [
                    { id: "top", title: gt("Move to top"), image: "arrow.up.to.line" },
                    { id: "up", title: gt("Move up"), image: "arrow.up" },
                  ]
                : []),
              ...(index < slots.length - 1
                ? [{ id: "down", title: gt("Move down"), image: "arrow.down" }]
                : []),
              ...(THREAD_MENU_ESSENTIAL_SLOTS.has(slot)
                ? []
                : [
                    hidden
                      ? { id: "show", title: gt("Show"), image: "eye" }
                      : { id: "hide", title: gt("Hide"), image: "eye.slash" },
                  ]),
            ]}
            onAction={(id) => {
              if (id === "top") move(index, 0);
              if (id === "up") move(index, index - 1);
              if (id === "down") move(index, index + 1);
              if (id === "show" || id === "hide") setShown(slot, id === "show");
            }}
          />
        );
      })}
      {isDefault ? null : (
        <ListActionRow
          icon="arrow.clockwise"
          label={gt("Reset to Archive, Move to folder and Snooze first")}
          onPress={() => save({ order: [], hidden: [] })}
        />
      )}
    </SettingsSection>
  );
}

function FoldersSection() {
  const gt = useGT();
  const folders = useThreadFolders();
  return (
    <SettingsSection
      title={gt("Folders")}
      footer={gt(
        "Folders list above your threads. Move a thread with a left swipe or a long press.",
      )}
    >
      {folders.map((folder) => (
        <MenuRow
          key={folder.id}
          icon="folder.fill"
          label={folder.name}
          actions={[
            { id: "rename", title: gt("Rename folder"), image: "square.and.pencil" },
            {
              id: "delete",
              title: gt("Delete folder"),
              image: "trash",
              attributes: { destructive: true },
            },
          ]}
          onAction={(id) => {
            if (id === "rename") void renameThreadFolder(folder);
            if (id === "delete") deleteThreadFolder(folder);
          }}
        />
      ))}
      <ListActionRow
        icon="folder.badge.plus"
        label={gt("New folder")}
        onPress={() => void createThreadFolder()}
      />
    </SettingsSection>
  );
}

function promptText(input: {
  readonly title: string;
  readonly initialValue: string;
  readonly confirmText: string;
  readonly onText: (text: string) => void;
}) {
  Dialog.prompt({
    title: input.title,
    initialValue: input.initialValue,
    confirmText: input.confirmText,
    onConfirm: input.onText,
  });
}

function PlaybooksSection(props: { readonly targets: ReturnType<typeof useConnectedSettings> }) {
  const gt = useGT();
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const seen = new Set<string>();
  const playbooks: Playbook[] = [];
  for (const target of props.targets) {
    for (const playbook of target.config.settings.playbooks) {
      if (seen.has(playbook.id)) continue;
      seen.add(playbook.id);
      playbooks.push(playbook);
    }
  }
  // Playbooks are a server setting each environment keeps; an edit goes to every copy.
  const write = (next: (current: ReadonlyArray<Playbook>) => ReadonlyArray<Playbook>) => {
    for (const target of props.targets) {
      writeServerSettings(target.environmentId, {
        playbooks: [...next(target.config.settings.playbooks)],
      });
    }
  };
  const projectTitle = (playbook: Playbook) =>
    playbook.project === undefined
      ? gt("Current project")
      : (projects.find(
          (project) =>
            project.environmentId === playbook.project?.environmentId &&
            project.id === playbook.project.projectId,
        )?.title ?? gt("Missing project"));
  const addPlaybook = () =>
    promptText({
      title: gt("New playbook"),
      initialValue: "",
      confirmText: gt("Next", { $context: "go on to the next step" }),
      onText: (rawName) => {
        const name = rawName.replace(/\s+/gu, " ").trim().slice(0, PLAYBOOK_NAME_MAX_LENGTH);
        if (name.length === 0) return;
        promptText({
          title: gt("First message"),
          initialValue: "",
          confirmText: gt("Save", { $context: "verb, save a playbook" }),
          onText: (message) => {
            const last = AsyncResult.isSuccess(preferences)
              ? preferences.value.lastThreadProject
              : undefined;
            const playbook: Playbook = {
              id: uuidv4(),
              name,
              message,
              send: false,
              ...(last === undefined
                ? {}
                : {
                    project: {
                      environmentId: last.environmentId as EnvironmentId,
                      projectId: last.projectId as ProjectId,
                    },
                  }),
            };
            write((current) => [...current, playbook]);
          },
        });
      },
    });
  return (
    <SettingsSection
      title={gt("Playbooks")}
      footer={gt(
        "One-tap starts from the Start menu above your threads: a new thread in a project, with a preset and a first message.",
      )}
    >
      {playbooks.map((playbook, index) => (
        <MenuRow
          key={playbook.id}
          icon="bolt.circle"
          label={playbook.name}
          description={[
            projectTitle(playbook),
            playbook.send ? gt("Sends right away") : gt("Fills the message"),
          ].join(" · ")}
          actions={[
            { id: "rename", title: gt("Rename"), image: "square.and.pencil" },
            { id: "message", title: gt("Edit first message"), image: "text.bubble" },
            {
              id: "send",
              title: gt("Send right away"),
              state: playbook.send ? "on" : "off",
            },
            ...(index > 0 ? [{ id: "up", title: gt("Move up"), image: "arrow.up" }] : []),
            ...(index < playbooks.length - 1
              ? [{ id: "down", title: gt("Move down"), image: "arrow.down" }]
              : []),
            {
              id: "delete",
              title: gt("Delete playbook"),
              image: "trash",
              attributes: { destructive: true },
            },
          ]}
          onAction={(id) => {
            if (id === "rename") {
              promptText({
                title: gt("Rename playbook"),
                initialValue: playbook.name,
                confirmText: gt("Rename", { $context: "verb, rename a playbook" }),
                onText: (raw) => {
                  const name = raw.replace(/\s+/gu, " ").trim().slice(0, PLAYBOOK_NAME_MAX_LENGTH);
                  if (name.length > 0)
                    write((current) => replacePlaybook(current, { ...playbook, name }));
                },
              });
            }
            if (id === "message") {
              promptText({
                title: gt("First message"),
                initialValue: playbook.message,
                confirmText: gt("Save", { $context: "verb, save a playbook" }),
                onText: (message) =>
                  write((current) => replacePlaybook(current, { ...playbook, message })),
              });
            }
            if (id === "send") {
              write((current) => replacePlaybook(current, { ...playbook, send: !playbook.send }));
            }
            if (id === "up" || id === "down") {
              write((current) => movePlaybook(current, playbook.id, id === "up" ? -1 : 1));
            }
            if (id === "delete") {
              write((current) => current.filter((candidate) => candidate.id !== playbook.id));
            }
          }}
        />
      ))}
      <ListActionRow icon="plus" label={gt("New playbook")} onPress={addPlaybook} />
    </SettingsSection>
  );
}

function PresetsSection(props: { readonly targets: ReturnType<typeof useConnectedSettings> }) {
  const gt = useGT();
  const entries = props.targets.flatMap((target) =>
    target.config.settings.modelPresets.map((preset, index) => ({ target, preset, index })),
  );
  const showEnvironment = props.targets.length > 1;
  const write = (
    environmentId: EnvironmentId,
    current: ReadonlyArray<ModelPreset>,
    next: ReadonlyArray<ModelPreset>,
  ) => {
    if (next !== current) writeServerSettings(environmentId, { modelPresets: [...next] });
  };
  return (
    <SettingsSection
      title={gt("Model presets")}
      footer={gt(
        "Save a preset from the model sheet with Save current; use one there or from the Start menu.",
      )}
    >
      {entries.length === 0 ? (
        <View className="bg-grouped-card px-4 py-3">
          <Text className="text-sm text-foreground-muted">{gt("No presets yet")}</Text>
        </View>
      ) : null}
      {entries.map(({ target, preset, index }) => {
        const presets = target.config.settings.modelPresets;
        return (
          <MenuRow
            key={`${target.environmentId}:${preset.id}`}
            icon="slider.horizontal.3"
            label={preset.name}
            description={[
              modelPresetReadiness(target.config, preset, null).summary,
              showEnvironment ? target.label : null,
            ]
              .filter((part) => part !== null)
              .join(" · ")}
            actions={[
              { id: "rename", title: gt("Rename preset"), image: "square.and.pencil" },
              ...(index > 0 ? [{ id: "up", title: gt("Move up"), image: "arrow.up" }] : []),
              ...(index < presets.length - 1
                ? [{ id: "down", title: gt("Move down"), image: "arrow.down" }]
                : []),
              {
                id: "delete",
                title: gt("Delete preset"),
                image: "trash",
                attributes: { destructive: true },
              },
            ]}
            onAction={(id) => {
              if (id === "rename") {
                promptText({
                  title: gt("Rename preset"),
                  initialValue: preset.name,
                  confirmText: gt("Rename", { $context: "verb, rename a model preset" }),
                  onText: (raw) => {
                    const name = raw.replace(/\s+/gu, " ").trim().slice(0, 80);
                    if (name.length === 0) return;
                    write(
                      target.environmentId,
                      presets,
                      presets.map((candidate) =>
                        candidate.id === preset.id ? { ...candidate, name } : candidate,
                      ),
                    );
                  },
                });
              }
              if (id === "up" || id === "down") {
                write(
                  target.environmentId,
                  presets,
                  moveModelPreset(presets, preset.id, id === "up" ? -1 : 1),
                );
              }
              if (id === "delete") {
                write(
                  target.environmentId,
                  presets,
                  presets.filter((candidate) => candidate.id !== preset.id),
                );
              }
            }}
          />
        );
      })}
    </SettingsSection>
  );
}

function HostCommandsSection(props: { readonly targets: ReturnType<typeof useConnectedSettings> }) {
  const gt = useGT();
  const projects = useAtomValue(environmentProjects.projectsAtom);
  if (props.targets.length === 0) return null;
  return (
    <SettingsSection
      title={gt("On your computers")}
      footer={gt(
        "These run programs on the host, so they are set on the computer itself, in Settings → Threads.",
      )}
    >
      {props.targets.map((target) => {
        const settings = target.config.settings;
        const recordingsProject = projects.find(
          (project) =>
            project.environmentId === target.environmentId &&
            project.id === settings.recordingsProject,
        );
        return (
          <View key={target.environmentId} className="bg-grouped-card">
            <ListRowLayout
              icon="magnifyingglass"
              label={gt("Conversation search")}
              description={target.label}
              detail={settings.conversationSearchCommand === "" ? gt("Off") : gt("On")}
            />
            <ListRowLayout
              icon="mic"
              label={gt("Recordings")}
              description={target.label}
              detail={
                settings.recordingsCommand === "" || settings.recordingsProject === ""
                  ? gt("Off")
                  : (recordingsProject?.title ?? gt("On"))
              }
            />
          </View>
        );
      })}
    </SettingsSection>
  );
}

/** Settings for Yan's own additions: Today, the thread menu, folders, playbooks and presets. */
export function SettingsPersonalRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const settings = usePersonalClientSettings();
  const targets = useConnectedSettings();
  const navigation = useNavigation();
  const [copying, setCopying] = useState(false);
  const copy = async () => {
    setCopying(true);
    const outcome = await copyDesktopClientSettings().catch((error: unknown) => {
      Dialog.alert(
        gt("Could not copy the desktop app's settings"),
        error instanceof Error ? error.message : undefined,
      );
      return null;
    });
    setCopying(false);
    if (outcome === "unavailable") {
      Dialog.alert(
        gt("No desktop app connected"),
        gt("Connect to a computer running T3 Code to copy its settings."),
      );
    }
    if (outcome === "none") {
      Dialog.alert(gt("Nothing to copy"), gt("The desktop app there has no saved settings."));
    }
  };
  return (
    <SettingsScreen title={gt("Personal")}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        showsVerticalScrollIndicator={false}
        className="flex-1"
        contentContainerClassName="gap-6 px-5 pt-4"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
      >
        <SettingsSection title={gt("Today")}>
          <ListRow
            icon="sun.max"
            label={gt("Open Today")}
            description={gt("End of day, recordings waiting for a follow-up, and Tidy threads.")}
            onPress={() => navigation.navigate("SettingsToday")}
          />
          <MenuRow
            icon="sun.max"
            label={gt("Day starts at")}
            detail={hourLabel(settings.dayStartHour)}
            actions={Array.from({ length: 24 }, (_, hour) => ({
              id: String(hour),
              title: hourLabel(hour),
              state: hour === settings.dayStartHour ? ("on" as const) : ("off" as const),
            }))}
            onAction={(id) => {
              const hour = Number(id);
              if (Number.isInteger(hour) && hour >= 0 && hour <= 23) {
                void savePersonalClientSettings({ dayStartHour: hour });
              }
            }}
          />
          <ListActionRow
            icon="arrow.down.circle"
            label={gt("Copy from the desktop app")}
            description={
              settings.copiedFromDesktopAt === null
                ? gt("The thread menu and day start, from the computer you connect to.")
                : gt("Last copied {when}", {
                    when: new Date(settings.copiedFromDesktopAt).toLocaleString(),
                  })
            }
            loading={copying}
            onPress={() => void copy()}
          />
        </SettingsSection>
        <ThreadMenuSection layout={settings.threadMenuLayout} />
        <FoldersSection />
        <PlaybooksSection targets={targets} />
        <PresetsSection targets={targets} />
        <HostCommandsSection targets={targets} />
      </ScrollView>
    </SettingsScreen>
  );
}
