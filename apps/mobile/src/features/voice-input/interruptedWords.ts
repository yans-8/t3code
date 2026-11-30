import { readDeviceMark, writeDeviceMark } from "../threads/personal/deviceMarks";

export const recoveryKey = (owner: string) => "voice.recovered:" + owner;
export function recoveredDictation(owner: string): string {
  const stored = readDeviceMark(recoveryKey(owner));
  return typeof stored === "string" ? stored : "";
}

export function saveInterruptedWords(owner: string, words: string) {
  if (!words.trim()) return;
  const previous = recoveredDictation(owner);
  writeDeviceMark(recoveryKey(owner), [previous, words.trim()].filter(Boolean).join("\n"));
}

/** Compare at press time so a second press or a new interruption cannot consume the wrong words. */
export function consumeRecoveredWords(
  owner: string,
  expected: string,
  insert?: (words: string) => void,
) {
  if (!expected || recoveredDictation(owner) !== expected) return;
  insert?.(expected);
  writeDeviceMark(recoveryKey(owner), null);
}
