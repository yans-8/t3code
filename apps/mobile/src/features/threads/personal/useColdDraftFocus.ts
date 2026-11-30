import { useIsFocused } from "@react-navigation/native";
import { useEffect, useEffectEvent } from "react";
import { AppState } from "react-native";

import { readDeviceMark, writeDeviceMark } from "./deviceMarks";

type Selection = { readonly start: number; readonly end: number };

/** Only an editor actively used when the app backgrounds can reclaim the keyboard on cold return. */
export function useColdDraftFocus(input: {
  readonly key: string;
  readonly enabled: boolean;
  readonly focused: boolean;
  readonly text: string;
  readonly selection: Selection;
  readonly restore: (selection: Selection) => void;
}) {
  const onScreen = useIsFocused();
  const save = useEffectEvent(() => {
    const key = "composer.resume:" + input.key;
    if (input.focused && input.text) {
      const { start, end } = input.selection;
      writeDeviceMark(key, {
        start,
        end,
        length: input.text.length,
        context: input.text.slice(Math.max(0, start - 16), start + 16),
      });
    } else if (readDeviceMark(key)) writeDeviceMark(key, null);
  });
  const consume = useEffectEvent(() => {
    const key = "composer.resume:" + input.key;
    const raw = readDeviceMark(key);
    if (!raw || !input.text) return;
    writeDeviceMark(key, null);
    if (
      typeof raw !== "object" ||
      !("length" in raw) ||
      raw.length !== input.text.length ||
      !("start" in raw) ||
      typeof raw.start !== "number" ||
      !("end" in raw) ||
      typeof raw.end !== "number" ||
      !("context" in raw) ||
      raw.context !== input.text.slice(Math.max(0, raw.start - 16), raw.start + 16)
    )
      return;
    input.restore({ start: raw.start, end: raw.end });
  });
  const eligible = input.enabled && onScreen ? input.key : null;
  const hasDraft = input.text.length > 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores the native selection once after the interrupted owner's persisted draft hydrates
  useEffect(() => {
    if (!eligible || !hasDraft) return;
    const frame = requestAnimationFrame(consume);
    return () => cancelAnimationFrame(frame);
  }, [eligible, hasDraft]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- checkpoint only on the app leaving the foreground
  useEffect(() => {
    if (!eligible) return;
    let active = AppState.currentState === "active";
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active" && active) save();
      active = state === "active";
    });
    return () => subscription.remove();
  }, [eligible]);
}
