import { formatNeedsYouBadge } from "@t3tools/client-runtime/personal/needs-you";
import { useMemo } from "react";

import { useNeedsYouCount } from "./needs-you-state";
import { PERSONAL_SHELL } from "./personal-shell";

const NO_BADGES: Readonly<Record<string, string>> = {};

/** Badge text by workspace tab: the Needs you count on its tab, in the personal shell. */
export function usePersonalTabBadges(): Readonly<Record<string, string>> {
  const count = useNeedsYouCount();
  const badge = PERSONAL_SHELL ? formatNeedsYouBadge(count) : null;
  return useMemo(() => (badge === null ? NO_BADGES : { needsYou: badge }), [badge]);
}
