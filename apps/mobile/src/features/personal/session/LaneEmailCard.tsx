import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { AppText as Text, AppTextInput } from "../../../components/ui/AppText";
import { Button } from "../../../components/ui/Button";
import {
  type LaneEmailDraft,
  laneApprovePrompt,
  laneRevisionPrompt,
  laneSkipPrompt,
  parseLaneEmailDraft,
} from "./laneEmailCard.logic";

type CardState = "idle" | "editing" | "approved" | "skipped" | "edit-sent";

/**
 * The lane's minimal email card: recipients, subject and body, with Approve, Edit and Skip that
 * post into the lane's thread. Only a button sends; nothing on the card swipes.
 */
export function LaneEmailCard(props: {
  readonly source: string;
  readonly streaming: boolean;
  readonly send: ((text: string) => Promise<void>) | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const draft = parseLaneEmailDraft(props.source);
  const [state, setState] = useState<CardState>("idle");
  const [busy, setBusy] = useState(false);
  const [subject, setSubject] = useState(draft?.subject ?? "");
  const [body, setBody] = useState(draft?.body ?? "");
  if (draft === null) return null;

  const post = async (text: string, next: CardState) => {
    if (props.send === null) return;
    setBusy(true);
    const sent = await settlePromise(() => props.send?.(text) ?? Promise.resolve());
    setBusy(false);
    if (AsyncResult.isSuccess(sent)) {
      setState(next);
      return;
    }
    Dialog.alert(
      gt("Could not send"),
      errorDisplayMessage(squashAtomCommandFailure(sent), m) ??
        gt("The message could not be queued."),
    );
  };
  const skip = laneSkipPrompt(draft);
  const disabled = busy || props.streaming || props.send === null;
  const done =
    state === "approved"
      ? gt("Approved. The lane is sending it.")
      : state === "skipped"
        ? gt("Skipped for a later batch.")
        : state === "edit-sent"
          ? gt("Edit sent. The lane shows the revised email next.")
          : null;

  return (
    <View className="my-2 gap-3 rounded-2xl border border-border bg-card p-4">
      <EmailHeaders draft={draft} />
      {state === "editing" ? (
        <View className="gap-2">
          <AppTextInput
            value={subject}
            onChangeText={setSubject}
            accessibilityLabel={gt("Subject")}
            placeholder={gt("Subject")}
          />
          <AppTextInput
            value={body}
            onChangeText={setBody}
            accessibilityLabel={gt("Body")}
            placeholder={gt("Body")}
            multiline
            textAlignVertical="top"
            className="min-h-40"
          />
          <View className="flex-row flex-wrap gap-2">
            <Button
              tone="primary"
              label={gt("Send edit")}
              loading={busy}
              disabled={disabled || subject.trim().length === 0}
              onPress={() => {
                void post(
                  laneRevisionPrompt(draft, { subject: subject.trim(), body }),
                  "edit-sent",
                );
              }}
            />
            <Button tone="secondary" label={gt("Cancel")} onPress={() => setState("idle")} />
          </View>
        </View>
      ) : (
        <Text selectable textRole="footnote" className="text-foreground">
          {draft.body}
        </Text>
      )}
      {done !== null ? (
        <Text textRole="footnote" className="text-foreground-muted">
          {done}
        </Text>
      ) : state === "idle" ? (
        <View className="flex-row flex-wrap gap-2">
          <Button
            tone="primary"
            icon="checkmark"
            label={gt("Approve")}
            loading={busy}
            disabled={disabled}
            onPress={() => {
              void post(laneApprovePrompt(draft), "approved");
            }}
          />
          <Button
            tone="secondary"
            label={gt("Edit")}
            disabled={disabled}
            onPress={() => {
              setSubject(draft.subject);
              setBody(draft.body);
              setState("editing");
            }}
          />
          {skip === null ? null : (
            <Button
              tone="secondary"
              label={gt("Skip")}
              disabled={disabled}
              onPress={() => {
                void post(skip, "skipped");
              }}
            />
          )}
        </View>
      ) : null}
    </View>
  );
}

function EmailHeaders(props: { readonly draft: LaneEmailDraft }) {
  const gt = useGT();
  const rows: Array<readonly [string, string]> = [
    [gt("To"), props.draft.to.join(", ") || gt("No recipient")],
    ...(props.draft.cc.length > 0 ? [[gt("Cc"), props.draft.cc.join(", ")] as const] : []),
    [gt("Subject"), props.draft.subject],
  ];
  return (
    <View className="gap-1">
      {rows.map(([label, value]) => (
        <Text key={label} selectable textRole="footnote" className="text-foreground">
          <Text textRole="footnote" className="text-foreground-muted">
            {label}:{" "}
          </Text>
          {value}
        </Text>
      ))}
    </View>
  );
}
