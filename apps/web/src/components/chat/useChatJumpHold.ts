import { useEffect, useState } from "react";
import { createJumpHoldTracker } from "./chatJumpHold";

/** Tracks how long a jump shortcut has been held; keyup, blur and other keys end the hold. */
export function useChatJumpHold() {
  const [tracker] = useState(createJumpHoldTracker);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- listens to window key and blur events to end a held jump shortcut
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => tracker.noteKeyDown(event.code);
    const reset = () => tracker.reset();
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", reset, true);
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", reset, true);
      window.removeEventListener("blur", reset);
    };
  }, [tracker]);
  return tracker;
}
