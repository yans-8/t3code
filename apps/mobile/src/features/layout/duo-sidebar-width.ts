import { useAtomValue } from "@effect/atom-react";
import { AsyncResult } from "effect/reactivity";
import { createContext } from "react";

import type { DeviceType } from "../../lib/device-type";
import type { LayoutVariant } from "../../lib/layout";
import type { DuoSidebarWidth } from "../../persistence/mobile-preferences";
import { mobilePreferencesAtom, saveMobilePreferences } from "../../state/preferences";
import { useAtomCommand } from "../../state/use-atom-command";

/** Sidebar column widths on the unfolded Duo held sideways; expanded keeps the default width. */
export const DUO_SIDEBAR_NARROW_WIDTH = 180;
export const DUO_SIDEBAR_RAIL_WIDTH = 56;

/** What the sidebar column renders: full rows, one-line rows, or an icon rail. */
export const SidebarDensityContext = createContext<DuoSidebarWidth>("expanded");

/** The width choice applies only where the list sits beside a thread on the unfolded Duo. */
export function duoSidebarWidthApplies(input: {
  readonly deviceType: DeviceType;
  readonly variant: LayoutVariant;
  readonly width: number;
  readonly height: number;
}): boolean {
  return (
    input.deviceType === "duo-unfolded" &&
    input.variant === "expanded" &&
    input.width > input.height
  );
}

export function duoSidebarColumnWidth(mode: DuoSidebarWidth): number | null {
  return mode === "narrow"
    ? DUO_SIDEBAR_NARROW_WIDTH
    : mode === "rail"
      ? DUO_SIDEBAR_RAIL_WIDTH
      : null;
}

/** Each tap makes the sidebar narrower; from the rail it returns to the full list. */
export function nextDuoSidebarWidth(mode: DuoSidebarWidth): DuoSidebarWidth {
  return mode === "expanded" ? "narrow" : mode === "narrow" ? "rail" : "expanded";
}

/** The saved width, kept on this device only. */
export function useDuoSidebarWidthPreference() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const loaded = AsyncResult.isSuccess(preferences);
  const mode: DuoSidebarWidth = loaded
    ? (preferences.value.duoSidebarWidth ?? "expanded")
    : "expanded";
  const setMode = (next: DuoSidebarWidth) => {
    if (!loaded) return;
    void save({ transform: () => ({ duoSidebarWidth: next }) });
  };
  // Transforms read optimistic state so quick repeated taps each step once.
  const stepNarrower = () => {
    if (!loaded) return;
    void save({
      transform: (current) => ({
        duoSidebarWidth: nextDuoSidebarWidth(current.duoSidebarWidth ?? "expanded"),
      }),
    });
  };
  return { mode, setMode, stepNarrower } as const;
}
