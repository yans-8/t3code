import {
  approveAction,
  approveAllAction,
  editAction,
  emailCardKey,
  isAtlasDraft,
  isEasternQuietHours,
  pendingAtlasDrafts,
  skipAction,
  type AtlasEmailDraft,
  type EmailCardAction,
  type EmailDraft,
} from "@t3tools/client-runtime/personal/email-cards";
import * as Haptics from "expo-haptics";
import { useGT } from "gt-react-native";
import { useState, type ReactNode } from "react";
import { Linking, Pressable, View } from "react-native";

import { AppText as Text, AppTextInput as TextInput } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import * as Dialog from "../../../components/ui/Dialog";
import { cn } from "../../../lib/cn";
import { copyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { updateEmailCardStates, useEmailCardStates } from "./deviceMarks";
import { usePersonalThreadActions } from "./PersonalThreadContext";

/** A 44pt card button. Nothing on the card swipes; every action is an explicit tap. */
function CardButton(props: {
  readonly label: string;
  readonly tone: "primary" | "secondary" | "quiet";
  readonly disabled?: boolean;
  readonly onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={{ disabled: Boolean(props.disabled) }}
      disabled={props.disabled}
      onPress={props.onPress}
      className={cn(
        "min-h-11 min-w-11 items-center justify-center rounded-full px-4 active:opacity-70",
        props.disabled
          ? "bg-subtle-strong"
          : props.tone === "primary"
            ? "bg-primary"
            : props.tone === "secondary"
              ? "border border-border bg-card"
              : "bg-transparent",
      )}
    >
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

function Field(props: { readonly label: string; readonly children: ReactNode }) {
  return (
    <View className="flex-row gap-3">
      <Text className="w-14 text-xs text-foreground-muted">{props.label}</Text>
      <Text selectable className="min-w-0 flex-1 text-xs text-foreground">
        {props.children}
      </Text>
    </View>
  );
}

/**
 * An ```email draft as a card. Approve, Edit, Skip and Approve all post the same user messages
 * the desktop app posts; the agent sends, the card never does. Answered cards remember their
 * state on this phone, as the desktop app does per browser.
 */
export function EmailCard(props: {
  readonly draft: EmailDraft;
  /** Set while the reply streams: the card shows, its actions wait for the finished reply. */
  readonly actionsHidden?: boolean;
  /** Every Atlas draft in the message, on its last card when the message holds two or more. */
  readonly approveAllDrafts: ReadonlyArray<AtlasEmailDraft> | null;
}) {
  const gt = useGT();
  const threadActions = usePersonalThreadActions();
  const actions = props.actionsHidden ? null : threadActions;
  const { draft } = props;
  const threadKey = threadActions?.threadKey ?? "";
  const states = useEmailCardStates(threadKey);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<{ subject: string; body: string } | null>(null);
  const [flash, setFlash] = useState(false);
  const key = emailCardKey(draft);
  const state = states[key];
  const atlas = isAtlasDraft(draft) ? draft : null;
  const pendingAtlas = pendingAtlasDrafts(props.approveAllDrafts ?? [], states);
  const canSend = actions !== null && actions.canOperate;
  const disabled = busy || state !== undefined || !canSend;
  // Read when the card mounts and again as a finger lands on its buttons, so the label is
  // current when it is tapped.
  const [now, setNow] = useState(() => Date.now());
  const quietHours = isEasternQuietHours(now);

  const stateLabel =
    state === "approved"
      ? gt("Approved", { $context: "email draft state" })
      : state === "skipped"
        ? gt("Skipped", { $context: "email draft state" })
        : state === "edit-sent"
          ? gt("Edit sent", { $context: "email draft state" })
          : state === "sent"
            ? gt("Sent to agent", { $context: "email draft state" })
            : null;

  const send = (action: EmailCardAction) => {
    if (actions === null || busy) return;
    setBusy(true);
    void actions.send(action.prompt).then(
      (sent) => {
        setBusy(false);
        if (!sent) {
          Dialog.alert(gt("Could not send to the agent"), gt("Please try again."));
          return;
        }
        setEditing(null);
        if (action.state === "approved" || action.state === "sent") {
          void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
          setFlash(true);
        }
        updateEmailCardStates(threadKey, (current) => {
          const next = { ...current };
          for (const cardKey of action.keys) next[cardKey] = action.state;
          return next;
        });
      },
      () => {
        setBusy(false);
        Dialog.alert(gt("Could not send to the agent"), gt("Please try again."));
      },
    );
  };

  const reopen = () =>
    updateEmailCardStates(threadKey, (current) => {
      const next = { ...current };
      delete next[key];
      return next;
    });

  return (
    <>
      <View
        accessibilityLabel={draft.title ?? (draft.subject || gt("Email draft"))}
        className={cn(
          "my-2 overflow-hidden rounded-2xl border bg-card",
          flash && state !== undefined ? "border-focus" : "border-border",
        )}
        style={{ direction: "ltr" }}
      >
        <View className="min-h-11 flex-row items-center gap-2 border-b border-border-subtle pl-3 pr-1">
          <SymbolView
            name="envelope.badge"
            size={14}
            tintColorClassName="accent-foreground-muted"
          />
          <Text numberOfLines={1} className="min-w-0 flex-1 font-t3-medium text-xs text-foreground">
            {draft.title ?? gt("Email draft")}
          </Text>
          {stateLabel ? (
            <Text
              className={cn(
                "font-t3-medium text-xs",
                state === "skipped" ? "text-foreground-muted" : "text-foreground-secondary",
              )}
            >
              {stateLabel}
            </Text>
          ) : null}
          {draft.threadUrl ? (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={gt("Open thread")}
              className="size-11 items-center justify-center"
              onPress={() => void Linking.openURL(draft.threadUrl!)}
            >
              <SymbolView name="arrow.up.right" size={14} tintColorClassName="accent-foreground" />
            </Pressable>
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Copy email body")}
            className="size-11 items-center justify-center"
            onPress={() => copyTextWithHaptic(editing?.body ?? draft.body)}
          >
            <SymbolView name="doc.on.doc" size={14} tintColorClassName="accent-foreground" />
          </Pressable>
        </View>
        <View className="gap-0.5 px-3 pt-2">
          {draft.to.length > 0 ? (
            <Field label={gt("To", { $context: "email recipients field" })}>
              {draft.to.join(", ")}
            </Field>
          ) : null}
          {draft.cc.length > 0 ? (
            <Field label={gt("CC", { $context: "email carbon copy field" })}>
              {draft.cc.join(", ")}
            </Field>
          ) : null}
          {draft.bcc.length > 0 ? (
            <Field label={gt("BCC", { $context: "email blind carbon copy field" })}>
              {draft.bcc.join(", ")}
            </Field>
          ) : null}
          {editing === null ? (
            <Field label={gt("Subject", { $context: "email subject field" })}>
              {draft.subject}
            </Field>
          ) : null}
        </View>
        {editing === null ? (
          <Text selectable className="px-3 pb-2.5 pt-2 text-sm text-foreground">
            {draft.body}
          </Text>
        ) : (
          <View className="gap-2 px-3 pb-2.5 pt-2">
            <TextInput
              accessibilityLabel={gt("Subject", { $context: "email subject field" })}
              value={editing.subject}
              onChangeText={(subject) => setEditing({ ...editing, subject })}
            />
            <TextInput
              accessibilityLabel={gt("Email body")}
              multiline
              className="min-h-32"
              textAlignVertical="top"
              value={editing.body}
              onChangeText={(body) => setEditing({ ...editing, body })}
            />
          </View>
        )}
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
        {actions !== null ? (
          <View
            accessibilityRole="toolbar"
            accessibilityLabel={gt("Email actions")}
            className="flex-row flex-wrap items-center gap-2 border-t border-border-subtle px-3 py-2"
            onTouchStart={() => setNow(Date.now())}
          >
            {editing !== null ? (
              <>
                <CardButton
                  label={gt("Save", { $context: "verb, sends an edited email draft" })}
                  tone="primary"
                  disabled={busy || !canSend}
                  onPress={() => send(editAction(draft, editing))}
                />
                <CardButton
                  label={gt("Cancel")}
                  tone="quiet"
                  disabled={busy}
                  onPress={() => setEditing(null)}
                />
              </>
            ) : (
              <>
                <CardButton
                  label={
                    atlas
                      ? gt("Approve", { $context: "verb, approves an email draft" })
                      : quietHours
                        ? gt("Schedule for 8:00 AM ET")
                        : gt("Send in Superhuman")
                  }
                  tone="primary"
                  disabled={disabled}
                  onPress={() => send(approveAction(draft))}
                />
                <CardButton
                  label={gt("Edit", { $context: "verb, edits an email draft" })}
                  tone="secondary"
                  disabled={disabled}
                  onPress={() => setEditing({ subject: draft.subject, body: draft.body })}
                />
                {atlas ? (
                  <CardButton
                    label={gt("Skip", { $context: "verb, skips an email draft for now" })}
                    tone="quiet"
                    disabled={disabled}
                    onPress={() => send(skipAction(atlas))}
                  />
                ) : null}
                {state !== undefined ? (
                  <View className="ml-auto">
                    <CardButton
                      label={gt("Reopen", { $context: "verb, re-enables an answered email draft" })}
                      tone="quiet"
                      onPress={reopen}
                    />
                  </View>
                ) : null}
              </>
            )}
          </View>
        ) : null}
      </View>
      {actions !== null && pendingAtlas.length >= 2 ? (
        <View className="my-2 flex-row items-center gap-2 rounded-2xl border border-border bg-card px-3 py-2">
          <Text className="min-w-0 flex-1 text-xs text-foreground-muted">
            {gt(
              "{count, plural, one {{count} draft waiting for approval} other {{count} drafts waiting for approval}}",
              { count: pendingAtlas.length },
            )}
          </Text>
          <CardButton
            label={gt("Approve all ({count})", { count: pendingAtlas.length })}
            tone="primary"
            disabled={busy || !canSend}
            onPress={() => send(approveAllAction(pendingAtlas))}
          />
        </View>
      ) : null}
    </>
  );
}
