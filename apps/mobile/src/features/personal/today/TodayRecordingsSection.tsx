import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import {
  AuthOrchestrationOperateScope,
  CommandId,
  fillRecordingFollowUpPrompt,
  MessageId,
  type Recording,
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useFocusEffect } from "@react-navigation/native";
import * as Haptics from "../../../lib/appHaptics";
import { msg, useGT, useMessages } from "gt-react-native";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { ListRow } from "../../../components/ui/ListRow";
import { ListSection } from "../../../components/ui/ListSection";
import { m } from "../../../i18n/messages";
import { scopedThreadKey } from "../../../lib/scopedEntities";
import { relativeTime } from "../../../lib/time";
import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { connectedEnvironmentIdsAtom } from "../../../state/presentation";
import { environmentServerConfigsAtom, serverEnvironment } from "../../../state/server";
import { readEnvironmentScope, useEnvironmentsWithScope } from "../../../state/session";
import { enqueueThreadOutboxMessage } from "../../../state/thread-outbox";
import { threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { queuedThreadKeysAtom, useQueuedThreadKeys } from "../../../state/use-thread-outbox";
import { refreshArchivedThreadsForEnvironment } from "../../archive/useArchivedThreadSnapshots";
import { readConnectedServerConfigs } from "../personalSettings";
import {
  claimRecordingsImport,
  recordingsAwaitingFollowUp,
  releaseRecordingsImport,
  sharePendingRecordingRequest,
  type TodayToast,
} from "./today.logic";

/** Last import per host and recordings setting, for the whole app session. */
const lastImportAt = new Map<string, number>();
const pendingImports = new Map<string, Promise<string | null>>();

/** Cached recording metadata fetched for waiting follow-up rows. */
const recordingMetadataCache = new Map<string, Recording | null>();
const pendingMetadata = new Map<string, Promise<Recording | null | undefined>>();

function loadRecordingMetadata(
  environmentId: EnvironmentThreadShell["environmentId"],
  recordingId: string,
  refreshMissing = false,
): Promise<Recording | null | undefined> {
  const key = `${environmentId}:${recordingId}`;
  const cached = recordingMetadataCache.get(key);
  if (cached !== undefined && !(refreshMissing && cached === null)) return Promise.resolve(cached);
  return sharePendingRecordingRequest(pendingMetadata, key, async () => {
    const result = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.getRecording,
      { environmentId, input: { id: recordingId } },
      { reportFailure: false },
    );
    if (result._tag !== "Success") return undefined;
    recordingMetadataCache.set(key, result.value);
    return result.value;
  });
}

function formatRecordingMeta(recording: Recording | null | undefined): string | undefined {
  if (!recording) return undefined;
  const parts: string[] = [];
  if (recording.source.trim().length > 0) parts.push(recording.source.trim());
  const people = recording.people
    .map((person) => person.trim())
    .filter((person) => person.length > 0);
  if (people.length > 0) parts.push(people.join(", "));
  return parts.length > 0 ? parts.join(" · ") : undefined;
}

