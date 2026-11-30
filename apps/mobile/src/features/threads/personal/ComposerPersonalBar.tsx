import { Menu } from "../../../components/ui/Menu";
import { shouldSuggestContinue } from "@t3tools/client-runtime/personal/context-meter";
import {
  AUTO_CONTINUE_DELAY_SECONDS,
  asksBeforeOutwardAction,
  autoContinueRunKey,
  canChainAutoContinue,
  contextualQuickReplies,
  isPlainContinuation,
  latestAssistantReplyText,
  quickReplySendText,
  readAutoContinueState,
  setAutoContinueChain,
  settleAutoContinueRun,
  subscribeAutoContinue,
} from "@t3tools/client-runtime/personal/quick-replies";
import {
  dismissPromptSuggestion,
  isPromptSuggestionDismissed,
  offeredPromptSuggestion,
  promptSuggestionToAccept,
  readDismissedPromptSuggestions,
  subscribeDismissedPromptSuggestions,
} from "@t3tools/client-runtime/personal/prompt-suggestion";
import type { LinkPreviewEntry } from "@t3tools/client-runtime/personal/link-preview";
import type { EnvironmentId, ServerConfig, ThreadId } from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { useIsFocused } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { Image } from "expo-image";
import { useGT } from "gt-react-native";
import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore } from "react";
import { Pressable, ScrollView, View } from "react-native";
import Animated, { FadeInDown, FadeOut } from "react-native-reanimated";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { useAppActive } from "../../../lib/appState";
import { cn } from "../../../lib/cn";
import { tryOpenWebLink } from "../../../lib/openExternalUrl";
import { useComposerDraft } from "../../../state/use-composer-drafts";
import {
  useSelectedThreadProjection,
  useSelectedThreadVisibleTurnItems,
} from "../../../state/use-thread-detail";
import { orchestrationEnvironment } from "../../../state/orchestration";
import { useEnvironmentQuery } from "../../../state/query";
import type { useContextWindowContinue } from "./ContextRing";
import { dismissLinkPreview, useDraftLinkPreviews } from "./linkPreviewDrafts";
import { usePersonalThreadSettings } from "./useHostClientSettings";

const NO_RUNS: never[] = [];

/** A 44pt chip; tap sends it, press and hold puts it in the composer to edit first. */
function QuickReplyChip(props: {
  readonly label: string;
  readonly predicted: boolean;
  readonly disabled?: boolean;
  readonly onSend: () => void;
  readonly onEdit: () => void;
}) {
  const gt = useGT();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityActions={[{ name: "edit", label: gt("Edit suggestion") }]}
      onAccessibilityAction={(event) => {
        if (!props.disabled && event.nativeEvent.actionName === "edit") props.onEdit();
      }}
      accessibilityState={{ disabled: Boolean(props.disabled) }}
      disabled={props.disabled}
      delayLongPress={500}
      onPress={props.onSend}
      onLongPress={() => {
        void Haptics.selectionAsync();
        props.onEdit();
      }}
      className={cn(
        "min-h-11 justify-center border px-3 active:opacity-70",
        props.disabled && "opacity-50",
        props.predicted
          ? "min-w-0 flex-1 rounded-xl border-border bg-card py-1.5"
          : "rounded-full border-border bg-card",
      )}
    >
      <Text
        numberOfLines={props.predicted ? undefined : 1}
        className="font-t3-medium text-sm text-foreground"
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

/** The countdown before an automatic "go on". Cancels if the app backgrounds or screen blurs. */
function AutoContinueCountdown(props: {
  readonly text: string;
  readonly active: boolean;
  readonly disabled?: boolean;
  readonly onElapsed: () => void;
  readonly onStop: () => void;
}) {
  const gt = useGT();
  const [remaining, setRemaining] = useState(AUTO_CONTINUE_DELAY_SECONDS);
  const elapsed = useEffectEvent(props.onElapsed);
  const stop = useEffectEvent(props.onStop);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the auto-continue countdown ticks once a second while active and cancels if the screen loses focus or backgrounds
  useEffect(() => {
    if (!props.active) {
      stop();
      return;
    }
    const startedAt = Date.now();
    let ticked = false;
    let done = false;
    const timer = setInterval(() => {
      ticked = true;
      const left = AUTO_CONTINUE_DELAY_SECONDS - Math.floor((Date.now() - startedAt) / 1000);
      if (left > 0) {
        setRemaining(left);
        return;
      }
      clearInterval(timer);
      done = true;
      elapsed();
    }, 1000);
    return () => {
      clearInterval(timer);
      // A countdown that ran and went away unsent (typing, backgrounding, a new run) settles this offer.
      if (ticked && !done) stop();
    };
  }, [props.active]);
  return (
    <View className="flex-row items-center gap-2 rounded-2xl border border-focus bg-card py-1 pl-3 pr-1">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Send now: {text}", { text: props.text })}
        disabled={props.disabled}
        onPress={() => {
          void Haptics.selectionAsync();
          props.onElapsed();
        }}
        className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2.5 pr-1 active:opacity-70"
      >
        <SymbolView name="timer" size={16} tintColorClassName="accent-foreground" />
        <View className="min-w-0 flex-1">
          <Text className="font-t3-medium text-sm text-foreground">
            {gt("Continuing in {seconds} s", { seconds: remaining })}
          </Text>
          <Text numberOfLines={1} className="text-xs text-foreground-muted">
            {props.text}
          </Text>
        </View>
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Stop", {
          $context: "verb, cancels the automatic follow-up message",
        })}
        onPress={() => {
          void Haptics.selectionAsync();
          props.onStop();
        }}
        className="min-h-12 min-w-20 items-center justify-center rounded-full bg-danger px-5 active:opacity-70"
      >
        <Text className="font-t3-bold text-base text-danger-foreground">
          {gt("Stop", { $context: "verb, cancels the automatic follow-up message" })}
        </Text>
      </Pressable>
    </View>
  );
}

