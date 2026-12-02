import { useSyncExternalStore } from "react";
import { KeyboardController, KeyboardEvents } from "react-native-keyboard-controller";

const subscribeNever = () => () => undefined;
const getZero = () => 0;

function readKeyboardHeight(): number {
  return typeof KeyboardController?.state === "function"
    ? (KeyboardController.state()?.height ?? 0)
    : 0;
}

function subscribeKeyboardHeight(onChange: () => void) {
  if (typeof KeyboardEvents?.addListener !== "function") return () => undefined;
  const willShow = KeyboardEvents.addListener("keyboardWillShow", onChange);
  const didHide = KeyboardEvents.addListener("keyboardDidHide", onChange);
  return () => {
    willShow.remove();
    didHide.remove();
  };
}

/**
 * Tracks the soft keyboard height only while `active` is true so hidden retained tabs and
 * covered screens do not re-render when the keyboard opens or closes elsewhere.
 */
export function useActiveKeyboardHeight(active: boolean): number {
  return useSyncExternalStore(
    active ? subscribeKeyboardHeight : subscribeNever,
    active ? readKeyboardHeight : getZero,
    getZero,
  );
}
