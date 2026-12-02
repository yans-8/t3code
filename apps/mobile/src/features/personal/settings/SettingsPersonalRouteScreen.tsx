import { useAtomValue } from "@effect/atom-react";
import { moveModelPreset } from "@t3tools/client-runtime/personal/model-presets";
import {
  isThreadMenuSlotHidden,
  resolveThreadMenuSlotOrder,
  THREAD_MENU_ESSENTIAL_SLOTS,
  touchThreadMenuLayout,
  type ThreadMenuSlot,
} from "@t3tools/client-runtime/personal/thread-menu-layout";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import {
  MODEL_PRESET_NAME_MAX_LENGTH,
  PLAYBOOK_NAME_MAX_LENGTH,
  PLAYBOOK_MESSAGE_MAX_LENGTH,
  type EnvironmentId,
  type ModelPreset,
  type Playbook,
  type PlaybookMutation,
  type ProjectId,
  type ServerSettingsPatch,
  type ThreadMenuLayout,
} from "@t3tools/contracts";
import type { MenuAction } from "@react-native-menu/menu";
import { AsyncResult } from "effect/reactivity";
import * as Haptics from "../../../lib/appHaptics";
import { msg, useGT, useMessages } from "gt-react-native";
import { useNavigation } from "@react-navigation/native";
import { useEffect, useRef, useState } from "react";
import { Pressable, ScrollView as RNScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { RelativeTime } from "../../../components/RelativeTime";
import { SymbolView, type AppSymbolName } from "../../../components/ui/AppSymbol";
import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { ListActionRow } from "../../../components/ui/ListActionRow";
import { ListRow } from "../../../components/ui/ListRow";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { ListSection } from "../../../components/ui/ListSection";
import { Menu } from "../../../components/ui/Menu";
import { ScreenScrollView as ScrollView } from "../../../components/ui/ScreenScrollView";
import { SegmentedControl } from "../../../components/ui/SegmentedControl";
import { SelectionRow } from "../../../components/ui/SelectionRow";
import { Sheet } from "../../../components/ui/Sheet";
import { Toast } from "../../../components/ui/Toast";
import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../../state/preferences";
import { environmentProjects } from "../../../state/projects";
import { environmentServerConfigsAtom, serverEnvironment } from "../../../state/server";
import { useWorkspaceEnvironments } from "../../../state/workspace";
import { SettingsSection } from "../../settings/components/SettingsSection";
import { SettingsScreen } from "../../settings/components/SettingsScreen";
import { SettingsSwitchRow } from "../../settings/components/SettingsSwitchRow";
import {
  createThreadFolder,
  deleteThreadFolder,
  renameThreadFolder,
  useThreadFolders,
} from "../folders/threadFolderActions";
import { mergePhoneThreadMenuOrder } from "../host-client-settings.logic";
import { modelPresetReadiness } from "../playbooks/playbookLaunch";
import { writePlaybookMutation, type PlaybookSaveTarget } from "../playbooks/savePlaybook";
import { renameModelPreset } from "../presets/renameModelPreset";
import {
  copyDesktopClientSettings,
  savePersonalClientSettings,
  usePersonalClientSettings,
  type PersonalClientSettings,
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

/** Slots the phone's menu has; desktop-only slots keep their positions when saving. */
const PHONE_SLOTS: ReadonlySet<string> = new Set<ThreadMenuSlot>([
  "find",
  "open-session-mode",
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

const MAIN_MENU_SLOT_COUNT = 6;
const VOICE_SPEED_OPTIONS = [1, 1.25, 1.5, 1.75, 2] as const;
const SYNC_TOAST_MS = 3_500;

function nearestVoiceSpeed(speed: number): (typeof VOICE_SPEED_OPTIONS)[number] {
  let best: (typeof VOICE_SPEED_OPTIONS)[number] = VOICE_SPEED_OPTIONS[0];
  let bestDiff = Math.abs(speed - best);
  for (const candidate of VOICE_SPEED_OPTIONS) {
    const diff = Math.abs(speed - candidate);
    if (diff < bestDiff) {
      best = candidate;
      bestDiff = diff;
    }
  }
  return best;
}

function hourLabel(hour: number): string {
  const date = new Date(2000, 0, 1, hour, 0, 0, 0);
  return date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
}

function RowDivider() {
  return <View className="border-t border-border-subtle" />;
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
              name={{ ios: "chevron.up.chevron.down", android: "keyboard_arrow_down" }}
              size={13}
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

function PhonePreferencesSection(props: { readonly settings: PersonalClientSettings }) {
  const gt = useGT();
  const { settings } = props;
  const preferences = useAtomValue(mobilePreferencesAtom);
  return (
    <SettingsSection
      title={gt("Phone preferences")}
      footer={gt(
        "Overrides on this phone. Toggling here stays local; untouched settings follow your Mac.",
      )}
    >
      <SettingsSwitchRow
        tapRow
        label={gt("Haptic feedback")}
        value={!AsyncResult.isSuccess(preferences) || preferences.value.hapticsEnabled !== false}
        onValueChange={(hapticsEnabled) => {
          void runAtomCommand(appAtomRegistry, saveMobilePreferences, { hapticsEnabled });
        }}
      />
      <RowDivider />
      <SettingsSwitchRow
        tapRow
        label={gt("Hide Ultracode")}
        value={!AsyncResult.isSuccess(preferences) || preferences.value.hideUltracode !== false}
        onValueChange={(hideUltracode) => {
          void runAtomCommand(appAtomRegistry, saveMobilePreferences, { hideUltracode });
        }}
      />
      <RowDivider />
      <SettingsSwitchRow
        tapRow
        label={gt("Hide Ultrafast")}
        value={!AsyncResult.isSuccess(preferences) || preferences.value.hideUltrafast !== false}
        onValueChange={(hideUltrafast) => {
          void runAtomCommand(appAtomRegistry, saveMobilePreferences, { hideUltrafast });
        }}
      />
      <RowDivider />
      <View className="gap-2 bg-grouped-card px-4 py-3">
        <Text textRole="body" className="font-t3-medium text-foreground">
          {gt("Read aloud speed")}
        </Text>
        <SegmentedControl
          options={VOICE_SPEED_OPTIONS.map((speed) => ({
            value: speed,
            label: `${speed.toFixed(speed % 1 === 0 ? 1 : (speed * 100) % 10 === 0 ? 1 : 2)}×`,
          }))}
          selected={nearestVoiceSpeed(settings.voiceReadingSpeed)}
          onSelect={(voiceReadingSpeed) => {
            void savePersonalClientSettings({ voiceReadingSpeed });
          }}
        />
      </View>
      <RowDivider />
      <SettingsSwitchRow
        label={gt("Quick replies")}
        subtitle={gt("Show suggested reply chips under assistant responses.")}
        value={settings.quickRepliesEnabled}
        onValueChange={(quickRepliesEnabled) => {
          void savePersonalClientSettings({ quickRepliesEnabled });
        }}
      />
      <RowDivider />
      <SettingsSwitchRow
        label={gt("Auto-continue")}
        subtitle={gt("Offer a countdown to continue when the agent stops mid-task.")}
        value={settings.autoContinueEnabled}
        onValueChange={(autoContinueEnabled) => {
          void savePersonalClientSettings({ autoContinueEnabled });
        }}
      />
      <RowDivider />
      <SettingsSwitchRow
        label={gt("Auto-advance Needs you")}
        subtitle={gt("Move to the next waiting thread after replying or approving.")}
        value={settings.nextNeedsYouAutoAdvance}
        onValueChange={(nextNeedsYouAutoAdvance) => {
          void savePersonalClientSettings({ nextNeedsYouAutoAdvance });
        }}
      />
      <RowDivider />
      <SettingsSwitchRow
        label={gt("Read aloud button")}
        subtitle={gt("Show a quick speaker button on assistant replies.")}
        value={settings.readAloudButton}
        onValueChange={(readAloudButton) => {
          void savePersonalClientSettings({ readAloudButton });
        }}
      />
    </SettingsSection>
  );
}

function ThreadMenuSection(props: { readonly layout: ThreadMenuLayout }) {
  const gt = useGT();
  const m = useMessages();
  const [expanded, setExpanded] = useState(false);
  const effective = touchThreadMenuLayout(props.layout);
  const fullOrder = resolveThreadMenuSlotOrder(effective);
  const slots = fullOrder.filter((slot) => PHONE_SLOTS.has(slot));
  const isDefault = props.layout.order.length === 0 && props.layout.hidden.length === 0;
  const visibleSummary = slots
    .filter((slot) => !isThreadMenuSlotHidden(effective, slot))
    .slice(0, 3)
    .map((slot) => m(SLOT_LABELS[slot]))
    .join(", ");
  const save = (layout: ThreadMenuLayout) =>
    void savePersonalClientSettings({ threadMenuLayout: layout });
  const move = (index: number, to: number) => {
    const nextPhone = [...slots];
    const [slot] = nextPhone.splice(index, 1);
    if (slot === undefined) return;
    nextPhone.splice(Math.max(0, Math.min(nextPhone.length, to)), 0, slot);
    const mergedOrder = mergePhoneThreadMenuOrder(fullOrder, nextPhone, PHONE_SLOTS);
    save({ order: mergedOrder, hidden: props.layout.hidden });
  };
  const setShown = (slot: ThreadMenuSlot, shown: boolean) => {
    const hidden = props.layout.hidden.filter((id) => id !== slot);
    const mergedOrder = mergePhoneThreadMenuOrder(fullOrder, slots, PHONE_SLOTS);
    save({ order: mergedOrder, hidden: shown ? hidden : [...hidden, slot] });
  };
  return (
    <SettingsSection
      title={gt("Thread menu")}
      footer={gt(
        "The thread actions menu, top first. Items that do not apply to a thread stay out of its menu. Rename, Archive and Delete can move but not hide.",
      )}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded((current) => !current)}
        className="bg-grouped-card active:bg-subtle"
      >
        <ListRowLayout
          icon="slider.horizontal.3"
          label={gt("Customize thread menu")}
          description={visibleSummary}
          detail={expanded ? gt("Hide") : gt("Edit")}
          accessory={
            <SymbolView
              name={expanded ? "chevron.up" : "chevron.down"}
              size={13}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          }
        />
      </Pressable>
      {expanded ? (
        <>
          {slots.map((slot, index) => {
            const hidden = isThreadMenuSlotHidden(effective, slot);
            return (
              <View key={slot}>
                {index === MAIN_MENU_SLOT_COUNT ? (
                  <View className="border-t border-border bg-secondary/50 px-4 py-1.5">
                    <Text textRole="caption" className="font-t3-medium text-foreground-muted">
                      {gt("Shown in main menu above · Overflow below")}
                    </Text>
                  </View>
                ) : (
                  <RowDivider />
                )}
                <MenuRow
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
              </View>
            );
          })}
          {isDefault ? null : (
            <>
              <RowDivider />
              <ListActionRow
                icon="arrow.clockwise"
                label={gt("Reset to Archive, Move to folder and Snooze first")}
                onPress={() => save({ order: [], hidden: [] })}
              />
            </>
          )}
        </>
      ) : null}
    </SettingsSection>
  );
}

function FoldersSection(props: { readonly connected: boolean }) {
  const gt = useGT();
  const folders = useThreadFolders();
  return (
    <SettingsSection
      title={gt("Folders")}
      footer={gt("Folders list above your threads. Move a thread from its actions menu or swipe.")}
    >
      {folders.map((folder, index) => (
        <View key={folder.id}>
          {index > 0 ? <RowDivider /> : null}
          <MenuRow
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
        </View>
      ))}
      {folders.length > 0 ? <RowDivider /> : null}
      <ListActionRow
        icon="folder.badge.plus"
        label={gt("New folder")}
        disabled={!props.connected}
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

function PlaybookEditorSheet(props: {
  readonly editing: Playbook | null;
  readonly defaultProject: {
    readonly environmentId: EnvironmentId;
    readonly projectId: ProjectId;
  } | null;
  readonly targets: ReadonlyArray<PlaybookSaveTarget>;
  readonly onClose: () => void;
}) {
  const gt = useGT();
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const [id] = useState(() => props.editing?.id ?? uuidv4());
  const [name, setName] = useState(props.editing?.name ?? "");
  const [message, setMessage] = useState(props.editing?.message ?? "");
  const [send, setSend] = useState(props.editing?.send ?? false);
  const [project, setProject] = useState(() =>
    props.editing ? (props.editing.project ?? null) : props.defaultProject,
  );
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const [lastFailure, setLastFailure] = useState<{
    readonly draft: string;
    readonly failures: Awaited<ReturnType<typeof writePlaybookMutation>>;
  } | null>(null);

  const cleanName = name.replace(/\s+/gu, " ").trim().slice(0, PLAYBOOK_NAME_MAX_LENGTH);
  const canSave = cleanName.length > 0 && !saving && props.targets.length > 0;

  const submit = async () => {
    if (!canSave || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    const mutation = {
      kind: "save",
      create: props.editing === null,
      id,
      name: cleanName,
      message,
      send,
      project,
    } satisfies PlaybookMutation;
    const draft = JSON.stringify(mutation);
    const targets =
      lastFailure?.draft === draft
        ? lastFailure.failures.map(({ target }) => target)
        : props.targets;
    const failures = await writePlaybookMutation(targets, mutation).catch(() =>
      targets.map((target) => ({ target, message: gt("An error occurred.") })),
    );
    savingRef.current = false;
    setSaving(false);
    if (failures.length === 0) props.onClose();
    else setLastFailure({ draft, failures });
  };

  return (
    <Sheet
      title={props.editing === null ? gt("New playbook") : gt("Edit playbook")}
      dismissDisabled={saving}
      onClose={props.onClose}
    >
      <RNScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-5 p-5"
      >
        <View className="gap-2">
          <Text textRole="footnote" className="px-1 font-t3-medium text-foreground-muted">
            {gt("Name")}
          </Text>
          <AppTextInput
            editable={!saving}
            value={name}
            onChangeText={setName}
            placeholder={gt("Playbook name")}
            accessibilityLabel={gt("Playbook name")}
            maxLength={PLAYBOOK_NAME_MAX_LENGTH}
          />
        </View>
        <View className="gap-2">
          <Text textRole="footnote" className="px-1 font-t3-medium text-foreground-muted">
            {gt("First message")}
          </Text>
          <AppTextInput
            editable={!saving}
            maxLength={PLAYBOOK_MESSAGE_MAX_LENGTH}
            value={message}
            onChangeText={setMessage}
            placeholder={gt("Message to fill or send when starting this playbook")}
            accessibilityLabel={gt("First message")}
            multiline
            className="min-h-28"
            textAlignVertical="top"
          />
        </View>
        <ListSection>
          <SettingsSwitchRow
            label={gt("Send right away")}
            subtitle={gt("Start the turn immediately instead of filling the composer.")}
            disabled={saving}
            value={send}
            onValueChange={setSend}
          />
        </ListSection>
        <ListSection title={gt("Project")}>
          <SelectionRow
            title={gt("Current project")}
            disabled={saving}
            selected={project === null}
            isFirst
            isLast={projects.length === 0}
            onPress={() => setProject(null)}
          />
          {projects.map((candidate, index) => {
            const key = `${candidate.environmentId}:${candidate.id}`;
            return (
              <SelectionRow
                key={key}
                title={candidate.title}
                disabled={saving}
                selected={
                  project?.environmentId === candidate.environmentId &&
                  project.projectId === candidate.id
                }
                isLast={index === projects.length - 1}
                onPress={() =>
                  setProject({ environmentId: candidate.environmentId, projectId: candidate.id })
                }
              />
            );
          })}
        </ListSection>
        {lastFailure ? (
          <View accessibilityLiveRegion="polite" className="gap-1">
            <Text className="font-t3-medium text-danger-foreground">
              {gt("Could not save playbook")}
            </Text>
            {lastFailure.failures.map(({ target, message: detail }) => (
              <Text key={target.environmentId} className="text-foreground">
                {gt("{host} couldn’t save the change. {detail}", { host: target.label, detail })}
              </Text>
            ))}
          </View>
        ) : null}
        <Button
          tone="primary"
          fullWidth
          label={
            saving
              ? gt("Saving…")
              : lastFailure
                ? gt("Retry")
                : gt("Save", { $context: "verb, save a playbook" })
          }
          disabled={!canSave}
          onPress={() => void submit()}
        />
      </RNScrollView>
    </Sheet>
  );
}

function PlaybooksSection(props: { readonly targets: ReturnType<typeof useConnectedSettings> }) {
  const gt = useGT();
  const projects = useAtomValue(environmentProjects.projectsAtom);
  const preferences = useAtomValue(mobilePreferencesAtom);
  const [editorState, setEditorState] = useState<
    | { readonly open: false }
    | {
        readonly open: true;
        readonly editing: Playbook | null;
        readonly targets: ReadonlyArray<PlaybookSaveTarget>;
      }
  >({ open: false });
  const seen = new Set<string>();
  const playbooks: Playbook[] = [];
  for (const target of props.targets) {
    for (const playbook of target.config.settings.playbooks) {
      if (seen.has(playbook.id)) continue;
      seen.add(playbook.id);
      playbooks.push(playbook);
    }
  }
  const targetsFor = (id: string | null) =>
    props.targets.filter(
      (host) =>
        id === null || host.config.settings.playbooks.some((playbook) => playbook.id === id),
    );
  const write = async (mutation: PlaybookMutation) => {
    const failures = await writePlaybookMutation(targetsFor(mutation.id), mutation);
    if (failures.length > 0) {
      Dialog.alert(
        gt("Could not save playbook"),
        failures
          .map(({ target, message: detail }) =>
            gt("{host} couldn’t save the change. {detail}", { host: target.label, detail }),
          )
          .join("\n"),
      );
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
  const lastProject = AsyncResult.isSuccess(preferences)
    ? preferences.value.lastThreadProject
    : undefined;
  const defaultProject =
    lastProject === undefined
      ? null
      : {
          environmentId: lastProject.environmentId as EnvironmentId,
          projectId: lastProject.projectId as ProjectId,
        };

  return (
    <>
      <SettingsSection
        title={gt("Playbooks")}
        footer={gt(
          "One-tap starts from the Start menu above your threads: a new thread in a project, with a preset and a first message.",
        )}
      >
        {playbooks.map((playbook, index) => (
          <View key={playbook.id}>
            {index > 0 ? <RowDivider /> : null}
            <MenuRow
              icon="bolt.circle"
              label={playbook.name}
              description={[
                projectTitle(playbook),
                playbook.send ? gt("Sends right away") : gt("Fills the message"),
              ].join(" · ")}
              actions={[
                { id: "edit", title: gt("Edit playbook"), image: "square.and.pencil" },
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
                if (id === "edit") {
                  setEditorState({
                    open: true,
                    editing: playbook,
                    targets: targetsFor(playbook.id),
                  });
                }
                if (id === "send") {
                  void write({ kind: "set-send", id: playbook.id, send: !playbook.send });
                }
                if (id === "up" || id === "down") {
                  void write({ kind: "move", id: playbook.id, direction: id === "up" ? -1 : 1 });
                }
                if (id === "delete") {
                  Dialog.confirm({
                    title: gt("Delete playbook?"),
                    message: gt('"{name}" will be removed from your connected computers.', {
                      name: playbook.name,
                    }),
                    confirmText: gt("Delete", { $context: "verb, delete the playbook" }),
                    destructive: true,
                    onConfirm: () => {
                      void write({ kind: "remove", id: playbook.id });
                    },
                  });
                }
              }}
            />
          </View>
        ))}
        {playbooks.length > 0 ? <RowDivider /> : null}
        <ListActionRow
          icon="plus"
          label={gt("New playbook")}
          disabled={props.targets.length === 0}
          onPress={() => setEditorState({ open: true, editing: null, targets: targetsFor(null) })}
        />
      </SettingsSection>
      {editorState.open ? (
        <PlaybookEditorSheet
          editing={editorState.editing}
          defaultProject={defaultProject}
          targets={editorState.targets}
          onClose={() => setEditorState({ open: false })}
        />
      ) : null}
    </>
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
      {entries.map(({ target, preset, index }, flatIndex) => {
        const presets = target.config.settings.modelPresets;
        return (
          <View key={`${target.environmentId}:${preset.id}`}>
            {flatIndex > 0 ? <RowDivider /> : null}
            <MenuRow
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
                      const name = raw
                        .replace(/\s+/gu, " ")
                        .trim()
                        .slice(0, MODEL_PRESET_NAME_MAX_LENGTH);
                      if (name.length === 0) return;
                      void renameModelPreset(target.environmentId, preset.id, name);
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
                  Dialog.confirm({
                    title: gt("Delete model preset?"),
                    message: gt('"{name}" will be removed from {host}.', {
                      name: preset.name,
                      host: target.label,
                    }),
                    confirmText: gt("Delete", { $context: "verb, delete the preset" }),
                    destructive: true,
                    onConfirm: () => {
                      write(
                        target.environmentId,
                        presets,
                        presets.filter((candidate) => candidate.id !== preset.id),
                      );
                    },
                  });
                }
              }}
            />
          </View>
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
      {props.targets.map((target, index) => {
        const settings = target.config.settings;
        const recordingsProject = projects.find(
          (project) =>
            project.environmentId === target.environmentId &&
            project.id === settings.recordingsProject,
        );
        return (
          <View key={target.environmentId} className="bg-grouped-card">
            {index > 0 ? <RowDivider /> : null}
            <ListRowLayout
              icon="magnifyingglass"
              label={gt("Conversation search")}
              description={target.label}
              detail={settings.conversationSearchCommand === "" ? gt("Off") : gt("On")}
            />
            <RowDivider />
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

/** Settings for Yan's own additions: Today, desktop sync, phone overrides, menu, folders, playbooks, presets. */
export function SettingsPersonalRouteScreen() {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const settings = usePersonalClientSettings();
  const targets = useConnectedSettings();
  const navigation = useNavigation();
  const [copying, setCopying] = useState(false);
  const [toast, setToast] = useState<{ readonly id: number; readonly message: string } | null>(
    null,
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- auto-dismisses the sync confirmation toast after 3.5 seconds
  useEffect(() => {
    if (toast === null) return;
    const timer = setTimeout(
      () => setToast((current) => (current?.id === toast.id ? null : current)),
      SYNC_TOAST_MS,
    );
    return () => clearTimeout(timer);
  }, [toast]);

  const copy = async () => {
    setCopying(true);
    const outcome = await copyDesktopClientSettings().catch((error: unknown) => {
      Dialog.alert(
        gt("Could not sync desktop settings"),
        error instanceof Error ? error.message : undefined,
      );
      return null;
    });
    setCopying(false);
    if (outcome === "copied") {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      const preferences = appAtomRegistry.get(mobilePreferencesAtom);
      const fromLabel = AsyncResult.isSuccess(preferences)
        ? preferences.value.hostClientSettingsCopiedFrom
        : undefined;
      setToast({
        id: Date.now(),
        message: fromLabel
          ? gt("Synced settings from {host}", { host: fromLabel })
          : gt("Synced desktop settings"),
      });
    } else if (outcome === "unavailable") {
      Dialog.alert(
        gt("No desktop app connected"),
        gt("Connect to a computer running T3 Code to sync its settings."),
      );
    } else if (outcome === "none") {
      Dialog.alert(gt("Nothing to sync"), gt("None of your connected Macs have saved settings."));
    } else if (outcome === "write-failed") {
      Dialog.alert(
        gt("Could not sync desktop settings"),
        gt("Settings could not be saved on this phone. Try again."),
      );
    }
  };

  return (
    <SettingsScreen title={gt("Personal")}>
      <View className="flex-1">
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          showsVerticalScrollIndicator={false}
          className="flex-1"
          contentContainerClassName="gap-6 px-5 pt-4"
          contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 18) + 18 }}
        >
          <SettingsSection title={gt("Today & Mac sync")}>
            <ListRow
              icon="sun.max"
              label={gt("Open Today")}
              description={gt("End of day, recordings waiting for a follow-up, and Tidy threads.")}
              onPress={() => navigation.navigate("SettingsToday")}
            />
            <RowDivider />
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
            <RowDivider />
            <View className="flex-row items-center justify-between gap-3 bg-grouped-card px-4 py-3">
              <View className="min-w-0 flex-1 gap-0.5">
                <Text textRole="body" className="font-t3-medium text-foreground">
                  {gt("Desktop settings")}
                </Text>
                {settings.copiedFromDesktopAt === null ? (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {gt("Not synced yet. Connect to a Mac to pull its settings.")}
                  </Text>
                ) : (
                  <Text textRole="footnote" className="text-foreground-muted">
                    {settings.copiedFromDesktopLabel
                      ? gt("Synced from {host}", { host: settings.copiedFromDesktopLabel })
                      : gt("Synced")}
                    {" · "}
                    <RelativeTime timestamp={settings.copiedFromDesktopAt} />
                  </Text>
                )}
              </View>
              <Button
                tone="secondary"
                size="compact"
                label={gt("Sync now")}
                loading={copying}
                disabled={targets.length === 0}
                onPress={() => void copy()}
              />
            </View>
          </SettingsSection>
          <PhonePreferencesSection settings={settings} />
          <ThreadMenuSection layout={settings.threadMenuLayout} />
          <FoldersSection connected={targets.length > 0} />
          <PlaybooksSection targets={targets} />
          <PresetsSection targets={targets} />
          <HostCommandsSection targets={targets} />
        </ScrollView>
        {toast === null ? null : (
          <View
            className="absolute left-4 right-4 z-[100]"
            style={{ bottom: Math.max(insets.bottom, 16) + 12 }}
            pointerEvents="box-none"
          >
            <Toast
              key={toast.id}
              message={toast.message}
              tone="success"
              dismissMode="swipe"
              onDismiss={() => setToast(null)}
            />
          </View>
        )}
      </View>
    </SettingsScreen>
  );
}