function LinkPreviewCard(props: {
  readonly entry: LinkPreviewEntry;
  readonly onRemove: () => void;
  readonly inCarousel: boolean;
}) {
  const gt = useGT();
  const { entry } = props;
  const preview = entry.status === "ready" ? entry.preview : null;
  const site = preview?.siteName;
  const title =
    preview?.title ??
    (entry.status === "loading" ? gt("Reading link…") : gt("No preview for this link"));
  const detail = preview
    ? preview.source === "web"
      ? preview.summary
      : [preview.source, preview.when, preview.people.join(", ")].filter(Boolean).join(" · ")
    : entry.status === "unavailable"
      ? (entry.reason ?? entry.url)
      : entry.url;
  return (
    <View
      className={cn(
        "flex-row items-center rounded-xl border border-border bg-card",
        props.inCarousel && "w-72",
      )}
    >
      <Pressable
        accessibilityRole="link"
        className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2 px-3 py-2"
        onPress={() => void tryOpenWebLink(entry.url)}
      >
        <View className="min-w-0 flex-1 gap-0.5">
          {site && site !== title ? (
            <Text numberOfLines={1} className="text-xs text-foreground-muted">
              {site}
            </Text>
          ) : null}
          <Text numberOfLines={2} className="font-t3-medium text-sm text-foreground">
            {title}
          </Text>
          {detail ? (
            <Text numberOfLines={2} className="text-xs text-foreground-muted">
              {detail}
            </Text>
          ) : null}
        </View>
        {preview?.thumbnail ? (
          <Image
            accessible={false}
            source={preview.thumbnail}
            contentFit="cover"
            style={{ width: 48, height: 48, borderRadius: 8 }}
          />
        ) : null}
      </Pressable>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Remove link preview")}
        className="size-11 items-center justify-center self-start"
        onPress={props.onRemove}
      >
        <SymbolView name="xmark" size={12} tintColorClassName="accent-foreground-muted" />
      </Pressable>
    </View>
  );
}

/**
 * What sits above the native composer for Yan's thread features: link cards for pasted links,
 * a compact context-continue banner at the configured threshold, and after a completed run with
 * an empty composer either the auto-continue countdown OR the predicted prompt + horizontal
 * quick-reply strip (never both at once).
 */
