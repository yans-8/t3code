import { useNowMinuteMs } from "../../lib/clock";
import {
  getPromptControlledTraits,
  getTraitSelectChange,
} from "@t3tools/client-runtime/model-traits";
import { useGT, useLocale, useMessages } from "gt-react-native";
import type { MenuAction } from "@react-native-menu/menu";
import * as Dialog from "../../components/ui/Dialog";
import type {
  EnvironmentId,
  ModelSelection,
  ProjectId,
  ProviderInstanceId,
  ProviderOptionDescriptor,
  ProviderOptionSelection,
  RuntimeMode,
  ThreadId,
} from "@t3tools/contracts";
import { useAtomMount, useAtomValue } from "@effect/atom-react";
import {
  getProviderOptionCurrentLabel,
  getProviderOptionCurrentValue,
} from "@t3tools/shared/model";
import { useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { type NativeStackNavigationProp } from "@react-navigation/native-stack";
import * as Haptics from "../../lib/appHaptics";
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { Pressable, ScrollView, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Menu } from "../../components/ui/Menu";
import { READABLE_WIDTH_STYLE } from "../../components/ui/listMetrics";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { cn } from "../../lib/cn";
import {
  buildModelOptions,
  groupByProvider,
  serverConfigForCwd,
  type ModelOption,
  type ProviderGroup,
  withStoredThreadModelOptions,
} from "../../lib/modelOptions";
import {
  applyProviderOptionSelection,
  resolveProviderOptionDescriptors,
} from "../../lib/providerOptions";
import { composerSpeed } from "../../lib/composerSpeed";
import {
  rememberModelOptions,
  withRememberedModelOptions,
} from "../../state/use-model-option-memory";
import { ChatGptSharingStatus } from "./ChatGptSharingStatus";
import { environmentCatalog } from "../../connection/catalog";
import { useEnvironmentQuery } from "../../state/query";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useThreadReportedModelSelection } from "../../state/entities";
import {
  setComposerDraftText,
  updateComposerDraftSettings,
  useComposerDraft,
  useComposerDraftSettings,
} from "../../state/use-composer-drafts";
import { useQuietThreadStructure } from "../../state/use-thread-detail";
import { activeComposerDraftKey, useQueuedRunEdit } from "../../state/queued-run-edit";
import { selectThreadModel, threadModelChangeAtom } from "../../state/thread-model-selection";
import { useThreadSelection } from "../../state/use-thread-selection";
import { useSelectedThreadWorktree } from "../../state/use-selected-thread-worktree";
import { providerWorkspaceSnapshotRefresh } from "../../state/provider-workspace-snapshot-refresh";
import { threadAllowsProviderSwitch } from "../../state/thread-provider-switching";
import { environmentServerConfigsAtom, serverEnvironment } from "../../state/server";
import { useAtomCommand } from "../../state/use-atom-command";
import { useNewTaskFlow } from "./new-task-flow-provider";
import {
  createProviderCatalogRefreshRunner,
  providerCatalogRefreshError,
} from "./provider-catalog-refresh";
import { ChoiceRow } from "./ThreadSettingsRows";
import {
  compatibleRuntimeModeForChoices,
  runtimeModeChoicesForSupportedModes,
  withManagedRuntimeModeLimits,
  withProviderRuntimeModeLimits,
  selectableChoices,
} from "./thread-settings-options";
import {
  canCommitModel,
  LOW_QUOTA_PERCENT_LEFT,
  tightestProviderQuota,
  type ProviderQuota,
} from "./thread-settings-sheet-state";
import { ProviderIcon } from "../../components/ProviderIcon";
import {
  modelSheetAccountName,
  modelSheetAccounts,
  modelSheetLabel,
  modelSheetRows,
} from "./model-sheet-models";
import { useHiddenModelOptions } from "../personal/hidden-model-options";
import { PERSONAL_SHELL } from "../personal/personal-shell";
import { formatProviderUpdateRequiredNotice } from "@t3tools/client-runtime/providerUpdateRequiredModels";

