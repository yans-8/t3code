import { useWindowDimensions } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";

import { isShortTypingViewport } from "./short-typing-viewport";

/** True while the keyboard leaves too little room for anything beyond the conversation and composer. */
export function useShortTypingViewport() {
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  const keyboardHeight = useKeyboardState((state) => state.height);
  const { height: windowHeight } = useWindowDimensions();
  return isShortTypingViewport({ keyboardVisible, keyboardHeight, windowHeight });
}
