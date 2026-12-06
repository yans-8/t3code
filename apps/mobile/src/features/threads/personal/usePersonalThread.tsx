import { ContinuationStatus } from "./ContinuationStatus";
import { RegistryContext } from "@effect/atom-react";
import { deriveReopenHandoff } from "@t3tools/client-runtime/personal/reopen-handoff";
import { setAutoContinueChain } from "@t3tools/client-runtime/personal/quick-replies";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  AuthOrchestrationOperateScope,
  type EnvironmentId,
  type MessageId,
  type ServerConfig,
} from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useContext, useState, type ReactNode } from "react";

import { ScrollView } from "react-native";
import { Sheet } from "../../../components/ui/Sheet";
import { RequestControls } from "../../personal/session/SessionRequests";
import * as Dialog from "../../../components/ui/Dialog";
import type { ThreadFeedEntry } from "../../../lib/threadActivity";
import { readEnvironmentScope } from "../../../state/session";
import {
  captureComposerDraftInsertion,
  insertComposerDraftText,
} from "../../../state/use-composer-drafts";
import { threadHasUnseenCompletion } from "../threadListV2";
import { ComposerPersonalBar } from "./ComposerPersonalBar";
import { ContextRing, ContinuationContext } from "./ContextRing";
import { requestLinkPreviews } from "./linkPreviewStore";
import { MessageActionSheet } from "./MessageActionSheet";
import type { MessageActionTarget, PersonalThreadActions } from "./PersonalThreadContext";
import { readingKeyFor } from "./readingKey";
import {
  readAloud as readReplyAloud,
  stopReading,
  toggleReadAloud,
  useReadingKey,
} from "./readAloudPlayer";
import { ReadingStopButton } from "./ReadingStopButton";
import { ThreadReopenCard } from "./ThreadReopenCard";
import { usePersonalThreadSettings } from "./useHostClientSettings";
import { markdownSpeechText } from "@t3tools/client-runtime/personal/read-aloud";
import type { VoiceConversationReply } from "../../voice-input/useVoiceConversation";
import { spokenReplyText } from "../../voice-input/voiceConversation";

// The phone's voice taking over is said once per app run, as the desktop app does.
const fallbackWarned = { current: false };

/**
 * Yan's thread features for one open thread: what the feed, the composer and the screen overlay
 * render, built from the thread screen's own state. Nothing here polls; the auto-continue
 * countdown is the one timer, and only while it shows.
 */