type ThreadSettingsSessionProps = {
  readonly modelChangeStatus?: "saving" | "failed" | "draft" | undefined;
  readonly environmentId: EnvironmentId | null;
  readonly projectId: ProjectId | null;
  readonly cwd: string | null;
  readonly providerInstanceId?: ProviderInstanceId;
  readonly providerGroups: ReadonlyArray<ProviderGroup>;
  readonly selectedModel: ModelSelection | null;
  readonly prompt: string;
  readonly onPromptChange: (prompt: string) => void;
  readonly reportedModelSelection?: ModelSelection | null;
  readonly onSelectModel: (option: ModelOption) => void;
  readonly restoreSelection?: (selection: ModelSelection) => ModelSelection;
  readonly optionDescriptors: ReadonlyArray<ProviderOptionDescriptor>;
  readonly onUpdateOptionSelections: (selections: ReadonlyArray<ProviderOptionSelection>) => void;
  readonly runtimeMode: RuntimeMode;
  readonly onUpdateRuntimeMode: (mode: RuntimeMode) => void;
  /** Where no compose bar sits behind the sheet, speed is chosen here. */
  readonly showSpeed?: boolean;
};

/** The composer draft the sheet edits: the thread's own, or a queued message being edited. */
export type ExistingThreadSettingsRouteParams = {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly draftKey: string;
};

/** A project's own provider config can add models only its workspace scan lists. */
function ProviderWorkspaceSnapshotScan(props: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly cwd: string;
}) {
  useAtomMount(providerWorkspaceSnapshotRefresh(props));
  return null;
}

type SectionQuota = {
  /** "98% left". */
  readonly text: string;
  readonly low: boolean;
  /** When an account that is nearly out gets its quota back. */
  readonly resets: string | null;
};

type TranslateFn = ReturnType<typeof useGT>;

/** "98% left"; an account that is nearly out also says when its quota comes back. */
function formatSectionQuota(quota: ProviderQuota, gt: TranslateFn, locale: string): SectionQuota {
  const low = quota.percentLeft <= LOW_QUOTA_PERCENT_LEFT;
  const left = gt("{percent}% left", { percent: quota.percentLeft });
  if (!low || !quota.resetsAt) return { text: left, low, resets: null };
  const time = new Date(quota.resetsAt).toLocaleString(locale, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
  return { text: left, low, resets: gt("Resets {time}", { time }) };
}

type SelectDescriptor = Extract<ProviderOptionDescriptor, { readonly type: "select" }>;

/** Side-by-side choices; more than five wrap into rows of three. */
function Segments(props: {
  readonly items: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly icon?: ReactNode;
    readonly detail?: string | undefined;
    readonly low?: boolean | undefined;
    readonly selected: boolean;
    readonly onPress: () => void;
  }>;
}) {
  const wraps = props.items.length > 5;
  return (
    <View
      accessibilityRole="radiogroup"
      className="mx-4 flex-row flex-wrap rounded-2xl bg-subtle p-1"
    >
      {props.items.map((item) => (
        <View key={item.id} className={wraps ? "w-1/3" : "flex-1"}>
          <Pressable
            accessibilityRole="radio"
            accessibilityState={{ checked: item.selected }}
            accessibilityLabel={[item.label, item.detail].filter(Boolean).join(", ")}
            className={cn(
              "min-h-11 items-center justify-center rounded-xl px-1 py-1 active:opacity-70",
              item.selected && "bg-primary",
            )}
            onPress={item.onPress}
          >
            <View className="max-w-full flex-row items-center gap-1">
              {item.icon}
              <Text
                className={cn(
                  "shrink text-sm font-t3-semibold",
                  item.selected ? "text-primary-foreground" : "text-foreground-muted",
                )}
                numberOfLines={1}
                adjustsFontSizeToFit
              >
                {item.label}
              </Text>
            </View>
            {item.detail ? (
              <Text
                className={cn(
                  "text-2xs",
                  item.selected
                    ? "text-primary-foreground"
                    : item.low
                      ? "text-danger-foreground"
                      : "text-foreground-muted",
                )}
                numberOfLines={1}
              >
                {item.detail}
              </Text>
            ) : null}
          </Pressable>
        </View>
      ))}
    </View>
  );
}

