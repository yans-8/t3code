import { errorDisplayMessage } from "@t3tools/client-runtime/errors";
import { settlePromise, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { AsyncResult } from "effect/reactivity";
import { useGT, useMessages } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import * as Dialog from "../../../components/ui/Dialog";
import { AppTextInput } from "../../../components/ui/AppText";
import { IconButton } from "../../../components/ui/IconButton";

/** A lane's reply box: one message at a time into its own thread. */
export function LaneComposer(props: {
  readonly send: ((text: string) => Promise<void>) | null;
  readonly placeholder: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const trimmed = text.trim();
  const submit = async () => {
    if (props.send === null || trimmed.length === 0 || sending) return;
    setSending(true);
    setText("");
    const sent = await settlePromise(() => props.send?.(trimmed) ?? Promise.resolve());
    setSending(false);
    if (AsyncResult.isFailure(sent)) {
      setText(trimmed);
      Dialog.alert(
        gt("Could not send"),
        errorDisplayMessage(squashAtomCommandFailure(sent), m) ??
          gt("The message could not be queued."),
      );
    }
  };
  return (
    <View className="flex-row items-end gap-2 border-t border-border px-3 py-2">
      <AppTextInput
        className="max-h-40 min-h-11 flex-1 py-2.5"
        value={text}
        onChangeText={setText}
        placeholder={props.send === null ? gt("This connection cannot send") : props.placeholder}
        editable={props.send !== null}
        multiline
        accessibilityLabel={props.placeholder}
      />
      <IconButton
        icon="arrow.up"
        variant="primary"
        accessibilityLabel={gt("Send")}
        disabled={props.send === null || trimmed.length === 0 || sending}
        onPress={() => {
          void submit();
        }}
      />
    </View>
  );
}
