import { useGT, useMessages } from "gt-react";
import { AlertTriangleIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import {
  RESET_MINUTE,
  RESET_WARNING_WINDOW,
  usageResetMessage,
  usageResetAction,
  type UsageResetDeadline,
} from "./usageResetDeadlines";

export function UsageResetWarnings({ deadlines }: { deadlines: readonly UsageResetDeadline[] }) {
  const [now, setNow] = useState(Date.now);
  const m = useMessages();
  const gt = useGT();

  // The countdown follows wall time between user-initiated quota refreshes.
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Schedule the next visible countdown change.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const current = Date.now();
      setNow(current);
      let next = Infinity;
      for (const { at } of deadlines) {
        const remaining = at - current;
        if (remaining <= 0) continue;
        const delay =
          remaining > RESET_WARNING_WINDOW
            ? remaining - RESET_WARNING_WINDOW
            : remaining % RESET_MINUTE || RESET_MINUTE;
        next = Math.min(next, delay);
      }
      if (Number.isFinite(next)) timer = setTimeout(tick, Math.min(next, 2 ** 31 - 1));
    };
    tick();
    return () => clearTimeout(timer);
  }, [deadlines]);

  const upcoming = deadlines.filter(({ at }) => at > now && at - now <= RESET_WARNING_WINDOW);
  if (upcoming.length === 0) return null;
  return (
    <div className="space-y-2" role="group" aria-label={gt("Upcoming usage resets")}>
      {upcoming.map((deadline) => (
        <Alert
          key={deadline.key}
          role="presentation"
          variant={
            deadline.kind === "refill"
              ? "info"
              : deadline.at - now <= 5 * RESET_MINUTE
                ? "error"
                : "warning"
          }
        >
          <AlertTriangleIcon className="size-4" aria-hidden="true" />
          <AlertTitle>{usageResetMessage(deadline, now, m)}</AlertTitle>
          <AlertDescription>
            {deadline.label}
            {usageResetAction(deadline, m) ? ` · ${usageResetAction(deadline, m)}` : null}
          </AlertDescription>
        </Alert>
      ))}
    </div>
  );
}
