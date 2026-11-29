import { useEffect } from "react";

import { useMediaQuery } from "../hooks/useMediaQuery";
import { useClientSettings } from "../hooks/useSettings";

export type TouchMode = "auto" | "on" | "off";

export interface TouchLayout {
  /** Touch controls are on: larger targets, gestures, no hover-only actions. */
  readonly touch: boolean;
  /** Touch on a narrow screen (iPhone, iPad Slide Over): bottom tab bar, one pane. */
  readonly phone: boolean;
  /** Touch on a wide screen (iPad full or two-thirds width): Mac layout, finger-sized. */
  readonly tablet: boolean;
}

const COARSE_POINTER_QUERY = "(pointer: coarse)";
// The sidebar's `max-md` breakpoint, so the phone layout and the sidebar sheet switch together.
const PHONE_WIDTH_QUERY = "(max-width: 767px)";

export function resolveTouchLayout(input: {
  readonly mode: TouchMode;
  readonly coarsePointer: boolean;
  readonly narrow: boolean;
}): TouchLayout {
  const touch = input.mode === "on" || (input.mode === "auto" && input.coarsePointer);
  return { touch, phone: touch && input.narrow, tablet: touch && !input.narrow };
}

export function useTouchLayout(): TouchLayout {
  const mode = useClientSettings((settings) => settings.touchMode);
  const coarsePointer = useMediaQuery(COARSE_POINTER_QUERY);
  const narrow = useMediaQuery(PHONE_WIDTH_QUERY);
  return resolveTouchLayout({ mode, coarsePointer, narrow });
}

/** `data-touch="phone" | "tablet"` on <html>, so CSS can size targets without prop drilling. */
export function useTouchLayoutRootAttribute(layout: TouchLayout): void {
  const value = layout.phone ? "phone" : layout.tablet ? "tablet" : null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the layout onto <html> so CSS outside React's tree can size targets
  useEffect(() => {
    const root = document.documentElement;
    if (value === null) {
      delete root.dataset.touch;
      return;
    }
    root.dataset.touch = value;
    return () => {
      delete root.dataset.touch;
    };
  }, [value]);
}