export function usePersonalThread(input: {
  readonly environmentId: EnvironmentId;
  readonly shell: EnvironmentThreadShell;
  readonly threadKey: string;
  readonly serverConfig: ServerConfig | null;
  readonly canOperate: boolean;
  readonly draft: boolean;
  readonly feed: ReadonlyArray<ThreadFeedEntry>;
  readonly composerDraftKey: string | null;
  readonly busy: boolean;
  readonly queuedRuns: number;
  readonly approvals: number;
  readonly questions: number;
  readonly waiting: { readonly title: string; readonly requestId: string } | null;
  readonly onOpenDone: (messageId: MessageId) => void;
  readonly onOpenQueue: () => void;
  readonly editingQueuedRun: boolean;
  readonly keyboardVisible: boolean;
  /** The keyboard leaves room only for the conversation and composer. */
  readonly shortTyping: boolean;
  readonly sendCommand: (text: string) => Promise<MessageId | null>;
  readonly setDraftText: (text: string) => void;
  readonly focusComposer: (cursor: number) => void;
}) {
  const gt = useGT();
  const registry = useContext(RegistryContext);
  const settings = usePersonalThreadSettings();
  const readingKey = useReadingKey();
  const [actionTarget, setActionTarget] = useState<MessageActionTarget | null>(null);
  // Read once as the thread opens, before this visit's watermark lands, as on the desktop.
  const [reopenRunId] = useState(() =>
    threadHasUnseenCompletion(input.shell) ? (input.shell.latestRun?.runId ?? null) : null,
  );
  const [readingRequest, setReadingRequest] = useState<{
    readonly title: string;
    readonly requestId: string;
  } | null>(null);
  const [reopenDismissed, setReopenDismissed] = useState(false);
  const canOperate = input.canOperate && !input.draft;

  const send = async (text: string, options?: { readonly isAutoContinue?: boolean }) => {
    const sent = (await input.sendCommand(text)) !== null;
    if (sent) {
      setReopenDismissed(true);
      if (!options?.isAutoContinue) setAutoContinueChain(input.threadKey, 0);
    }
    return sent;
  };
  const actions: PersonalThreadActions = {
    environmentId: input.environmentId,
    threadId: input.shell.id,
    threadKey: input.threadKey,
    canOperate,
    send: (text) => send(text),
    quoteIntoComposer: (quote) => {
      if (input.composerDraftKey === null) return;
      const target = captureComposerDraftInsertion(input.composerDraftKey);
      const needsLeadingBreak =
        target.start > 0 && !target.text.slice(0, target.start).endsWith("\n");
      const insertion = needsLeadingBreak ? `\n${quote}` : quote;
      insertComposerDraftText(input.composerDraftKey, insertion, target);
      input.focusComposer(target.start + insertion.length);
    },
    openMessageActions: setActionTarget,
  };

  const config = input.serverConfig;
  const withCommand =
    config?.environment.capabilities.voiceReading === true &&
    config.settings.voiceReadingCommand !== "" &&
    readEnvironmentScope(input.environmentId, AuthOrchestrationOperateScope);
  const readAloud = (target: MessageActionTarget) =>
    toggleReadAloud({
      key: readingKeyFor(input.threadKey, target.messageId),
      markdown: target.text,
      environmentId: input.environmentId,
      registry,
      withCommand,
      speed: settings.voiceReadingSpeed,
      onFallback: (reason) => {
        if (fallbackWarned.current) return;
        fallbackWarned.current = true;
        Dialog.alert(
          gt("Reading with the phone's voice"),
          reason ?? gt("The reading voice command did not return audio."),
        );
      },
    });

  const messages = input.feed.flatMap((entry) => (entry.type === "message" ? [entry.message] : []));
  const latestAssistant = messages.findLast(
    (message) => message.role === "assistant" && !message.streaming,
  );
  const contextContinue = useContext(ContinuationContext);

  // Hands-free voice conversation: the composer's loop reads the newest finished reply aloud.
  const voiceReply: VoiceConversationReply = {
    latestId: latestAssistant?.id ?? null,
    latestText: latestAssistant?.text ?? null,
    speak: (onEnd) => {
      if (!latestAssistant) {
        onEnd();
        return;
      }
      readReplyAloud({
        key: readingKeyFor(input.threadKey, latestAssistant.id),
        markdown: latestAssistant.text,
        spokenText: spokenReplyText(
          markdownSpeechText(latestAssistant.text),
          gt("The full reply is in the thread."),
        ),
        environmentId: input.environmentId,
        registry,
        withCommand,
        speed: settings.voiceReadingSpeed,
        onEnd,
      });
    },
    stopSpeaking: () => {
      stopReading();
    },
  };

  const reopenShows =
    reopenRunId !== null && !reopenDismissed && input.shell.latestRun?.runId === reopenRunId;
  const feedFooter: ReactNode =
    reopenShows && !input.shortTyping ? (
      <ThreadReopenCard
        handoff={deriveReopenHandoff({
          latestAssistantText: latestAssistant?.text ?? null,
          approvals: input.approvals,
          questions: input.questions,
          queued: input.queuedRuns,
          runActive: input.busy,
          backgroundTasks: input.shell.pendingBackgroundTasks,
        })}
        waitingTitle={input.waiting?.title ?? null}
        {...(latestAssistant && { onDone: () => input.onOpenDone(latestAssistant.id) })}
        onWaiting={input.waiting ? () => setReadingRequest(input.waiting) : input.onOpenQueue}
        onDismiss={() => setReopenDismissed(true)}
      />
    ) : null;

  const composerTop: ReactNode =
    input.draft || !contextContinue ? null : (
      <ComposerPersonalBar
        environmentId={input.environmentId}
        threadId={input.shell.id}
        threadKey={input.threadKey}
        draftKey={input.composerDraftKey}
        shell={input.shell}
        serverConfig={config}
        ready={canOperate && !input.editingQueuedRun}
        running={input.busy}
        queuedRuns={input.queuedRuns}
        contextContinue={contextContinue}
        compactSuggestions={input.keyboardVisible}
        hideSuggestions={input.shortTyping}
        pendingRequest={input.approvals > 0 || input.questions > 0}
        onSend={send}
        onEdit={(text) => {
          input.setDraftText(text);
          input.focusComposer(text.length);
        }}
      />
    );

  const sendAccessory: ReactNode =
    input.draft || !contextContinue ? null : <ContextRing continuation={contextContinue} />;

  const onPastedText = (pastedText: string, draftBefore: string) => {
    if (
      input.composerDraftKey === null ||
      config?.environment.capabilities.linkPreview !== true ||
      config.settings.linkPreviewCommand === "" ||
      !readEnvironmentScope(input.environmentId, AuthOrchestrationOperateScope)
    ) {
      return;
    }
    requestLinkPreviews({
      registry,
      draftKey: input.composerDraftKey,
      environmentId: input.environmentId,
      pastedText,
      prompt: draftBefore,
    });
  };

  const readingPlayer: ReactNode = <ReadingStopButton />;

  const overlay = (_top: number): ReactNode =>
    readingRequest ? (
      <Sheet title={readingRequest.title} onClose={() => setReadingRequest(null)}>
        <ScrollView
          contentInsetAdjustmentBehavior="automatic"
          className="flex-1 px-3"
          keyboardShouldPersistTaps="handled"
        >
          <RequestControls shell={input.shell} requestId={readingRequest.requestId} />
        </ScrollView>
      </Sheet>
    ) : actionTarget !== null ? (
      <MessageActionSheet
        target={actionTarget}
        thread={actions}
        reading={readingKey === readingKeyFor(input.threadKey, actionTarget.messageId)}
        onReadAloud={readAloud}
        onClose={() => setActionTarget(null)}
      />
    ) : null;

  return {
    actions,
    feedFooter,
    composerTop: (
      <>
        <ContinuationStatus environmentId={input.environmentId} target={input.shell.id} />
        {composerTop}
      </>
    ),
    readingPlayer,
    voiceReply,
    sendAccessory,
    onPastedText,
    overlay,
    /** A message the user sent themselves starts a new auto-continue chain and dismisses reopen. */
    onUserSent: () => {
      setReopenDismissed(true);
      setAutoContinueChain(input.threadKey, 0);
    },
  };
}
