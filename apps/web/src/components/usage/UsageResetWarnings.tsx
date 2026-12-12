import { usageResetChangeDelay, usageResetIsVisible } from "@t3tools/shared/usageResetDeadlines";
import { useGT, useMessages } from "gt-react";
import { AlertTriangleIcon } from "lucide-react";
import { useEffect, useState } from "react";

import { Alert, AlertDescription, AlertTitle } from "../ui/alert";
import {
  RESET_MINUTE,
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
      for (const deadline of deadlines) {
        next = Math.min(next, usageResetChangeDelay(deadline, current));
      }
      if (Number.isFinite(next)) timer = setTimeout(tick, Math.min(next, 2 ** 31 - 1));
    };
    tick();
    return () => clearTimeout(timer);
  }, [deadlines]);

  const upcoming = deadlines.filter((deadline) => usageResetIsVisible(deadline, now));
  if (upcoming.length === 0) return null;
  return (
    <div className="space-y-2" role="group" aria-label={gt`Upcoming usage resets`}>
      {upcoming.map((deadline) => {
        const action = usageResetAction(deadline, m);
        return (
          <Alert
            key={deadline.key}
            role="presentation"
            variant={
              deadline.kind === "refill" || deadline.kind === "opportunity"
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
              {action ? ` · ${action}` : null}
            </AlertDescription>
          </Alert>
        );
      })}
    </div>
  );
}
