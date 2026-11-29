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
import * as Haptics from "expo-haptics";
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
import { relativeTime } from "../../../lib/time";
import { uuidv4 } from "../../../lib/uuid";
import { appAtomRegistry } from "../../../state/atom-registry";
import { connectedEnvironmentIdsAtom } from "../../../state/presentation";
import { environmentServerConfigsAtom, serverEnvironment } from "../../../state/server";
import { readEnvironmentScope, useEnvironmentsWithScope } from "../../../state/session";
import { enqueueThreadOutboxMessage } from "../../../state/thread-outbox";
import { threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";
import { refreshArchivedThreadsForEnvironment } from "../../archive/useArchivedThreadSnapshots";
import { readConnectedServerConfigs } from "../personalSettings";
import {
  claimRecordingsImport,
  recordingsAwaitingFollowUp,
  releaseRecordingsImport,
  type TodayToast,
} from "./today.logic";

/** Last import per host and recordings setting, for the whole app session. */
const lastImportAt = new Map<string, number>();

/** Cached recording metadata fetched for waiting follow-up rows. */
const recordingMetadataCache = new Map<string, Recording | null>();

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
  const [metadataVersion, setMetadataVersion] = useState(0);
  const inFlightMetadata = useRef(new Set<string>());
  const unarchive = useAtomCommand(threadEnvironment.unarchive, { reportFailure: false });
  const waiting = recordingsAwaitingFollowUp(props.threads);
  const connectedIds = useAtomValue(connectedEnvironmentIdsAtom);
  const scopedEnvironments = useMemo(
    () => connectedIds.map((environmentId) => ({ environmentId })),
    [connectedIds],
  );
  const operable = useEnvironmentsWithScope(scopedEnvironments, AuthOrchestrationOperateScope);

  const runImport = useCallback(async (force: boolean) => {
    const nowMs = Date.now();
    const tasks: Array<Promise<string | null>> = [];
    for (const { environmentId, label, config } of readConnectedServerConfigs()) {
      const { recordingsCommand, recordingsProject } = config.settings;
      if (config.environment.capabilities.recordings !== true) continue;
      if (recordingsCommand === "" || recordingsProject === "") continue;
      if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) continue;
      const key = `${environmentId}\n${recordingsCommand}\n${recordingsProject}`;
      if (!claimRecordingsImport(lastImportAt, key, nowMs, force)) continue;
      tasks.push(
        runAtomCommand(
          appAtomRegistry,
          serverEnvironment.importRecordings,
          { environmentId, input: {} },
          { reportFailure: false },
        ).then((result) => {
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
    if (tasks.length === 0) return;
    setImporting(true);
    const errors = (await Promise.all(tasks)).filter((error): error is string => error !== null);
    setImporting(false);
    setImportFailure(errors.length > 0 ? errors.join("\n") : null);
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
      if (recordingMetadataCache.has(cacheKey) || inFlightMetadata.current.has(cacheKey)) continue;
      if (!readEnvironmentScope(thread.environmentId, AuthOrchestrationOperateScope)) continue;
      inFlightMetadata.current.add(cacheKey);
      void runAtomCommand(
        appAtomRegistry,
        serverEnvironment.getRecording,
        { environmentId: thread.environmentId, input: { id: recordingId } },
        { reportFailure: false },
      ).then((result) => {
        inFlightMetadata.current.delete(cacheKey);
        if (result._tag === "Success") {
          recordingMetadataCache.set(cacheKey, result.value);
          if (active) setMetadataVersion((version) => version + 1);
        }
      });
    }
    return () => {
      active = false;
    };
  }, [waiting]);

  const enqueueFollowUp = async (thread: EnvironmentThreadShell, recording: Recording | null) => {
    const key = `${thread.environmentId}:${thread.id}`;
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
    const key = `${thread.environmentId}:${thread.id}`;
    const cacheKey = `${thread.environmentId}:${recordingId}`;
    const cached = recordingMetadataCache.get(cacheKey);
    if (cached !== undefined && cached !== null) {
      await enqueueFollowUp(thread, cached);
      return;
    }
    setBusyKey(key);
    const read = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.getRecording,
      { environmentId: thread.environmentId, input: { id: recordingId } },
      { reportFailure: false },
    );
    if (read._tag === "Success" && read.value !== null) {
      recordingMetadataCache.set(cacheKey, read.value);
      setMetadataVersion((version) => version + 1);
      await enqueueFollowUp(thread, read.value);
      return;
    }
    setBusyKey(null);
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

  // Keep metadataVersion referenced so React re-renders enriched rows when metadata arrives.
  void metadataVersion;

  return (
    <ListSection
      title={`${gt("Recordings waiting for follow-up")} (${waiting.length})`}
      trailing={importing ? <AppActivityIndicator size="small" /> : undefined}
      footer={importFailure ?? undefined}
    >
      {waiting.map(({ thread, recordingId }, index) => {
        const key = `${thread.environmentId}:${thread.id}`;
        const cacheKey = `${thread.environmentId}:${recordingId}`;
        const metadata = recordingMetadataCache.get(cacheKey);
        const canOperate = operable.has(thread.environmentId);
        const busy = busyKey === key;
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
                  label={gt("Draft follow-up")}
                  tone="primary"
                  size="compact"
                  loading={busy}
                  disabled={busyKey !== null && !busy}
                  onPress={() => void draftFollowUp(thread, recordingId)}
                />
              </View>
            ) : null}
          </View>
        );
      })}
    </ListSection>
  );
}
