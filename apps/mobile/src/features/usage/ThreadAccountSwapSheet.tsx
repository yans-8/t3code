import type { MenuAction } from "@react-native-menu/menu";
import { accountSwapDestinationModels } from "@t3tools/client-runtime/personal/model-presets";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type OrchestrationV2ThreadShell,
  type ThreadId,
} from "@t3tools/contracts";
import { useGT, plural, part } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { Button } from "../../components/ui/Button";
import * as Dialog from "../../components/ui/Dialog";
import { ListToggleRow } from "../../components/ui/ListToggleRow";
import { Menu } from "../../components/ui/Menu";
import { ScreenScrollView as ScrollView } from "../../components/ui/ScreenScrollView";
import { SelectionRow } from "../../components/ui/SelectionRow";
import { Sheet } from "../../components/ui/Sheet";
import { useArchivedThreadSnapshots } from "../archive/useArchivedThreadSnapshots";
import { readDeviceMark, writeDeviceMark } from "../threads/personal/deviceMarks";
import {
  useEnvironmentServerConfig,
  useProjects,
  useQuietThreadShells,
} from "../../state/entities";
import { useEnvironmentScope } from "../../state/session";
import { threadEnvironment } from "../../state/threads";
import { useAtomCommand } from "../../state/use-atom-command";
import {
  decodeStoredSwapHistory,
  encodeStoredSwapHistory,
  isSwapDestinationReady,
  planThreadAccountSwaps,
  providerAccountLabel,
  SWAP_ALL_ACCOUNTS,
  swapHistoryKey,
  swapSelectionSummary,
  type SwapEntry,
} from "./threadAccountSwap";

function PickerRow(props: {
  readonly label: string;
  readonly value: string;
  readonly actions: MenuAction[];
  readonly disabled: boolean;
  readonly separated: boolean;
  readonly onSelect: (id: string) => void;
}) {
  return (
    <Menu
      accessible
      accessibilityRole="button"
      accessibilityLabel={`${props.label}, ${props.value}`}
      title={props.label}
      actions={props.actions.map((action) => ({
        ...action,
        attributes: { ...action.attributes, disabled: props.disabled },
      }))}
      onPressAction={({ nativeEvent }) => {
        if (!props.disabled) props.onSelect(nativeEvent.event);
      }}
    >
      <View
        className={
          props.separated
            ? "min-h-12 flex-row items-center gap-3 border-t border-border-subtle bg-grouped-card px-4 py-3"
            : "min-h-12 flex-row items-center gap-3 bg-grouped-card px-4 py-3"
        }
        style={{ opacity: props.disabled ? 0.45 : 1 }}
      >
        <Text className="text-base text-foreground">{props.label}</Text>
        <Text
          className="min-w-0 flex-1 text-right text-base text-foreground-muted"
          numberOfLines={1}
        >
          {props.value}
        </Text>
        <SymbolView
          name="chevron.down"
          size={13}
          tintColorClassName="accent-icon-muted"
          type="monochrome"
        />
      </View>
    </Menu>
  );
}

function choice(id: string, title: string, selected: string): MenuAction {
  return { id: id === "" ? "none" : id, title, state: id === selected ? "on" : "off" };
}

const fromMenuId = (id: string) => (id === "none" ? "" : id);