export function ComposerPersonalBar(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadKey: string;
  readonly draftKey: string | null;
  readonly shell: EnvironmentThreadShell;
  readonly serverConfig: ServerConfig | null;
  /** The composer can take a plain follow-up now: no question, approval, edit or run. */
  readonly ready: boolean;
  readonly running: boolean;
  readonly queuedRuns: number;
  readonly contextContinue: ReturnType<typeof useContextWindowContinue>;
  readonly pendingRequest: boolean;
  readonly onSend: (
    text: string,
    options?: { readonly isAutoContinue?: boolean },
  ) => Promise<boolean>;
  readonly onEdit: (text: string) => void;
}) {
  const gt = useGT();
  const appIsActive = useAppActive();
  const screenIsFocused = useIsFocused();
  const settings = usePersonalThreadSettings();
  const draft = useComposerDraft(props.draftKey);
  const projection = useSelectedThreadProjection();
  const items = useSelectedThreadVisibleTurnItems();
  const previews = useDraftLinkPreviews(props.draftKey, draft.text);
  const sendingRef = useRef(false);
  const [sending, setSending] = useState(false);
  const [dismissedContextAt, setDismissedContextAt] = useState<number | null>(null);

  const runs =
    projection?.projection.thread.id === props.threadId ? projection.projection.runs : NO_RUNS;
  const latestRun = props.shell.latestRun;
  const wantsSuggestion = settings.quickRepliesEnabled || settings.autoContinueEnabled;
  // Older servers decode the missing setting as false, so true also proves the method exists.
  const suggestionsOn = props.serverConfig?.settings.promptSuggestionsEnabled === true;
  const { data: suggestion } = useEnvironmentQuery(
    suggestionsOn && wantsSuggestion && latestRun !== null
      ? orchestrationEnvironment.v2.promptSuggestion({
          environmentId: props.environmentId,
          input: { threadId: props.threadId },
        })
      : null,
  );
  const dismissed = useSyncExternalStore(
    subscribeDismissedPromptSuggestions,
    readDismissedPromptSuggestions,
  );
  const autoContinue = useSyncExternalStore(subscribeAutoContinue, readAutoContinueState);

  const draftEmpty = draft.text.length === 0 && draft.attachments.length === 0;
  const ready =
    props.ready &&
    draftEmpty &&
    latestRun?.status === "completed" &&
    !props.running &&
    !props.pendingRequest;
  const contextContinue = props.contextContinue;
  const showContextBanner =
    draftEmpty &&
    contextContinue.supported &&
    contextContinue.reviewDisabledReason === null &&
    contextContinue.used !== null &&
    shouldSuggestContinue({
      usedPercent: contextContinue.used,
      thresholdPercent: settings.contextContinueSuggestionPercent,
      atStoppingPoint: contextContinue.disabledReason === null,
      dismissedAtPercent: dismissedContextAt,
    });

  const offered = offeredPromptSuggestion(suggestion, latestRun, runs);
  const predicted =
    ready &&
    offered !== null &&
    !isPromptSuggestionDismissed(dismissed, props.environmentId, offered.runId)
      ? offered
      : null;
  const replyText = ready ? latestAssistantReplyText(items) : null;

  const chain = autoContinue.chains.get(props.threadKey) ?? 0;
  const runKey = predicted ? autoContinueRunKey(props.environmentId, predicted.runId) : null;
  const countdownActive = appIsActive && screenIsFocused;
  const autoContinueOffer =
    settings.autoContinueEnabled &&
    countdownActive &&
    predicted !== null &&
    runKey !== null &&
    !autoContinue.settledRuns.has(runKey) &&
    isPlainContinuation(predicted.text) &&
    replyText !== null &&
    !asksBeforeOutwardAction(replyText) &&
    canChainAutoContinue(chain)
      ? { key: runKey, text: predicted.text }
      : null;
  const chips = contextualQuickReplies({
    lastAssistantText: replyText,
    threadState: {
      running: props.running,
      queuedRuns: props.queuedRuns,
      backgroundTasks: props.shell.pendingBackgroundTasks.length,
      pendingRequest: props.pendingRequest,
    },
    predicted: predicted?.text ?? null,
    fallback: settings.quickRepliesFallback,
  });

  const settleOffer = () => {
    if (predicted) settleAutoContinueRun(autoContinueRunKey(props.environmentId, predicted.runId));
  };
  const sendChip = (label: string) => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setSending(true);
    settleOffer();
    void Haptics.selectionAsync();
    const finish = () => {
      sendingRef.current = false;
      setSending(false);
    };
    void props.onSend(quickReplySendText(label)).then(finish, finish);
  };
  const editChip = (label: string) => {
    settleOffer();
    const accepted = promptSuggestionToAccept(quickReplySendText(label), draft.text);
    if (accepted !== null) props.onEdit(accepted);
  };
  const fireAutoContinue = (key: string, text: string) => {
    if (sendingRef.current || autoContinueOffer?.key !== key || !countdownActive) return;
    sendingRef.current = true;
    setSending(true);
    settleAutoContinueRun(key);
    const finish = (sent: boolean) => {
      sendingRef.current = false;
      setSending(false);
      if (sent) setAutoContinueChain(props.threadKey, chain + 1);
    };
    void props.onSend(text, { isAutoContinue: true }).then(
      (sent) => finish(sent),
      () => finish(false),
    );
  };

  // Never show the duplicate predicted chip / quick replies while the countdown is active.
  const showChips =
    autoContinueOffer === null && settings.quickRepliesEnabled && ready && chips.length > 0;
  const predictionLabel = predicted?.text.trim();
  const hasPredictionChip = predictionLabel !== undefined && chips[0] === predictionLabel;
  const quickReplyChips = hasPredictionChip ? chips.slice(1) : chips;
  if (previews.length === 0 && !showContextBanner && autoContinueOffer === null && !showChips) {
    return null;
  }
  return (
    <View className="gap-1.5 pb-1.5">
      {previews.length > 0 && props.draftKey !== null ? (
        <Animated.View entering={FadeInDown.duration(160)} exiting={FadeOut.duration(100)}>
          {previews.length === 1 ? (
            <LinkPreviewCard
              entry={previews[0]!}
              inCarousel={false}
              onRemove={() => dismissLinkPreview(props.draftKey!, previews[0]!.url)}
            />
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              <View className="flex-row gap-2">
                {previews.map((entry) => (
                  <LinkPreviewCard
                    key={entry.url}
                    entry={entry}
                    inCarousel
                    onRemove={() => dismissLinkPreview(props.draftKey!, entry.url)}
                  />
                ))}
              </View>
            </ScrollView>
          )}
        </Animated.View>
      ) : null}
      {showContextBanner && contextContinue.used !== null ? (
        <Animated.View
          entering={FadeInDown.duration(160)}
          exiting={FadeOut.duration(100)}
          className="min-h-11 flex-row items-center rounded-2xl border border-border bg-card pl-3 pr-1"
        >
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("{used}% context · Continue in new thread", {
              used: contextContinue.used,
            })}
            disabled={contextContinue.continuing}
            onPress={() => void contextContinue.onContinue()}
            className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2 active:opacity-70"
          >
            {contextContinue.continuing ? (
              <AppActivityIndicator size="small" />
            ) : (
              <SymbolView
                name="plus.bubble"
                size={14}
                tintColorClassName="accent-foreground-secondary"
              />
            )}
            <Text
              numberOfLines={1}
              className="min-w-0 flex-1 font-t3-medium text-xs text-foreground"
            >
              {contextContinue.continuing
                ? gt("Continuing in new thread…")
                : gt("{used}% context · Continue in new thread", {
                    used: contextContinue.used,
                  })}
            </Text>
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Dismiss")}
            disabled={contextContinue.continuing}
            className="size-11 items-center justify-center"
            onPress={() => {
              void Haptics.selectionAsync();
              setDismissedContextAt(contextContinue.used);
            }}
          >
            <SymbolView name="xmark" size={12} tintColorClassName="accent-foreground-muted" />
          </Pressable>
        </Animated.View>
      ) : null}
      {autoContinueOffer !== null ? (
        <Animated.View entering={FadeInDown.duration(160)} exiting={FadeOut.duration(100)}>
          <AutoContinueCountdown
            key={autoContinueOffer.key}
            text={autoContinueOffer.text}
            active={countdownActive}
            disabled={sending}
            onElapsed={() => fireAutoContinue(autoContinueOffer.key, autoContinueOffer.text)}
            onStop={() => settleAutoContinueRun(autoContinueOffer.key)}
          />
        </Animated.View>
      ) : null}
      {showChips ? (
        <Animated.View
          entering={FadeInDown.duration(160)}
          exiting={FadeOut.duration(100)}
          accessibilityRole="toolbar"
          accessibilityLabel={gt("Quick replies")}
          className="gap-2"
        >
          {predicted !== null && hasPredictionChip ? (
            <View className="w-full flex-row items-center gap-1">
              <QuickReplyChip
                label={predictionLabel}
                predicted
                disabled={sending}
                onSend={() => sendChip(predictionLabel)}
                onEdit={() => editChip(predictionLabel)}
              />
              <Menu
                accessibilityRole="button"
                accessibilityLabel={gt("Suggestion actions")}
                actions={[
                  {
                    id: "edit",
                    title: gt("Edit suggestion"),
                    image: "pencil",
                    attributes: { disabled: sending },
                  },
                  {
                    id: "dismiss",
                    title: gt("Dismiss suggestion"),
                    image: "xmark",
                    attributes: { disabled: sending },
                  },
                ]}
                onPressAction={({ nativeEvent }) => {
                  if (sending) return;
                  void Haptics.selectionAsync();
                  if (nativeEvent.event === "edit") editChip(predictionLabel);
                  if (nativeEvent.event === "dismiss") {
                    settleOffer();
                    dismissPromptSuggestion(props.environmentId, predicted.runId);
                  }
                }}
              >
                <View accessibilityElementsHidden className="size-11 items-center justify-center">
                  <SymbolView
                    name="ellipsis"
                    size={16}
                    tintColorClassName="accent-foreground-muted"
                  />
                </View>
              </Menu>
            </View>
          ) : null}
          {quickReplyChips.length > 0 ? (
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={{ alignItems: "center", gap: 8 }}
            >
              {quickReplyChips.map((chip) => (
                <QuickReplyChip
                  key={chip}
                  label={chip}
                  predicted={false}
                  disabled={sending}
                  onSend={() => sendChip(chip)}
                  onEdit={() => editChip(chip)}
                />
              ))}
            </ScrollView>
          ) : null}
        </Animated.View>
      ) : null}
    </View>
  );
}
