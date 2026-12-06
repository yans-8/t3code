import { useState } from "react";

import type { NeedsYouEntry } from "./nextNeedsYou";

/** Keep new arrivals out of a list someone is scanning. Resolved rows always leave the queue. */
export function useStableReviewQueue(live: readonly NeedsYouEntry[], scope: string | null) {
  const [held, setHeld] = useState<{
    readonly scope: string | null;
    readonly keys: readonly string[];
    readonly reading: string;
  } | null>(null);
  const current = new Map(live.map((item) => [item.key, item]));
  const heldHere = held?.scope === scope && current.has(held.reading) ? held : null;
  if (held !== null && heldHere === null) setHeld(null);
  const visible = heldHere === null ? live : heldHere.keys.flatMap((key) => current.get(key) ?? []);
  return {
    visible,
    incoming: live.length - visible.length,
    hold: (key: string) => {
      if (!current.has(key) || heldHere?.reading === key) return;
      setHeld({ scope, reading: key, keys: heldHere?.keys ?? live.map((item) => item.key) });
    },
    reveal: () => setHeld(null),
  };
}