function SectionTitle(props: { readonly title: string }) {
  return (
    <Text
      accessibilityRole="header"
      className="mx-5 mb-1.5 mt-4 text-sm font-t3-semibold text-foreground-muted"
    >
      {props.title}
    </Text>
  );
}

/** One setting as a row: its name, the current value, and a menu to change it. */
function MenuRow(props: {
  readonly label: string;
  readonly value: string;
  readonly actions: MenuAction[];
  readonly onAction: (id: string) => void;
}) {
  return (
    <Menu
      title={props.label}
      actions={props.actions}
      onPressAction={({ nativeEvent }) => props.onAction(nativeEvent.event)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={[props.label, props.value].join(", ")}
        className="min-h-12 flex-row items-center gap-2 px-4 active:opacity-70"
      >
        <Text className="flex-1 text-base text-foreground">{props.label}</Text>
        <Text className="text-base text-foreground-muted">{props.value}</Text>
        <SymbolView
          name="chevron.down"
          size={12}
          tintColorClassName="accent-icon-subtle"
          type="monochrome"
        />
      </Pressable>
    </Menu>
  );
}

/**
 * The model sheet: account, model, reasoning, then the rest. Every tap applies at once and the
 * sheet stays open, so a model and its reasoning level can be set together.
 */
export function ThreadSettingsPickerScreen(
  props: ThreadSettingsSessionProps & { readonly onClose: () => void },
) {
  const gt = useGT();
  const m = useMessages();
  const locale = useLocale();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const now = useNowMinuteMs();
  const configs = useAtomValue(environmentServerConfigsAtom);
  const config = props.environmentId ? configs.get(props.environmentId) : undefined;
  const { hideUltracode, hideUltrafast } = useHiddenModelOptions();
  const connection = useEnvironmentQuery(
    props.environmentId ? environmentCatalog.stateAtom(props.environmentId) : null,
  ).data;

  const isApplied = (option: ModelOption) =>
    option.selection.instanceId === props.selectedModel?.instanceId &&
    option.selection.model === props.selectedModel.model;
  const accounts = modelSheetAccounts(props.providerGroups);
  const appliedAccount = accounts.find((group) => group.models.some(isApplied));
  const appliedModel = appliedAccount?.models.find(isApplied) ?? null;
  const [browsedKey, setBrowsedKey] = useState<string | null>(null);
  const account =
    accounts.find((group) => group.providerKey === browsedKey) ?? appliedAccount ?? accounts[0];

  const quotaFor = (instanceId: string) => {
    const quota = tightestProviderQuota({
      windows: config?.providers.find((item) => item.instanceId === instanceId)?.usageLimits
        ?.windows,
      model: null,
      now,
    });
    return quota ? formatSectionQuota(quota, gt, locale) : null;
  };

  const descriptors = props.optionDescriptors;
  const promptTraits = getPromptControlledTraits(descriptors, props.prompt);
  const reportedModelSelection = props.reportedModelSelection ?? null;

  const applyOption = (id: string, value: string | boolean) => {
    const descriptor = descriptors.find((entry) => entry.id === id);
    if (!descriptor) return;
    void Haptics.selectionAsync();
    if (descriptor.type === "select" && typeof value === "string") {
      if (promptTraits.ultrathinkInBodyText && id === promptTraits.primarySelectDescriptor?.id) {
        Dialog.alert(
          gt("Reasoning controlled by prompt"),
          gt('Your prompt contains "ultrathink" in the text. Remove it to change this option.'),
        );
        return;
      }
      const change = getTraitSelectChange(
        { ...promptTraits, descriptors },
        descriptor,
        props.prompt,
        value,
      );
      if (!change) return;
      if (change.prompt !== props.prompt) props.onPromptChange(change.prompt);
      if (change.modelOptions) props.onUpdateOptionSelections(change.modelOptions);
      return;
    }
    const next = applyProviderOptionSelection(descriptors, { id, value });
    if (next) props.onUpdateOptionSelections(next);
  };

  const pressModel = (option: ModelOption) => {
    if (isApplied(option)) return;
    if (!canCommitModel(option, props.providerGroups)) {
      Dialog.alert(
        gt("Model unavailable"),
        gt("Set up this provider on web or desktop, or select another model."),
      );
      return;
    }
    void Haptics.selectionAsync();
    props.onSelectModel({
      ...option,
      selection: props.restoreSelection?.(option.selection) ?? option.selection,
    });
  };

  const selectRows = (descriptor: SelectDescriptor) => {
    const current =
      descriptor.id === promptTraits.primarySelectDescriptor?.id &&
      promptTraits.ultrathinkPromptControlled
        ? "ultrathink"
        : getProviderOptionCurrentValue(descriptor, props.selectedModel, reportedModelSelection);
    return (
      selectableChoices(descriptor)
        .map((choice) => ({
          id: choice.id,
          label: choice.label,
          selected: choice.id === current,
        }))
        // A hidden Ultrafast stays listed only while it is the tier in use.
        .filter((row) => !(hideUltrafast && row.label === "Ultrafast" && !row.selected))
    );
  };

  const speed = composerSpeed(descriptors, { hideUltrafast });
  const reasoning = descriptors.find(
    (descriptor): descriptor is SelectDescriptor =>
      descriptor.type === "select" && descriptor.id === promptTraits.primarySelectDescriptor?.id,
  );
  // The compose bar's speed button already covers speed, and reasoning has its own section.
  const otherDescriptors = descriptors.filter(
    (descriptor) =>
      descriptor.id !== reasoning?.id &&
      (props.showSpeed === true || descriptor.id !== speed?.id) &&
      // A hidden Ultracode still shows while it is on, so it can be turned off.
      !(hideUltracode && descriptor.id === "ultracode" && descriptor.currentValue !== true),
  );

  // The sheet mounts when it opens, which asks again once the last answer is a few seconds old.
  const runtimeModeLimits = useEnvironmentQuery(
    props.environmentId && props.cwd && appliedModel
      ? serverEnvironment.providerRuntimeModeLimits({
          environmentId: props.environmentId,
          input: { instanceId: appliedModel.selection.instanceId, cwd: props.cwd },
        })
      : null,
  ).data?.limits;
  const runtimeModeChoices = withProviderRuntimeModeLimits(
    withManagedRuntimeModeLimits(
      runtimeModeChoicesForSupportedModes(appliedModel?.supportedRuntimeModes),
      [config?.managedPolicy],
      m,
    ),
    runtimeModeLimits,
    m,
  );
  const runtimeMode = compatibleRuntimeModeForChoices(props.runtimeMode, runtimeModeChoices);
  const runtimeLabel = runtimeModeChoices.find((choice) => choice.mode === runtimeMode)?.label;

  const refreshProvidersCommand = useAtomCommand(serverEnvironment.refreshProviders, {
    reportFailure: false,
  });
  const refreshModelCatalog = useEffectEvent(() => {
    const environmentId = props.environmentId;
    // An older server drops the field and probes every provider.
    if (!environmentId || config?.environment.capabilities.modelCatalogRefresh !== true) return;
    void refreshProvidersCommand({ environmentId, input: { modelCatalogOnly: true } });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- asks the server for newly released models when the model list opens
  useEffect(() => {
    refreshModelCatalog();
  }, []);
  // A project's own provider config can add models only its workspace scan lists.
  const scanned = account ? (account.providerKey as ProviderInstanceId) : props.providerInstanceId;
  const workspaceScan = props.cwd && scanned ? { instanceId: scanned, cwd: props.cwd } : null;
  const [isRefreshing, setIsRefreshing] = useState(false);
  const refreshProviders = () => {
    const environmentId = props.environmentId;
    if (!environmentId || connection?.phase !== "connected" || isRefreshing) return;
    setIsRefreshing(true);
    void createProviderCatalogRefreshRunner(refreshProvidersCommand)(environmentId)
      .then(async (result) => {
        // A project's own models are read per folder, so the machine refresh alone keeps them stale.
        // A failed folder read keeps its previous models and retries, so only the machine result alerts.
        if (result._tag === "Success" && workspaceScan) {
          await refreshProvidersCommand({
            environmentId,
            input: { ...workspaceScan, fresh: true },
          });
        }
        return result;
      })
      .then((result) => {
        setIsRefreshing(false);
        const error = providerCatalogRefreshError(result);
        if (error) Dialog.alert(gt("Could not refresh models"), error);
      });
  };

  const rows = account ? modelSheetRows(account.models, isApplied) : [];
  const viewingApplied = account !== undefined && account === appliedAccount;
  const resets = account ? quotaFor(account.providerKey)?.resets : null;
  const updateNotice = account?.updateRequired
    ? formatProviderUpdateRequiredNotice(account.updateRequired, "", m, locale)
    : null;
  const selectedProvider =
    config?.providers.find((provider) => provider.instanceId === props.providerInstanceId) ?? null;

  return (
    <>
      {props.environmentId && workspaceScan ? (
        <ProviderWorkspaceSnapshotScan
          key={workspaceScan.instanceId}
          environmentId={props.environmentId}
          instanceId={workspaceScan.instanceId}
          cwd={workspaceScan.cwd}
        />
      ) : null}
      <View className="bg-sheet" collapsable={false}>
        <Text
          accessibilityRole="header"
          className="px-4 pb-3 pt-5 text-center text-lg font-t3-semibold text-foreground"
        >
          {gt("Model")}
        </Text>
        <ScrollView
          style={[
            READABLE_WIDTH_STYLE,
            { flexGrow: 0, maxHeight: Math.max(88, height - insets.top - insets.bottom - 140) },
          ]}
          contentInsetAdjustmentBehavior="never"
          refreshControl={
            props.environmentId ? (
              <RefreshControl refreshing={isRefreshing} onRefresh={refreshProviders} />
            ) : undefined
          }
        >
          <ChatGptSharingStatus provider={selectedProvider} />
          {viewingApplied ? (
            <View className="mx-4 overflow-hidden rounded-2xl bg-grouped-card">
              {otherDescriptors.map((descriptor) =>
                descriptor.type === "select" ? (
                  <MenuRow
                    key={descriptor.id}
                    label={descriptor.label}
                    value={
                      getProviderOptionCurrentLabel(
                        descriptor,
                        props.selectedModel,
                        reportedModelSelection,
                      ) ?? ""
                    }
                    actions={selectRows(descriptor).map((row): MenuAction => ({
                      id: row.id,
                      title: row.label,
                      state: row.selected ? "on" : "off",
                    }))}
                    onAction={(id) => applyOption(descriptor.id, id)}
                  />
                ) : (
                  <MenuRow
                    key={descriptor.id}
                    label={descriptor.label}
                    value={
                      descriptor.currentValue
                        ? gt("On", { $context: "a model option is switched on" })
                        : gt("Off", { $context: "a model option is switched off" })
                    }
                    actions={[
                      {
                        id: "on",
                        title: gt("On", { $context: "a model option is switched on" }),
                        state: descriptor.currentValue ? "on" : "off",
                      },
                      {
                        id: "off",
                        title: gt("Off", { $context: "a model option is switched off" }),
                        state: descriptor.currentValue ? "off" : "on",
                      },
                    ]}
                    onAction={(id) => applyOption(descriptor.id, id === "on")}
                  />
                ),
              )}
              <MenuRow
                label={gt("Access", { $context: "agent permission mode setting" })}
                value={runtimeLabel === undefined ? "" : m(runtimeLabel)}
                actions={runtimeModeChoices.map((choice): MenuAction => ({
                  id: choice.mode,
                  title: m(choice.label),
                  subtitle: choice.disabledReason ?? m(choice.description),
                  state: choice.mode === runtimeMode ? "on" : "off",
                  ...(choice.disabledReason !== undefined
                    ? { attributes: { disabled: true } }
                    : {}),
                }))}
                onAction={(id) => {
                  const choice = runtimeModeChoices.find((candidate) => candidate.mode === id);
                  if (!choice || choice.disabledReason !== undefined) return;
                  void Haptics.selectionAsync();
                  props.onUpdateRuntimeMode(choice.mode);
                }}
              />
            </View>
          ) : null}
          <View
            className={cn(
              "mx-4 overflow-hidden rounded-2xl bg-grouped-card",
              viewingApplied && "mt-3",
            )}
          >
            {rows.map((option, index) => (
              <ChoiceRow
                key={option.key}
                label={modelSheetLabel(option)}
                {...(option.isUnavailable
                  ? { description: gt("Unavailable", { $context: "model cannot be used" }) }
                  : {})}
                disabled={option.isUnavailable === true}
                selected={isApplied(option)}
                isLast={index === rows.length - 1}
                onPress={() => pressModel(option)}
              />
            ))}
            {rows.length === 0 ? (
              <Text className="px-4 py-3 text-sm text-foreground-muted">
                {gt("No available models")}
              </Text>
            ) : null}
          </View>
          {updateNotice ? (
            <Text className="mx-8 mt-2 text-xs text-foreground-muted">{updateNotice}</Text>
          ) : null}
          {resets ? (
            <Text className="mx-5 mt-1.5 text-xs text-danger-foreground">{resets}</Text>
          ) : null}
          {viewingApplied && reasoning ? (
            <>
              <SectionTitle title={reasoning.label} />
              <Segments
                items={selectRows(reasoning).map((row) => ({
                  ...row,
                  onPress: () => applyOption(reasoning.id, row.id),
                }))}
              />
            </>
          ) : null}
          {accounts.length > 1 ? (
            <>
              <SectionTitle title={gt("Account")} />
              <Segments
                items={accounts.map((group) => {
                  const quota = quotaFor(group.providerKey);
                  return {
                    id: group.providerKey,
                    label: modelSheetAccountName(group.providerLabel),
                    icon: (
                      <ProviderIcon
                        provider={group.models[0]?.providerDriver}
                        iconUrl={group.models[0]?.providerIconUrl}
                        size={14}
                      />
                    ),
                    detail: quota?.text,
                    low: quota?.low,
                    selected: group === account,
                    onPress: () => {
                      void Haptics.selectionAsync();
                      setBrowsedKey(group.providerKey);
                    },
                  };
                })}
              />
            </>
          ) : null}
        </ScrollView>
        <View className="gap-2 px-4 pb-3 pt-3">
          {props.modelChangeStatus ? (
            <Text
              accessibilityLiveRegion="polite"
              className={cn(
                "text-sm",
                props.modelChangeStatus === "failed"
                  ? "text-danger-foreground"
                  : "text-foreground-secondary",
              )}
            >
              {props.modelChangeStatus === "saving"
                ? gt("Saving model choice…")
                : props.modelChangeStatus === "draft"
                  ? gt("Applies to your next message.")
                  : gt("Model change failed. Choose it again to retry.")}
            </Text>
          ) : null}
          <Button
            label={gt("Done", { $context: "button that closes the sheet" })}
            tone="primary"
            fullWidth
            onPress={props.onClose}
          />
        </View>
      </View>
    </>
  );
}

export function ExistingThreadSettingsRouteScreen({
  route,
}: StaticScreenProps<ExistingThreadSettingsRouteParams>) {
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>();
  // Reads the same environmentId/threadId params as the Thread route beneath it.
  const { selectedThread, selectedThreadDetailRef, selectedEnvironmentRuntime } =
    useThreadSelection();
  const { selectedThreadCwd } = useSelectedThreadWorktree();
  // Streamed text would otherwise re-render the whole model picker on every delta.
  const structure = useQuietThreadStructure(selectedThreadDetailRef);
  const reportedModelSelection = useThreadReportedModelSelection(selectedThreadDetailRef);
  const threadKey = scopedThreadKey(route.params.environmentId, route.params.threadId);
  const queuedRunEdit = useQueuedRunEdit(threadKey);
  // A queued edit can end while the sheet is open; the prompt then belongs to the thread's draft.
  const draftKey = activeComposerDraftKey(threadKey, route.params.draftKey, queuedRunEdit);
  const draftSettings = useComposerDraftSettings(draftKey);
  const threadDraftSettings = useComposerDraftSettings(threadKey);
  const modelChange = useAtomValue(threadModelChangeAtom)[threadKey];
  const modelChangeStatus =
    draftKey === threadKey &&
    modelChange?.field === "model" &&
    (modelChange.status !== "draft" || draftSettings.modelSelection === modelChange.selection)
      ? modelChange.status
      : undefined;
  const prompt = useComposerDraft(draftKey).text;

  if (!selectedThread) {
    return <View className="flex-1 bg-sheet" />;
  }

  const serverConfig = serverConfigForCwd(
    selectedEnvironmentRuntime?.serverConfig ?? null,
    selectedThreadCwd,
  );
  const modelSelection =
    draftSettings.modelSelection ??
    selectedThread.nextModelSelection ??
    selectedThread.modelSelection;
  const lockedProviderInstanceId = threadAllowsProviderSwitch({
    thread: selectedThread,
    projection: structure?.projection,
  })
    ? undefined
    : selectedThread.modelSelection.instanceId;
  const modelOptions = buildModelOptions(
    serverConfig,
    modelSelection,
    lockedProviderInstanceId,
    selectedThread.projectId,
  );
  const currentModelOption =
    modelOptions.find(
      (option) =>
        option.selection.instanceId === modelSelection.instanceId &&
        option.selection.model === modelSelection.model,
    ) ?? null;
  const updateModelSelection = (selection: ModelSelection) =>
    selectThreadModel(route.params, selection, PERSONAL_SHELL ? "model" : undefined);

  return (
    <ThreadSettingsPickerScreen
      environmentId={selectedThread.environmentId}
      projectId={selectedThread.projectId}
      cwd={selectedThreadCwd}
      providerInstanceId={modelSelection.instanceId}
      providerGroups={groupByProvider(modelOptions)}
      selectedModel={modelSelection}
      modelChangeStatus={modelChangeStatus}
      prompt={prompt}
      onPromptChange={(text) => setComposerDraftText(draftKey, text)}
      reportedModelSelection={reportedModelSelection}
      onSelectModel={(option) => {
        const pending = selectedThread.nextModelSelection;
        const stored =
          pending?.instanceId === option.selection.instanceId &&
          pending.model === option.selection.model
            ? pending
            : selectedThread.modelSelection;
        updateModelSelection(
          withStoredThreadModelOptions(withRememberedModelOptions(option.selection), stored),
        );
      }}
      restoreSelection={withRememberedModelOptions}
      optionDescriptors={resolveProviderOptionDescriptors({
        capabilities: currentModelOption?.capabilities,
        selections: modelSelection.options,
      })}
      onUpdateOptionSelections={(options) => {
        rememberModelOptions(modelSelection.instanceId, modelSelection.model, options ?? []);
        updateModelSelection({ ...modelSelection, options });
      }}
      runtimeMode={threadDraftSettings.runtimeMode ?? selectedThread.runtimeMode}
      onUpdateRuntimeMode={(runtimeMode) => updateComposerDraftSettings(threadKey, { runtimeMode })}
      onClose={() => navigation.goBack()}
    />
  );
}

export function NewTaskThreadSettingsRouteScreen() {
  const flow = useNewTaskFlow();
  const navigation = useNavigation<NativeStackNavigationProp<Record<string, object | undefined>>>();
  const optionDescriptors = resolveProviderOptionDescriptors({
    capabilities: flow.selectedModelOption?.capabilities,
    selections: flow.selectedModel?.options,
  });

  return (
    <ThreadSettingsPickerScreen
      environmentId={flow.selectedEnvironmentId}
      projectId={flow.selectedProject?.id ?? null}
      cwd={flow.workspaceCwd}
      {...(flow.selectedModel ? { providerInstanceId: flow.selectedModel.instanceId } : {})}
      providerGroups={flow.providerGroups}
      selectedModel={flow.selectedModel}
      prompt={flow.prompt}
      onPromptChange={flow.setPrompt}
      onSelectModel={(option) => flow.setSelectedModelKey(option.key, option.selection.options)}
      restoreSelection={withRememberedModelOptions}
      optionDescriptors={optionDescriptors}
      onUpdateOptionSelections={flow.setSelectedModelOptions}
      runtimeMode={flow.runtimeMode}
      onUpdateRuntimeMode={flow.setRuntimeMode}
      onClose={() => navigation.goBack()}
    />
  );
}
