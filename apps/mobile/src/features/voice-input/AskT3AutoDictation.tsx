import { useIsFocused } from "@react-navigation/native";
import { useEffect, useEffectEvent, useRef } from "react";
import { useAppActive } from "../../lib/appState";
import { dropAskT3Capture } from "./appleSpeechLiveState";

export function askT3AutoStartDecision(input: {
  focused: boolean;
  active: boolean;
  canStart: boolean;
  hasExistingContent: boolean;
}): "wait" | "start" | "discard" {
  if (!input.focused || !input.active) return "wait";
  if (input.hasExistingContent) return "discard";
  return input.canStart ? "start" : "wait";
}

/** Only mounted for a new Ask T3 draft. A regular thread has no foreground subscription. */
export function AskT3AutoDictation(props: {
  readonly canStart: boolean;
  readonly hasExistingContent: boolean;
  readonly onConsume: () => void;
  readonly onStart: () => void;
}) {
  const active = useAppActive();
  const focused = useIsFocused();
  const consumed = useRef(false);
  const decision = askT3AutoStartDecision({
    active,
    focused,
    canStart: props.canStart,
    hasExistingContent: props.hasExistingContent,
  });
  const apply = useEffectEvent((action: "start" | "discard") => {
    if (consumed.current) return;
    consumed.current = true;
    props.onConsume();
    if (action === "start") props.onStart();
    else dropAskT3Capture();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- only an explicit foreground Ask T3 launch may activate the shared microphone
  useEffect(() => {
    if (decision !== "wait") apply(decision);
  }, [decision]);
  return null;
}
