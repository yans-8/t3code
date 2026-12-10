import { useAtomValue } from "@effect/atom-react";
import { DirectEmailSendResult, type EnvironmentId } from "@t3tools/contracts";
import { directEmailEnvelope } from "@t3tools/shared/superhumanReceipt";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import { mcpAppEnvironment } from "../../../state/mcpApps";
import { useAtomCommand } from "../../../state/use-atom-command";
import { diffWordsWithSpace } from "diff";
import { formatEmailReceiptTime } from "@t3tools/client-runtime/personal/email-send-outcome";
import {
  approveAction,
  approveAllAction,
  editAction,
  emailBodyParts,
  emailCardKey,
  isAtlasDraft,
  isEasternQuietHours,
  pendingAtlasDrafts,
  skipAction,
  type AtlasEmailDraft,
  type EmailBodyPart,
  type EmailCardAction,
  type EmailDraft,
} from "@t3tools/client-runtime/personal/email-cards";
import { useIsFocused } from "@react-navigation/native";
import * as Haptics from "../../../lib/appHaptics";
import { useGT, plural, part } from "gt-react-native";
import { useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { Linking, Pressable, ScrollView, useWindowDimensions, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { AppText as Text, AppTextInput as TextInput } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import * as Dialog from "../../../components/ui/Dialog";
import { Sheet } from "../../../components/ui/Sheet";
import { cn } from "../../../lib/cn";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import {
  updateEmailCardStates,
  useEmailCardStates,
  useStoredValue,
  writeDeviceMark,
} from "./deviceMarks";
import { recordEmailHold } from "../../personal/email-review-holds";
import { environmentConnectedAtom } from "../../../state/use-remote-environment-registry";
import { useEmailSendEvidence } from "./EmailSendEvidence";
import { usePersonalThreadActions } from "./PersonalThreadContext";

const QUIET_HOURS_REFRESH_MS = 60_000;
const isDirectResult = Schema.is(DirectEmailSendResult);
const decodeDirectResult = (raw: unknown) => (isDirectResult(raw) ? raw : null);

const plainBody = (parts: ReadonlyArray<EmailBodyPart>) => parts.map(({ text }) => text).join("");

/** Cuts `current` text [start, start + length) into runs that keep each part's bold flag. */
function boldRuns(
  parts: ReadonlyArray<EmailBodyPart>,
  start: number,
  length: number,
): EmailBodyPart[] {
  const runs: EmailBodyPart[] = [];
  let offset = 0;
  for (const part of parts) {
    const from = Math.max(start, offset);
    const to = Math.min(start + length, offset + part.text.length);
    if (from < to)
      runs.push({ text: part.text.slice(from - offset, to - offset), bold: part.bold });
    offset += part.text.length;
  }
  return runs;
}

// Bold section headers (`**Header**`, `<strong>`) render bold with their markers stripped,
// matching the Mac card; a revision still highlights added words and strikes removed ones.
function EmailBodyText({ previous, current }: { previous?: string | undefined; current: string }) {
  const { text, spans } = useMemo(() => {
    const parts = emailBodyParts(current);
    const plain = plainBody(parts);
    const nextSpans: Array<EmailBodyPart & { added?: boolean; removed?: boolean }> = [];
    if (previous !== undefined && previous !== current) {
      let offset = 0;
      for (const change of diffWordsWithSpace(plainBody(emailBodyParts(previous)), plain, {
        timeout: 20,
      }) ?? [{ value: plain, added: true, removed: false }]) {
        if (change.removed) {
          nextSpans.push({ text: change.value, bold: false, removed: true });
          continue;
        }
        for (const run of boldRuns(parts, offset, change.value.length)) {
          nextSpans.push({ ...run, added: change.added });
        }
        offset += change.value.length;
      }
    } else {
      nextSpans.push(...parts);
    }
    return { text: plain, spans: nextSpans };
  }, [previous, current]);
  return (
    <Text selectable accessibilityLabel={text} className="px-3 pb-2.5 pt-2 text-sm text-foreground">
      {spans.map((span, i) => (
        <Text
          // oxlint-disable-next-line react/no-array-index-key -- immutable spans preserve repeated identical text in a single version.
          key={i}
          className={cn(
            span.added && "bg-warning font-t3-semibold",
            span.removed && "line-through text-foreground-tertiary",
            span.bold && "font-t3-bold",
          )}
        >
          {span.text}
        </Text>
      ))}
    </Text>
  );
}

// Shared per-thread send lock so Approve all disables every earlier card while in flight.
const inFlightThreads = new Map<string, number>();
const inFlightListeners = new Set<() => void>();

function notifyInFlightListeners(): void {
  for (const listener of inFlightListeners) listener();
}

function subscribeInFlight(listener: () => void): () => void {
  inFlightListeners.add(listener);
  return () => inFlightListeners.delete(listener);
}

function acquireThreadEmailLock(threadKey: string): boolean {
  if (!threadKey) return true;
  if ((inFlightThreads.get(threadKey) ?? 0) > 0) return false;
  inFlightThreads.set(threadKey, 1);
  notifyInFlightListeners();
  return true;
}

function releaseThreadEmailLock(threadKey: string): void {
  if (!threadKey) return;
  inFlightThreads.delete(threadKey);
  notifyInFlightListeners();
}

function useThreadEmailSending(threadKey: string): boolean {
  return useSyncExternalStore(
    subscribeInFlight,
    () => threadKey.length > 0 && (inFlightThreads.get(threadKey) ?? 0) > 0,
  );
}

type BusyAction = "approve" | "edit" | "skip" | "approve-all";

/** A 44pt card button. Nothing on the card swipes; every action is an explicit tap. */
function CardButton(props: {
  readonly label: string;
  readonly tone: "primary" | "secondary" | "quiet";
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: Boolean(props.disabled), busy: Boolean(props.loading) }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={cn(
        "min-h-[44px] min-w-[44px] flex-row items-center justify-center gap-2 rounded-full px-4 active:opacity-70",
        props.disabled
          ? "bg-subtle-strong"
          : props.tone === "primary"
            ? "bg-primary"
            : props.tone === "secondary"
              ? "border border-border bg-card"
              : "bg-transparent",
      )}
    >
      {props.loading ? <AppActivityIndicator size="small" /> : null}
      <Text
        numberOfLines={1}
        className={cn(
          "font-t3-medium text-sm",
          props.disabled
            ? "text-foreground-muted"
            : props.tone === "primary"
              ? "text-primary-foreground"
              : "text-foreground",
        )}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

function EmailReconnectHint({ environmentId }: { readonly environmentId: EnvironmentId }) {
  const connected = useAtomValue(environmentConnectedAtom(environmentId));
  const gt = useGT();
  return connected ? null : (
    <Text accessibilityLiveRegion="polite" className="w-full text-xs text-foreground-secondary">
      {gt`Reconnect to review this email.`}
    </Text>
  );
}

function Field(props: { readonly label: string; readonly children: ReactNode }) {
  const { fontScale, width } = useWindowDimensions();
  const stack = fontScale >= 1.5 || width < 350;
  return (
    <View className={stack ? "gap-0.5 py-0.5" : "flex-row gap-3"}>
      <Text className={cn("text-xs text-foreground-muted", !stack && "w-14")}>{props.label}</Text>
      <Text selectable className={cn("min-w-0 text-xs text-foreground", !stack && "flex-1")}>
        {props.children}
      </Text>
    </View>
  );
}

/**
 * An ```email draft as a card. Approve, Edit, Skip and Approve all post the same user messages
 * the desktop app posts; the agent sends, the card never does. Answered cards remember their
 * state on this phone and collapse to a compact one-line receipt.
 */
export function EmailCard(props: {
  readonly draft: EmailDraft;
  /** Set while the reply streams: the card shows, its actions wait for the finished reply. */
  readonly actionsHidden?: boolean;
  readonly onConfirmed?: (draft: EmailDraft) => void;
  readonly renderReviewLayout?: (body: ReactNode, actions: ReactNode) => ReactNode;
  /** Every Atlas draft in the message, on its last card when the message holds two or more. */
  readonly approveAllDrafts: ReadonlyArray<AtlasEmailDraft> | null;
}) {
  const gt = useGT();
  const isFocused = useIsFocused();
  const threadActions = usePersonalThreadActions();
  const actions = props.actionsHidden ? null : threadActions;
  const { draft } = props;
  const threadKey = threadActions?.threadKey ?? "";
  const states = useEmailCardStates(threadKey);
  const threadBusy = useThreadEmailSending(threadKey);
  const [busyAction, setBusyAction] = useState<BusyAction | null>(null);
  const [editing, setEditing] = useState<{ subject: string; body: string } | null>(null);
  const [expandedReceipt, setExpandedReceipt] = useState(false);
  const [flash, setFlash] = useState(false);
  const key = emailCardKey(draft);
  const direct = directEmailEnvelope(draft);
  const directKey = `t3code:email-direct:v1:${threadKey}:${key}`;
  const directState = useStoredValue(directKey, decodeDirectResult, null);
  const directSend = useAtomCommand(mcpAppEnvironment.directEmailSend, { reportFailure: false });
  const state = states[key];
  const atlas = isAtlasDraft(draft) ? draft : null;
  const {
    outcome: evidenceOutcome,
    hasExecution,
    findExecution,
    previous,
    superseded,
    requiresReview,
    reusedCode,
  } = useEmailSendEvidence(draft, atlas);
  const directOutcome =
    directState?.state === "sent"
      ? { state: "sent" as const }
      : directState?.state === "scheduled" && directState.scheduledFor
        ? { state: "scheduled" as const, date: DateTime.makeUnsafe(directState.scheduledFor) }
        : null;
  const outcome = evidenceOutcome ?? directOutcome;
  const outdated = superseded(draft);
  const confirmed = outcome?.state === "sent" || outcome?.state === "scheduled";
  const { onConfirmed } = props;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- a matched delivery clears only this envelope from the interruption queue.
  useEffect(() => {
    if (confirmed && !outdated) onConfirmed?.(draft);
  }, [confirmed, outdated, onConfirmed, draft]);
  const heldReason =
    outcome?.state === "held" || outcome?.state === "uncertain"
      ? outcome.reason || gt`Review send status`
      : !confirmed && previous
        ? gt`Review revised email`
        : null;
  const taskId = atlas?.taskId;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- persist authoritative send receipts and revisions for the device-wide review queue.
  useEffect(() => {
    if (!outdated && threadKey && taskId && (confirmed || heldReason)) {
      recordEmailHold(threadKey, taskId, heldReason);
    }
  }, [threadKey, taskId, outdated, confirmed, heldReason]);
  const collapsible = confirmed || (!reusedCode && (state === "skipped" || state === "edit-sent"));
  const pendingAtlas = pendingAtlasDrafts(props.approveAllDrafts ?? [], states).filter(
    (candidate) =>
      !findExecution(candidate) && !superseded(candidate) && !requiresReview(candidate),
  );
  const canSend = !outdated && actions !== null && actions.canOperate;
  const busy = busyAction !== null || threadBusy;
  const disabled =
    reusedCode ||
    busy ||
    state !== undefined ||
    directState !== null ||
    hasExecution ||
    confirmed ||
    !canSend;

  const needsQuietHoursClock =
    isFocused && !confirmed && !outdated && state === undefined && !hasExecution;
  const [now, setNow] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- keeps the quiet-hours badge accurate across 10pm/8am ET boundaries only on actionable unsent cards while visible
  useEffect(() => {
    if (!needsQuietHoursClock) return;
    const timer = setInterval(() => setNow(Date.now()), QUIET_HOURS_REFRESH_MS);
    return () => {
      clearInterval(timer);
    };
  }, [needsQuietHoursClock]);
  const quietHours = isEasternQuietHours(now);

  const stateLabel =
    outcome?.state === "scheduled"
      ? gt`Scheduled for ${{ time: formatEmailReceiptTime(outcome.date) }} ET`
      : outcome?.state === "sent"
        ? directState?.sentAt
          ? gt`Sent at ${{ time: formatEmailReceiptTime(DateTime.makeUnsafe(directState.sentAt)) }} ET`
          : gt`Sent`
        : outcome?.state === "held"
          ? gt`Send held`
          : outcome?.state === "uncertain"
            ? gt`Check Superhuman`
            : busyAction === "approve" || busyAction === "approve-all"
              ? gt`Sending…`
              : directState?.state === "held"
                ? gt`Send held`
                : directState?.state === "pending" || directState?.state === "uncertain"
                  ? gt`Check Superhuman`
                  : state === "approved" || state === "sent" || hasExecution
                    ? gt`Awaiting send confirmation`
                    : state === "skipped"
                      ? gt({ context: "email draft state" })`Skipped`
                      : state === "edit-sent"
                        ? gt({ context: "email draft state" })`Edit sent`
                        : null;

  const runDirect = async (operation: "send" | "check") => {
    if (!actions || !direct || busy || !canSend) return;
    if (!acquireThreadEmailLock(threadKey)) return;
    setBusyAction("approve");
    writeDeviceMark(directKey, { state: "pending" });
    const response = await directSend({
      environmentId: actions.environmentId,
      input: { threadId: actions.threadId, ...direct, operation },
    });
    writeDeviceMark(
      directKey,
      response._tag === "Success"
        ? response.value
        : {
            state: "uncertain",
            message: gt`The request was interrupted. Check Superhuman before retrying.`,
          },
    );
    setBusyAction(null);
    releaseThreadEmailLock(threadKey);
    setEditing(null);
  };

  const send = (action: EmailCardAction, kind: BusyAction) => {
    if (actions === null || busy || !canSend) return;
    if (!acquireThreadEmailLock(threadKey)) return;
    setBusyAction(kind);
    const finish = () => {
      setBusyAction(null);
      releaseThreadEmailLock(threadKey);
    };
    void actions.send(action.prompt).then(
      (sent) => {
        finish();
        if (!sent) {
          Dialog.alert(gt`Could not send to the agent`, gt`Please try again.`);
          return;
        }
        setEditing(null);
        setExpandedReceipt(false);
        if (action.state === "approved" || action.state === "sent") {
          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
          setFlash(true);
        }
        updateEmailCardStates(threadKey, (current) => {
          const next = { ...current };
          for (const cardKey of action.keys) next[cardKey] = action.state;
          return next;
        });
      },
      () => {
        finish();
        Dialog.alert(gt`Could not send to the agent`, gt`Please try again.`);
      },
    );
  };

  const reopen = () => {
    void Haptics.selectionAsync();
    setExpandedReceipt(false);
    updateEmailCardStates(threadKey, (current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });
  };

  const confirmApproveAll = () => {
    if (busy || !canSend || pendingAtlas.length < 2) return;
    const currentMs = new Date().getTime();
    setNow(currentMs);
    void Haptics.selectionAsync();
    Dialog.confirm({
      title: gt`Approve ${{ count: pendingAtlas.length }} emails?`,
      message: isEasternQuietHours(currentMs)
        ? gt`These drafts will be scheduled for 8:00 AM ET.`
        : gt`These drafts will be sent through your approved email flow.`,
      confirmText: gt`Approve all (${{ count: pendingAtlas.length }})`,
      onConfirm: () => send(approveAllAction(pendingAtlas), "approve-all"),
    });
  };

  const receiptIcon =
    state === "skipped"
      ? "slash.circle"
      : state === "edit-sent"
        ? "pencil"
        : "checkmark.circle.fill";
  const receiptSubject = draft.subject || draft.title || gt`Email draft`;
  const receiptSummary =
    draft.to.length > 0
      ? `${stateLabel} · ${receiptSubject} · ${draft.to[0]}`
      : `${stateLabel} · ${receiptSubject}`;

  const approveAllBanner =
    actions !== null && pendingAtlas.length >= 2 ? (
      <View className="my-2 flex-row items-center gap-2 rounded-2xl border border-border bg-card px-3 py-2">
        <View className="min-w-0 flex-1 gap-0.5">
          <Text className="text-xs text-foreground-muted">
            {gt`${plural({ count: pendingAtlas.length }, { one: part`${{ count: pendingAtlas.length }} draft waiting for approval`, other: part`${{ count: pendingAtlas.length }} drafts waiting for approval` })}`}
          </Text>
          {quietHours ? (
            <Text className="text-2xs font-t3-medium text-warning-foreground">
              {gt`Schedules 8:00 AM ET`}
            </Text>
          ) : null}
        </View>
        <CardButton
          label={gt`Approve all (${{ count: pendingAtlas.length }})`}
          tone="primary"
          disabled={busy || !canSend}
          loading={busyAction === "approve-all"}
          onPress={confirmApproveAll}
        />
      </View>
    ) : null;

  if (collapsible && !expandedReceipt) {
    const receipt = (
      <>
        <View
          accessibilityLabel={receiptSummary}
          className={cn(
            "my-1.5 min-h-[44px] flex-row items-center gap-2 rounded-2xl border bg-card pl-3 pr-1",
            flash ? "border-focus" : "border-border",
          )}
          style={{ direction: "ltr" }}
        >
          <SymbolView
            name={receiptIcon}
            size={14}
            tintColorClassName={
              state === "skipped" ? "accent-foreground-muted" : "accent-foreground-secondary"
            }
          />
          <Text numberOfLines={1} className="min-w-0 flex-1 text-xs text-foreground-secondary">
            {receiptSummary}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Show email draft`}
            className="min-h-[44px] items-center justify-center px-2 active:opacity-70"
            onPress={() => {
              void Haptics.selectionAsync();
              setExpandedReceipt(true);
            }}
          >
            <Text className="font-t3-medium text-xs text-foreground-muted">{gt`Show`}</Text>
          </Pressable>
          {actions !== null && !confirmed ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt({
                context: "verb, re-enables an answered email draft",
              })`Reopen`}
              className="min-h-[44px] items-center justify-center px-2 active:opacity-70"
              onPress={reopen}
            >
              <Text className="font-t3-medium text-xs text-foreground">
                {gt({ context: "verb, re-enables an answered email draft" })`Reopen`}
              </Text>
            </Pressable>
          ) : null}
        </View>
        {approveAllBanner}
      </>
    );
    return props.renderReviewLayout ? props.renderReviewLayout(receipt, null) : receipt;
  }

  const actionBar =
    actions !== null && !confirmed && !outdated ? (
      <View
        accessibilityRole="toolbar"
        accessibilityLabel={gt`Email actions`}
        className={cn(
          "flex-row flex-wrap items-center gap-2 border-t border-border-subtle px-3 py-2",
          props.renderReviewLayout && "bg-sheet px-4",
        )}
        onTouchStart={() => setNow(Date.now())}
      >
        {props.renderReviewLayout ? (
          <View className="w-full gap-0.5">
            {draft.to.length > 0 ? (
              <Field label={gt({ context: "email recipients field" })`To`}>
                {draft.to.join(", ")}
              </Field>
            ) : null}
            <Field label={gt({ context: "email subject field" })`Subject`}>{draft.subject}</Field>
          </View>
        ) : null}
        {outcome?.state === "uncertain" && draft.threadUrl ? (
          <CardButton
            label={gt`Check send status`}
            tone="secondary"
            onPress={() => void Linking.openURL(draft.threadUrl!)}
          />
        ) : null}
        {!actions.canOperate && (stateLabel === null || outcome?.state === "held") ? (
          <EmailReconnectHint environmentId={actions.environmentId} />
        ) : null}
        <CardButton
          label={
            atlas
              ? gt({ context: "verb, approves an email draft" })`Approve`
              : quietHours
                ? gt`Schedule for 8:00 AM ET`
                : gt`Send in Superhuman`
          }
          tone="primary"
          disabled={outcome?.state === "held" ? busy || !canSend : disabled}
          loading={busyAction === "approve"}
          onPress={() =>
            direct !== null ? void runDirect("send") : send(approveAction(draft), "approve")
          }
        />
        {directState && !confirmed && direct !== null && !busy ? (
          <CardButton
            label={gt`Check send status`}
            tone="secondary"
            onPress={() => void runDirect("check")}
          />
        ) : null}
        {directState?.state === "held" && direct !== null && !busy ? (
          <CardButton
            label={gt`Use agent workflow`}
            tone="quiet"
            onPress={() => send(approveAction(draft), "approve")}
          />
        ) : null}
        <CardButton
          label={gt({ context: "verb, edits an email draft" })`Edit`}
          tone="secondary"
          disabled={disabled}
          onPress={() => {
            void Haptics.selectionAsync();
            setEditing({ subject: draft.subject, body: draft.body });
          }}
        />
        {atlas ? (
          <CardButton
            label={gt({ context: "verb, skips an email draft for now" })`Skip`}
            tone="quiet"
            disabled={disabled}
            loading={busyAction === "skip"}
            onPress={() => {
              void Haptics.selectionAsync();
              send(skipAction(atlas), "skip");
            }}
          />
        ) : null}
        {state !== undefined ? (
          <View className="ml-auto">
            <CardButton
              label={gt({ context: "verb, re-enables an answered email draft" })`Reopen`}
              tone="quiet"
              onPress={reopen}
            />
          </View>
        ) : null}
      </View>
    ) : null;
  const card = (
    <>
      <View
        accessibilityLabel={draft.title ?? (draft.subject || gt`Email draft`)}
        className={cn(
          "my-2 overflow-hidden rounded-2xl border bg-card",
          flash && state !== undefined ? "border-focus" : "border-border",
        )}
        style={{ direction: "ltr" }}
      >
        <View className="min-h-[44px] flex-row items-center gap-2 border-b border-border-subtle pl-3 pr-1">
          <SymbolView
            name="envelope.badge"
            size={14}
            tintColorClassName="accent-foreground-muted"
          />
          <Text numberOfLines={1} className="min-w-0 flex-1 font-t3-medium text-xs text-foreground">
            {draft.title ?? gt`Email draft`}
          </Text>
          {collapsible ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt`Hide email draft`}
              className="min-h-[44px] flex-row items-center gap-1 px-2 active:opacity-70"
              onPress={() => {
                void Haptics.selectionAsync();
                setExpandedReceipt(false);
              }}
            >
              <Text
                className={cn(
                  "font-t3-medium text-xs",
                  state === "skipped" ? "text-foreground-muted" : "text-foreground-secondary",
                )}
              >
                {stateLabel}
              </Text>
              <SymbolView
                name="chevron.up"
                size={11}
                tintColorClassName="accent-foreground-muted"
              />
            </Pressable>
          ) : null}
          {draft.threadUrl ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={gt`Open thread`}
              className="size-[44px] items-center justify-center"
              onPress={() => void Linking.openURL(draft.threadUrl!)}
            >
              <SymbolView name="arrow.up.right" size={14} tintColorClassName="accent-foreground" />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt`Copy email body`}
            className="size-[44px] items-center justify-center"
            onPress={() => copyTextWithHaptic(editing?.body ?? draft.body)}
          >
            <SymbolView name="doc.on.doc" size={14} tintColorClassName="accent-foreground" />
          </Pressable>
        </View>
        {outdated && !confirmed ? (
          <Text className="px-3 py-2 text-sm font-t3-semibold text-warning-foreground">
            {gt`A newer revision is ready. Review the latest draft.`}
          </Text>
        ) : null}
        {outcome &&
        (outcome.state === "held" || outcome.state === "uncertain") &&
        outcome.reason ? (
          <Text selectable className="px-3 py-2 text-sm text-warning-foreground">
            {outcome.reason}
          </Text>
        ) : null}
        {directState?.message && !confirmed ? (
          <Text className="px-3 py-2 text-sm text-warning-foreground">{directState.message}</Text>
        ) : null}
        {!collapsible && stateLabel ? (
          <Text
            accessibilityLiveRegion="polite"
            className="border-b border-border-subtle px-3 py-2 text-xs font-t3-medium text-foreground-secondary"
          >
            {stateLabel}
          </Text>
        ) : null}
        {quietHours && atlas !== null && state === undefined && !confirmed && !hasExecution ? (
          <View className="flex-row items-center gap-1.5 border-b border-border-subtle bg-warning px-3 py-1.5">
            <SymbolView name="clock" size={12} tintColorClassName="accent-warning-foreground" />
            <Text className="font-t3-medium text-xs text-warning-foreground">
              {gt`Schedules 8:00 AM ET`}
            </Text>
          </View>
        ) : null}
        {reusedCode && !outdated ? (
          <Text className="px-3 py-2" textRole="footnote">
            {gt`Request a fresh approval code for this revision.`}
          </Text>
        ) : null}
        {previous ? (
          <View className="gap-1 px-3 pt-2">
            <Text textRole="caption" className="font-t3-bold">
              {gt`Changes since the previous draft`}
            </Text>
            {(
              [
                ["To", previous.to, draft.to],
                ["CC", previous.cc, draft.cc],
                ["BCC", previous.bcc, draft.bcc],
                [gt`Subject`, [previous.subject], [draft.subject]],
                [gt`Attachments`, previous.attachments, draft.attachments],
                [
                  gt`Thread`,
                  [previous.threadUrl ?? previous.thread ?? ""],
                  [draft.threadUrl ?? draft.thread ?? ""],
                ],
                [gt`Timing`, [previous.send ?? ""], [draft.send ?? ""]],
              ] as const
            )
              .filter(([, left, right]) => JSON.stringify(left) !== JSON.stringify(right))
              .map(([label, left, right]) => (
                <Text key={label} selectable textRole="caption">
                  {label} · {left.join(", ") || gt`None`} → {right.join(", ") || gt`None`}
                </Text>
              ))}
          </View>
        ) : null}
        <View className="gap-0.5 px-3 pt-2">
          {draft.to.length > 0 ? (
            <Field label={gt({ context: "email recipients field" })`To`}>
              {draft.to.join(", ")}
            </Field>
          ) : null}
          {draft.cc.length > 0 ? (
            <Field label={gt({ context: "email carbon copy field" })`CC`}>
              {draft.cc.join(", ")}
            </Field>
          ) : null}
          {draft.bcc.length > 0 ? (
            <Field label={gt({ context: "email blind carbon copy field" })`BCC`}>
              {draft.bcc.join(", ")}
            </Field>
          ) : null}
          <Field label={gt({ context: "email subject field" })`Subject`}>{draft.subject}</Field>
        </View>
        <EmailBodyText previous={previous?.body} current={draft.body} />
        {draft.attachments.length > 0 ? (
          <View className="flex-row flex-wrap gap-2 px-3 pb-2.5">
            {draft.attachments.map((name) => (
              <View key={name} className="flex-row items-center gap-1">
                <SymbolView name="doc" size={11} tintColorClassName="accent-foreground-muted" />
                <Text className="text-xs text-foreground-muted">{name}</Text>
              </View>
            ))}
          </View>
        ) : null}
        {props.renderReviewLayout ? null : actionBar}
      </View>
      {approveAllBanner}
    </>
  );

  return (
    <>
      {props.renderReviewLayout ? props.renderReviewLayout(card, actionBar) : card}
      {editing !== null ? (
        <Sheet
          title={gt`Edit email draft`}
          dismissDisabled={busy}
          onClose={() => {
            if (!busy) setEditing(null);
          }}
        >
          <ScrollView
            contentInsetAdjustmentBehavior="automatic"
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{ padding: 20, gap: 16 }}
          >
            <View className="gap-1.5">
              <Text className="font-t3-medium text-xs text-foreground-muted">
                {gt({ context: "email subject field" })`Subject`}
              </Text>
              <TextInput
                accessibilityLabel={gt({ context: "email subject field" })`Subject`}
                editable={!busy}
                className="rounded-xl border border-border bg-card px-3 py-2.5 text-sm text-foreground"
                value={editing.subject}
                onChangeText={(subject) => setEditing({ ...editing, subject })}
              />
            </View>
            <View className="gap-1.5">
              <Text className="font-t3-medium text-xs text-foreground-muted">
                {gt({ context: "email body field" })`Body`}
              </Text>
              <TextInput
                accessibilityLabel={gt`Email body`}
                editable={!busy}
                multiline
                className="min-h-48 rounded-xl border border-border bg-card px-3 py-2.5 text-sm text-foreground"
                textAlignVertical="top"
                value={editing.body}
                onChangeText={(body) => setEditing({ ...editing, body })}
              />
            </View>
            {actions && !actions.canOperate ? (
              <EmailReconnectHint environmentId={actions.environmentId} />
            ) : null}
            <View className="flex-row items-center gap-2 pt-2">
              <CardButton
                label={gt`Save revision`}
                tone="primary"
                disabled={busy || !canSend}
                loading={busyAction === "edit"}
                onPress={() => send(editAction(draft, editing), "edit")}
              />
              <CardButton
                label={gt`Cancel`}
                tone="quiet"
                disabled={busy}
                onPress={() => {
                  void Haptics.selectionAsync();
                  setEditing(null);
                }}
              />
            </View>
          </ScrollView>
        </Sheet>
      ) : null}
    </>
  );
}