/** Calls imported as threads that still wait for a follow-up draft or a dismissal. */
export function TodayRecordingsSection(props: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly nowMs: number;
  readonly onOpenThread: (environmentId: string, threadId: string) => void;
  readonly onArchiveThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
  readonly onToast: (toast: TodayToast) => void;
  readonly onRegisterRefresh?: (refresh: (() => Promise<void>) | null) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [importFailure, setImportFailure] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [recordingMetadata, setRecordingMetadata] = useState(() => new Map(recordingMetadataCache));
  const importBatch = useRef<Promise<void> | null>(null);
  const unarchive = useAtomCommand(threadEnvironment.unarchive, { reportFailure: false });
  const queuedThreadKeys = useQueuedThreadKeys();
  const waiting = useMemo(() => recordingsAwaitingFollowUp(props.threads), [props.threads]);
  const connectedIds = useAtomValue(connectedEnvironmentIdsAtom);
  const scopedEnvironments = useMemo(
    () => connectedIds.map((environmentId) => ({ environmentId })),
    [connectedIds],
  );
  const operable = useEnvironmentsWithScope(scopedEnvironments, AuthOrchestrationOperateScope);

  const runImport = useCallback((force: boolean) => {
    if (importBatch.current !== null) return importBatch.current;
    const nowMs = Date.now();
    const tasks: Array<Promise<string | null>> = [];
    for (const { environmentId, label, config } of readConnectedServerConfigs()) {
      const { recordingsCommand, recordingsProject } = config.settings;
      if (config.environment.capabilities.recordings !== true) continue;
      if (recordingsCommand === "" || recordingsProject === "") continue;
      if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) continue;
      const key = `${environmentId}\n${recordingsCommand}\n${recordingsProject}`;
      const active = pendingImports.get(key);
      if (active !== undefined) {
        tasks.push(active);
        continue;
      }
      if (!claimRecordingsImport(lastImportAt, key, nowMs, force)) continue;
      tasks.push(
        sharePendingRecordingRequest(pendingImports, key, async () => {
          const result = await runAtomCommand(
            appAtomRegistry,
            serverEnvironment.importRecordings,
            { environmentId, input: {} },
            { reportFailure: false },
          );
          if (result._tag === "Success") return null;
          releaseRecordingsImport(lastImportAt, key);
          if (isAtomCommandInterrupted(result)) return null;
          return `${label}: ${
            thrownErrorMessage(squashAtomCommandFailure(result), m) ??
            m(msg("The recordings command failed."))
          }`;
        }),
      );
    }
    if (tasks.length === 0) return Promise.resolve();
    setImporting(true);
    const current = Promise.all(tasks)
      .then((results) => {
        const errors = results.filter((error): error is string => error !== null);
        setImportFailure(errors.length > 0 ? errors.join("\n") : null);
      })
      .finally(() => {
        importBatch.current = null;
        setImporting(false);
      });
    importBatch.current = current;
    return current;
  }, []);

  useFocusEffect(
    useCallback(() => {
      void runImport(false);
    }, [runImport]),
  );

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- exposes forced pull-to-refresh import to TodayRouteScreen
  useEffect(() => {
    const register = props.onRegisterRefresh;
    if (!register) return;
    register(() => runImport(true));
    return () => register(null);
  }, [props.onRegisterRefresh, runImport]);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lazily loads recording metadata from the host for rows currently waiting for follow-up
  useEffect(() => {
    let active = true;
    for (const { thread, recordingId } of waiting) {
      const cacheKey = `${thread.environmentId}:${recordingId}`;
      if (!operable.has(thread.environmentId)) continue;
      void loadRecordingMetadata(thread.environmentId, recordingId).then((recording) => {
        if (!active || recording === undefined) return;
        setRecordingMetadata((current) =>
          current.get(cacheKey) === recording ? current : new Map(current).set(cacheKey, recording),
        );
      });
    }
    return () => {
      active = false;
    };
  }, [operable, waiting]);

  const enqueueFollowUp = async (thread: EnvironmentThreadShell, recording: Recording | null) => {
    const key = scopedThreadKey(thread.environmentId, thread.id);
    if (appAtomRegistry.get(queuedThreadKeysAtom).has(key)) {
      setBusyKey(null);
      props.onOpenThread(thread.environmentId, thread.id);
      return;
    }
    setBusyKey(key);
    const template =
      appAtomRegistry.get(environmentServerConfigsAtom).get(thread.environmentId)?.settings
        .recordingsFollowUpPrompt ?? "";
    const text = fillRecordingFollowUpPrompt(template, {
      title: recording?.title ?? thread.title,
      recordedAt: recording?.recordedAt ?? gt("unknown"),
      source: recording?.source ?? gt("recording"),
      people: recording?.people ?? [],
      transcriptPath: recording?.transcriptPath ?? null,
    });
    const queued = await enqueueThreadOutboxMessage({
      environmentId: thread.environmentId,
      threadId: thread.id,
      messageId: MessageId.make(uuidv4()),
      commandId: CommandId.make(uuidv4()),
      text,
      attachments: [],
      modelSelection: thread.modelSelection,
      runtimeMode: thread.runtimeMode,
      interactionMode: thread.interactionMode,
      dispatchMode: "queue",
      createdAt: new Date().toISOString(),
    }).then(
      () => null,
      (error: unknown) => error,
    );
    setBusyKey(null);
    if (queued === null) {
      props.onOpenThread(thread.environmentId, thread.id);
      return;
    }
    Dialog.alert(
      gt("Could not draft the follow-up"),
      queued instanceof Error ? queued.message : gt("The message could not be queued."),
    );
  };

  const draftFollowUp = async (thread: EnvironmentThreadShell, recordingId: string) => {
    const key = scopedThreadKey(thread.environmentId, thread.id);
    if (appAtomRegistry.get(queuedThreadKeysAtom).has(key)) {
      props.onOpenThread(thread.environmentId, thread.id);
      return;
    }
    if (busyKey !== null) return;
    setBusyKey(key);
    const recording = await loadRecordingMetadata(thread.environmentId, recordingId, true);
    if (recording != null) {
      const cacheKey = `${thread.environmentId}:${recordingId}`;
      setRecordingMetadata((current) =>
        current.get(cacheKey) === recording ? current : new Map(current).set(cacheKey, recording),
      );
      await enqueueFollowUp(thread, recording);
      return;
    }
    setBusyKey(null);
    if (appAtomRegistry.get(queuedThreadKeysAtom).has(key)) {
      props.onOpenThread(thread.environmentId, thread.id);
      return;
    }
    Dialog.confirm({
      title: gt("Recording details unavailable"),
      message: gt(
        "Could not load transcript details from the host. Queue the follow-up with the thread title only?",
      ),
      confirmText: gt("Queue anyway"),
      onConfirm: () => {
        void enqueueFollowUp(thread, null);
      },
    });
  };

  const undoDismiss = async (thread: EnvironmentThreadShell) => {
    const outcome = await unarchive({
      environmentId: thread.environmentId,
      input: { threadId: thread.id },
    });
    if (outcome._tag === "Success") {
      refreshArchivedThreadsForEnvironment(thread.environmentId);
    } else {
      Dialog.alert(gt("Could not restore recording"), gt("The thread could not be unarchived."));
    }
  };

  const dismissRecording = async (thread: EnvironmentThreadShell) => {
    const key = `${thread.environmentId}:${thread.id}`;
    if (busyKey !== null) return;
    setBusyKey(key);
    const archived = await props.onArchiveThread(thread);
    setBusyKey(null);
    if (!archived) return;
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    props.onToast({
      message: gt("Dismissed {title}", { title: thread.title }),
      action: {
        label: gt("Undo"),
        onPress: () => {
          void undoDismiss(thread);
        },
      },
    });
  };

  // Quiet 1-line row when 0 recordings are waiting.
  if (waiting.length === 0) {
    return (
      <ListSection footer={importFailure ?? undefined}>
        <View className="min-h-11 flex-row items-center gap-2.5 px-4 py-2.5">
          {importing ? (
            <AppActivityIndicator size="small" />
          ) : (
            <SymbolView
              name="mic"
              size={15}
              tintColorClassName="accent-icon-muted"
              type="monochrome"
            />
          )}
          <Text textRole="footnote" className="min-w-0 flex-1 text-foreground-muted">
            {importing
              ? gt("Checking recordings for follow-up…")
              : gt("No recordings waiting for follow-up")}
          </Text>
        </View>
      </ListSection>
    );
  }

  return (
    <ListSection
      title={`${gt("Recordings waiting for follow-up")} (${waiting.length})`}
      trailing={importing ? <AppActivityIndicator size="small" /> : undefined}
      footer={importFailure ?? undefined}
    >
      {waiting.map(({ thread, recordingId }, index) => {
        const key = scopedThreadKey(thread.environmentId, thread.id);
        const cacheKey = `${thread.environmentId}:${recordingId}`;
        const metadata = recordingMetadata.get(cacheKey);
        const canOperate = operable.has(thread.environmentId);
        const busy = busyKey === key;
        const queued = queuedThreadKeys.has(key);
        const when = metadata?.recordedAt ?? thread.createdAt;
        return (
          <View key={key} className={index > 0 ? "border-t border-border-subtle" : undefined}>
            <ListRow
              icon="mic"
              label={metadata?.title || thread.title}
              description={formatRecordingMeta(metadata)}
              detail={relativeTime(when, props.nowMs, messages)}
              onPress={() => props.onOpenThread(thread.environmentId, thread.id)}
            />
            {canOperate ? (
              <View className="flex-row justify-end gap-2 px-4 pb-3">
                <Button
                  label={gt("Dismiss")}
                  tone="secondary"
                  size="compact"
                  disabled={busyKey !== null}
                  onPress={() => void dismissRecording(thread)}
                />
                <Button
                  label={queued ? gt("Follow-up queued") : gt("Draft follow-up")}
                  tone={queued ? "secondary" : "primary"}
                  size="compact"
                  loading={busy}
                  disabled={busyKey !== null && !busy}
                  onPress={() =>
                    queued
                      ? props.onOpenThread(thread.environmentId, thread.id)
                      : void draftFollowUp(thread, recordingId)
                  }
                />
              </View>
            ) : null}
          </View>
        );
      })}
    </ListSection>
  );
}