/** The Mac's Swap thread accounts dialog: pick From and To, filter, review, confirm, undo. */
export function ThreadAccountSwapSheet(props: {
  readonly environmentId: EnvironmentId;
  readonly initialFrom: string;
  readonly onClose: () => void;
}) {
  const { environmentId } = props;
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const config = useEnvironmentServerConfig(environmentId);
  const projects = useProjects().filter((project) => project.environmentId === environmentId);
  const shells = useQuietThreadShells();
  const writable = useEnvironmentScope(environmentId, AuthOrchestrationOperateScope);
  const saveSelection = useAtomCommand(threadEnvironment.updateMetadata, {
    reportFailure: false,
  });

  const [from, setFrom] = useState(props.initialFrom);
  const [to, setTo] = useState("");
  const [destinationModel, setDestinationModel] = useState("");
  const [project, setProject] = useState("");
  const [folder, setFolder] = useState("");
  const [includeArchived, setIncludeArchived] = useState(false);
  const [excluded, setExcluded] = useState<ReadonlySet<ThreadId>>(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{
    count: number;
    undo: boolean;
    failed: readonly SwapEntry[];
  } | null>(null);
  const historyKey = swapHistoryKey(environmentId);
  const [history, setHistory] = useState(() => decodeStoredSwapHistory(readDeviceMark(historyKey)));
  const archived = useArchivedThreadSnapshots(includeArchived ? [environmentId] : []);

  const threads = new Map<ThreadId, OrchestrationV2ThreadShell>();
  for (const { snapshot } of archived.snapshots) {
    for (const thread of snapshot.threads) threads.set(thread.id, thread);
  }
  for (const thread of shells) {
    if (thread.environmentId === environmentId && (includeArchived || thread.archivedAt === null)) {
      threads.set(thread.id, thread.source);
    }
  }
  const projectLabels = new Map<string, string>(projects.map(({ id, title }) => [id, title]));
  for (const { snapshot } of archived.snapshots) {
    for (const item of snapshot.projects) projectLabels.set(item.id, item.title);
  }

  const accounts = config?.providers ?? [];
  const destinationModels = accountSwapDestinationModels(
    accounts.find(({ instanceId }) => instanceId === to),
  );
  const folders = config?.settings.threadFolders ?? [];
  const preview = config
    ? planThreadAccountSwaps({
        threads: [...threads.values()],
        from,
        to,
        destinationModel,
        config,
        project,
        folder,
      })
    : [];
  const selected = preview.flatMap(({ id, title, before, after }) =>
    after && !excluded.has(id) ? [{ id, title, before, after }] : [],
  );
  const accountLabel = (instanceId: string) => {
    const provider = accounts.find((account) => account.instanceId === instanceId);
    return provider ? providerAccountLabel(provider) : instanceId;
  };
  const chooseLabel = gt`Choose an account`;
  const destinationLabel = to ? accountLabel(to) : chooseLabel;

  const persist = (entries: readonly SwapEntry[]) => {
    writeDeviceMark(historyKey, entries.length > 0 ? encodeStoredSwapHistory(entries) : null);
    setHistory(entries);
  };

  const run = async (entries: readonly SwapEntry[], undo: boolean) => {
    if (!undo) persist(entries);
    setBusy(true);
    setResult(null);
    const failed: SwapEntry[] = [];
    for (const entry of entries) {
      // Kept outside the try: React Compiler cannot compile conditionals inside one.
      const input = {
        threadId: entry.id,
        modelSelection: undo ? entry.before : entry.after,
        expectedModelSelection: undo ? entry.after : entry.before,
      };
      try {
        const response = await saveSelection({ environmentId, input });
        if (response._tag !== "Success") failed.push(entry);
      } catch {
        failed.push(entry);
      }
    }
    if (undo) persist(failed);
    setResult({ count: entries.length - failed.length, undo, failed });
    setBusy(false);
    if (includeArchived) archived.refresh();
  };

  const confirmSwap = () => {
    const entries = selected;
    if (entries.length === 0) return;
    Dialog.confirm({
      title: gt`${plural({ count: entries.length }, { one: part`Swap ${{ count: entries.length }} thread?`, other: part`Swap ${{ count: entries.length }} threads?` })}`,
      message: gt`They move to ${{ account: destinationLabel }} and keep their conversation. You can undo the last swap from this sheet.`,
      confirmText: gt`${plural({ count: entries.length }, { one: part`Swap ${{ count: entries.length }} thread`, other: part`Swap ${{ count: entries.length }} threads` })}`,
      cancelText: gt`Cancel`,
      onConfirm: () => void run(entries, false),
    });
  };

  const confirmUndo = () => {
    const entries = history;
    if (entries.length === 0) return;
    Dialog.confirm({
      title: gt`Undo last swap?`,
      message: gt`${plural({ count: entries.length }, { one: part`${{ count: entries.length }} thread returns to its previous account.`, other: part`${{ count: entries.length }} threads return to their previous accounts.` })}`,
      confirmText: gt`Undo swap`,
      cancelText: gt`Cancel`,
      onConfirm: () => void run(entries, true),
    });
  };

  const archivedPending = includeArchived && (archived.isLoading || archived.error !== null);

  return (
    <Sheet title={gt`Swap thread accounts`} onClose={props.onClose} dismissDisabled={busy}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        className="flex-1"
        contentContainerClassName="gap-4 px-5 pt-3"
        contentContainerStyle={{ paddingBottom: Math.max(insets.bottom, 16) + 24 }}
      >
        <Text className="text-sm text-foreground-muted">
          {gt`Preview the models each thread will use. Clear any threads that need to stay on their current account.`}
        </Text>
        <View className="overflow-hidden rounded-[18px] border-continuous bg-grouped-card">
          <PickerRow
            label={gt`From`}
            value={
              from === ""
                ? chooseLabel
                : from === SWAP_ALL_ACCOUNTS
                  ? gt`All accounts`
                  : accountLabel(from)
            }
            disabled={busy}
            separated={false}
            actions={[
              choice(SWAP_ALL_ACCOUNTS, gt`All accounts`, from),
              ...accounts.map((account) =>
                choice(account.instanceId, providerAccountLabel(account), from),
              ),
            ]}
            onSelect={(id) => {
              const next = fromMenuId(id);
              setFrom(next);
              setExcluded(new Set());
              if (to === next) {
                setTo("");
                setDestinationModel("");
              }
            }}
          />
          <PickerRow
            label={gt`To`}
            value={destinationLabel}
            disabled={busy}
            separated
            actions={accounts
              .filter((account) => account.instanceId !== from && isSwapDestinationReady(account))
              .map((account) => choice(account.instanceId, providerAccountLabel(account), to))}
            onSelect={(id) => {
              setTo(fromMenuId(id));
              setDestinationModel("");
              setExcluded(new Set());
            }}
          />
          {destinationModels.length > 0 || destinationModel ? (
            <PickerRow
              label={gt`To model`}
              value={
                destinationModel
                  ? (destinationModels.find(({ slug }) => slug === destinationModel)?.name ??
                    destinationModel)
                  : gt`Automatic`
              }
              disabled={busy}
              separated
              actions={[
                choice("", gt`Automatic`, destinationModel),
                ...destinationModels.map(({ slug, name }) => choice(slug, name, destinationModel)),
              ]}
              onSelect={(id) => setDestinationModel(fromMenuId(id))}
            />
          ) : null}
          <PickerRow
            label={gt`Project`}
            value={project ? (projectLabels.get(project) ?? project) : gt`All projects`}
            disabled={busy}
            separated
            actions={[
              choice("", gt`All projects`, project),
              ...[...projectLabels].map(([id, title]) => choice(id, title, project)),
            ]}
            onSelect={(id) => setProject(fromMenuId(id))}
          />
          <PickerRow
            label={gt`Folder`}
            value={
              folder ? (folders.find(({ id }) => id === folder)?.name ?? folder) : gt`All folders`
            }
            disabled={busy}
            separated
            actions={[
              choice("", gt`All folders`, folder),
              ...folders.map(({ id, name }) => choice(id, name, folder)),
            ]}
            onSelect={(id) => setFolder(fromMenuId(id))}
          />
          <View className="border-t border-border-subtle">
            <ListToggleRow
              label={gt`Include archived threads`}
              value={includeArchived}
              disabled={busy}
              onValueChange={setIncludeArchived}
            />
          </View>
        </View>

        {includeArchived && archived.isLoading ? (
          <Text className="text-sm text-foreground-muted">{gt`Loading archived threads…`}</Text>
        ) : null}
        {includeArchived && archived.error ? (
          <Text accessibilityRole="alert" className="text-sm text-danger-foreground">
            {archived.error}
          </Text>
        ) : null}
        {from && preview.length === 0 && !archived.isLoading ? (
          <Text className="text-sm text-foreground-muted">{gt`No matching threads.`}</Text>
        ) : null}
        {preview.length > 0 ? (
          <View className="overflow-hidden rounded-[18px] border-continuous">
            {preview.map(({ id, title, before, after, reason }, index) => (
              <SelectionRow
                key={id}
                role="checkbox"
                title={title}
                subtitle={
                  after && config
                    ? swapSelectionSummary(config, after)
                    : reason === "choose-destination"
                      ? accountLabel(before.instanceId)
                      : reason === "busy"
                        ? gt`Work in progress`
                        : gt`No matching model selection`
                }
                selected={after !== null && !excluded.has(id)}
                disabled={busy || after === null}
                isFirst={index === 0}
                isLast={index === preview.length - 1}
                onPress={() =>
                  setExcluded((previous) => {
                    const next = new Set(previous);
                    if (next.has(id)) next.delete(id);
                    else next.add(id);
                    return next;
                  })
                }
              />
            ))}
          </View>
        ) : null}

        {result ? (
          <View accessibilityLiveRegion="polite" className="gap-1">
            <Text className="text-sm text-foreground">
              {result.undo
                ? gt`${plural({ count: result.count }, { one: part`Restored ${{ count: result.count }} thread.`, other: part`Restored ${{ count: result.count }} threads.` })}`
                : gt`${plural({ count: result.count }, { one: part`Switched ${{ count: result.count }} thread.`, other: part`Switched ${{ count: result.count }} threads.` })}`}
            </Text>
            {result.failed.length > 0 ? (
              <>
                <Text className="text-sm text-foreground-muted">
                  {gt`Skipped threads that were busy, changed, or unavailable.`}
                </Text>
                {result.failed.map(({ id, title }) => (
                  <Text key={id} className="text-sm text-foreground-muted" numberOfLines={1}>
                    · {title}
                  </Text>
                ))}
              </>
            ) : null}
          </View>
        ) : null}
        {!writable ? (
          <Text className="text-sm text-foreground-muted">
            {gt`This connection cannot change threads.`}
          </Text>
        ) : null}

        <View className="gap-2">
          <Button
            tone="primary"
            label={
              busy
                ? gt`Working…`
                : gt`${plural({ count: selected.length }, { one: part`Swap ${{ count: selected.length }} thread`, other: part`Swap ${{ count: selected.length }} threads` })}`
            }
            loading={busy}
            disabled={!writable || busy || selected.length === 0 || archivedPending}
            onPress={confirmSwap}
          />
          <Button
            label={gt`Undo last swap`}
            disabled={!writable || busy || history.length === 0}
            onPress={confirmUndo}
          />
        </View>
      </ScrollView>
    </Sheet>
  );
}
