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
} from "@t3tools/contracts";
import { useAtomValue } from "@effect/atom-react";
import { useFocusEffect } from "@react-navigation/native";
import { msg, useGT, useMessages } from "gt-react-native";
import { useCallback, useMemo, useState } from "react";
import { View } from "react-native";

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
import { readConnectedServerConfigs } from "../personalSettings";
import { claimRecordingsImport, recordingsAwaitingFollowUp } from "./today.logic";

/** Last import per host and recordings setting, for the whole app session. */
const lastImportAt = new Map<string, number>();

/**
 * Asks each host with recordings set up to open threads for new calls when Today comes into
 * view, at most once per ten minutes per host. One small database read there; no model calls.
 */
function useImportRecordingsOnFocus(onFailure: (message: string) => void) {
  useFocusEffect(
    useCallback(() => {
      const nowMs = Date.now();
      for (const { environmentId, label, config } of readConnectedServerConfigs()) {
        const { recordingsCommand, recordingsProject } = config.settings;
        if (config.environment.capabilities.recordings !== true) continue;
        if (recordingsCommand === "" || recordingsProject === "") continue;
        if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)) continue;
        const key = `${environmentId}\n${recordingsCommand}\n${recordingsProject}`;
        if (!claimRecordingsImport(lastImportAt, key, nowMs)) continue;
        void runAtomCommand(
          appAtomRegistry,
          serverEnvironment.importRecordings,
          { environmentId, input: {} },
          { reportFailure: false },
        ).then((result) => {
          if (result._tag === "Success" || isAtomCommandInterrupted(result)) return;
          onFailure(
            `${label}: ${
              thrownErrorMessage(squashAtomCommandFailure(result), m) ??
              m(msg("The recordings command failed."))
            }`,
          );
        });
      }
    }, [onFailure]),
  );
}

/** Calls imported as threads that still wait for a follow-up draft or a dismissal. */
export function TodayRecordingsSection(props: {
  readonly threads: ReadonlyArray<EnvironmentThreadShell>;
  readonly nowMs: number;
  readonly onOpenThread: (environmentId: string, threadId: string) => void;
  readonly onArchiveThread: (thread: EnvironmentThreadShell) => Promise<boolean>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const [importFailure, setImportFailure] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);
  useImportRecordingsOnFocus(setImportFailure);
  const waiting = recordingsAwaitingFollowUp(props.threads);
  const connectedIds = useAtomValue(connectedEnvironmentIdsAtom);
  const scopedEnvironments = useMemo(
    () => connectedIds.map((environmentId) => ({ environmentId })),
    [connectedIds],
  );
  const operable = useEnvironmentsWithScope(scopedEnvironments, AuthOrchestrationOperateScope);

  const draftFollowUp = async (thread: EnvironmentThreadShell, recordingId: string) => {
    const key = `${thread.environmentId}:${thread.id}`;
    setBusyKey(key);
    const read = await runAtomCommand(
      appAtomRegistry,
      serverEnvironment.getRecording,
      { environmentId: thread.environmentId, input: { id: recordingId } },
      { reportFailure: false },
    );
    // Without the recording the prompt still names the thread; the agent reads the transcript.
    const recording = read._tag === "Success" ? read.value : null;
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

  return (
    <ListSection
      title={`${gt("Recordings waiting for a follow-up")} (${waiting.length})`}
      footer={importFailure ?? undefined}
    >
      {waiting.length === 0 ? (
        <View className="min-h-11 justify-center px-4 py-3">
          <Text textRole="footnote" className="text-foreground-muted">
            {gt("No recordings are waiting")}
          </Text>
        </View>
      ) : (
        waiting.map(({ thread, recordingId }, index) => {
          const key = `${thread.environmentId}:${thread.id}`;
          const canOperate = operable.has(thread.environmentId);
          const busy = busyKey === key;
          return (
            <View key={key} className={index > 0 ? "border-t border-border-subtle" : undefined}>
              <ListRow
                icon="mic"
                label={thread.title}
                detail={relativeTime(thread.createdAt, props.nowMs, messages)}
                onPress={() => props.onOpenThread(thread.environmentId, thread.id)}
              />
              {canOperate ? (
                <View className="flex-row justify-end gap-2 px-4 pb-3">
                  <Button
                    label={gt("Dismiss")}
                    tone="secondary"
                    disabled={busy}
                    onPress={() => void props.onArchiveThread(thread)}
                  />
                  <Button
                    label={gt("Draft follow-up")}
                    loading={busy}
                    disabled={busyKey !== null && !busy}
                    onPress={() => void draftFollowUp(thread, recordingId)}
                  />
                </View>
              ) : null}
            </View>
          );
        })
      )}
    </ListSection>
  );
}
