import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  fillRecordingFollowUpPrompt,
  type EnvironmentId,
  type Recording,
  type ThreadId,
} from "@t3tools/contracts";
import { useNavigation } from "@react-navigation/native";
import * as Haptics from "../../../lib/appHaptics";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useEffectEvent, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { Button } from "../../../components/ui/Button";
import * as Dialog from "../../../components/ui/Dialog";
import { serverEnvironment } from "../../../state/server";
import { threadEnvironment } from "../../../state/threads";
import { useAtomCommand } from "../../../state/use-atom-command";

type RecordingLoad =
  | { readonly phase: "idle" }
  | { readonly phase: "loading" }
  | { readonly phase: "loaded"; readonly recording: Recording }
  | { readonly phase: "failed"; readonly message: string };

/**
 * The recording a `recording:<id>` thread was opened for (a call, a Remi recording or a voice
 * memo). Before the first message it offers Draft follow-up, which posts the follow-up prompt as
 * the user's message, or Dismiss, which archives the thread; afterwards it is one line with the
 * transcript behind a toggle. The transcript comes from the host's recordings command.
 */
export function RecordingThreadCard(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly recordingId: string;
  readonly threadTitle: string;
  readonly started: boolean;
  readonly canOperate: boolean;
  readonly followUpPrompt: string;
  readonly onDraftFollowUp: (prompt: string) => Promise<boolean>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const getRecording = useAtomCommand(serverEnvironment.getRecording, {
    label: "read recording",
    reportFailure: false,
  });
  const archive = useAtomCommand(threadEnvironment.archive, { reportFailure: false });
  const loadsOnOpen = !props.started && props.canOperate;
  const [load, setLoad] = useState<RecordingLoad>(
    loadsOnOpen ? { phase: "loading" } : { phase: "idle" },
  );
  const [transcriptOpen, setTranscriptOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [dismissing, setDismissing] = useState(false);

  // Resolves to the card's next load state, or null when the connection dropped mid-read.
  const fetchRecording = async (): Promise<RecordingLoad | null> => {
    const result = await getRecording({
      environmentId: props.environmentId,
      input: { id: props.recordingId },
    });
    if (isAtomCommandInterrupted(result)) return null;
    return result._tag === "Success"
      ? { phase: "loaded", recording: result.value }
      : {
          phase: "failed",
          message:
            errorDisplayMessage(squashAtomCommandFailure(result), messages) ??
            gt("The recording could not be read."),
        };
  };
  const fetchOnOpen = useEffectEvent(fetchRecording);
  const readAgain = () => {
    setLoad({ phase: "loading" });
    void fetchRecording().then((next) => {
      if (next !== null) setLoad(next);
    });
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an unstarted recording thread reads its recording from the host's command once when it opens
  useEffect(() => {
    if (!loadsOnOpen) return;
    let cancelled = false;
    void fetchOnOpen().then((next) => {
      if (!cancelled && next !== null) setLoad(next);
    });
    return () => {
      cancelled = true;
    };
  }, [loadsOnOpen]);

  const toggleTranscript = () => {
    const next = !transcriptOpen;
    setTranscriptOpen(next);
    if (next && (load.phase === "idle" || load.phase === "failed")) readAgain();
  };

  const draftFollowUp = async () => {
    if (load.phase !== "loaded" || sending || dismissing) return;
    const { recording } = load;
    const prompt = fillRecordingFollowUpPrompt(props.followUpPrompt, {
      title: recording.title || props.threadTitle,
      recordedAt: recording.recordedAt || gt("unknown"),
      source: recording.source || gt("recording"),
      people: recording.people,
      transcriptPath: recording.transcriptPath,
    });
    setSending(true);
    const sent = await props.onDraftFollowUp(prompt);
    setSending(false);
    if (!sent) Dialog.alert(gt("Could not send to the agent"), gt("Please try again."));
  };

  const performDismiss = async () => {
    if (dismissing || sending) return;
    setDismissing(true);
    const result = await archive({
      environmentId: props.environmentId,
      input: { threadId: props.threadId },
    });
    setDismissing(false);
    if (result._tag !== "Success") {
      if (!isAtomCommandInterrupted(result)) {
        Dialog.alert(
          gt("Could not dismiss recording"),
          errorDisplayMessage(squashAtomCommandFailure(result), messages) ??
            gt("Please try again."),
        );
      }
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    if (navigation.canGoBack()) navigation.goBack();
  };

  const confirmDismiss = () => {
    if (dismissing || sending) return;
    void Haptics.selectionAsync();
    Dialog.confirm({
      title: gt("Dismiss recording?"),
      message: gt("This archives the recording thread."),
      confirmText: gt("Dismiss"),
      destructive: true,
      onConfirm: () => void performDismiss(),
    });
  };

  const transcript =
    load.phase === "loading" ? (
      <View className="flex-row items-center gap-2">
        <AppActivityIndicator size="small" />
        <Text className="text-xs text-foreground-muted">{gt("Reading the recording…")}</Text>
      </View>
    ) : load.phase === "failed" ? (
      <View className="flex-row items-center justify-between gap-2">
        <Text accessibilityRole="alert" className="min-w-0 flex-1 text-xs text-danger-foreground">
          {load.message}
        </Text>
        <Button
          label={gt("Retry")}
          tone="secondary"
          icon="arrow.clockwise"
          onPress={() => {
            void Haptics.selectionAsync();
            readAgain();
          }}
        />
      </View>
    ) : load.phase === "loaded" ? (
      <ScrollView className="max-h-72 rounded-xl bg-subtle p-3" nestedScrollEnabled>
        <Text selectable className="text-xs text-foreground">
          {load.recording.transcript.trim() === ""
            ? gt("The transcript is empty.")
            : load.recording.transcript}
        </Text>
      </ScrollView>
    ) : null;

  const transcriptToggle = (label: string) => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ expanded: transcriptOpen }}
      className="min-h-11 flex-row items-center gap-1 px-2"
      onPress={toggleTranscript}
    >
      <SymbolView
        name={transcriptOpen ? "chevron.down" : "chevron.right"}
        size={11}
        tintColorClassName="accent-foreground-muted"
      />
      <Text className="font-t3-medium text-xs text-foreground-muted">{label}</Text>
    </Pressable>
  );

  if (props.started) {
    return (
      <View className="mb-3 gap-2 rounded-2xl border border-border bg-card px-3 py-1">
        <View className="flex-row items-center gap-2">
          <SymbolView name="mic" size={13} tintColorClassName="accent-foreground-muted" />
          <Text numberOfLines={1} className="min-w-0 flex-1 text-sm text-foreground-muted">
            {gt("Recording: {title}", { title: props.threadTitle })}
          </Text>
          {props.canOperate ? transcriptToggle(gt("Transcript")) : null}
        </View>
        {transcriptOpen ? <View className="pb-2">{transcript}</View> : null}
      </View>
    );
  }

  const recording = load.phase === "loaded" ? load.recording : null;
  const recordedAt = recording ? Date.parse(recording.recordedAt) : Number.NaN;
  const details = recording
    ? [
        Number.isNaN(recordedAt) ? recording.recordedAt : new Date(recordedAt).toLocaleString(),
        recording.source,
        recording.people.length > 0 ? recording.people.join(", ") : null,
      ].filter((part) => part !== null)
    : [];

  return (
    <View className="mb-3 gap-3 rounded-2xl border border-border bg-card p-4">
      <View className="flex-row items-start gap-2">
        <SymbolView name="mic" size={15} tintColorClassName="accent-foreground-muted" />
        <View className="min-w-0 flex-1 gap-1">
          <Text className="font-t3-medium text-sm text-foreground">
            {recording?.title ?? props.threadTitle}
          </Text>
          {details.length > 0 ? (
            <Text className="text-xs text-foreground-muted">{details.join(" · ")}</Text>
          ) : null}
          {recording?.preview && !transcriptOpen ? (
            <Text numberOfLines={2} className="text-xs text-foreground-muted">
              {recording.preview}
            </Text>
          ) : null}
        </View>
      </View>
      {load.phase === "loading" || load.phase === "failed" || transcriptOpen ? transcript : null}
      <View className="flex-row flex-wrap items-center gap-2">
        {load.phase === "loaded"
          ? transcriptToggle(transcriptOpen ? gt("Hide transcript") : gt("Show transcript"))
          : null}
        {props.canOperate ? (
          <View className="ml-auto flex-row items-center gap-2">
            <Button
              label={gt("Dismiss")}
              tone="text"
              loading={dismissing}
              disabled={sending || dismissing}
              onPress={confirmDismiss}
            />
            <Button
              label={gt("Draft follow-up")}
              tone="primary"
              loading={sending}
              disabled={load.phase !== "loaded" || sending || dismissing}
              onPress={() => void draftFollowUp()}
            />
          </View>
        ) : null}
      </View>
    </View>
  );
}
