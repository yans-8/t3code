import type { AtomRegistry } from "effect/reactivity";
import type { AnyRouter } from "@tanstack/react-router";
import { collectHttpQuotaSources, collectLimitAccounts } from "@t3tools/shared/usageLimits";
import { msg } from "gt-react";

import { getClientSettings } from "../../hooks/useSettings";
import { m } from "../../i18n/messages";
import { environmentPresentations } from "../../state/presentation";
import { hasDesktopNotifications } from "../../threadNotifications";
import { toastManager } from "../ui/toast";
import {
  collectUsageResetDeadlines,
  RESET_MINUTE,
  usageResetMessage,
  usageResetAction,
  type UsageResetDeadline,
} from "./usageResetDeadlines";

export function startUsageResetNotifications(
  registry: AtomRegistry.AtomRegistry,
  router: AnyRouter,
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let deadlines: UsageResetDeadline[] = [];
  const delivered = new Map<string, { minutes: number; at: number }>();

  const open = () => void router.navigate({ to: "/usage", search: { view: "limits" } });

  const present = (deadline: UsageResetDeadline, now: number) => {
    const title = usageResetMessage(deadline, now, m);
    const action = usageResetAction(deadline, m);
    const description = action ? `${deadline.label} · ${action}` : deadline.label;
    const toastId = toastManager.add({
      type: deadline.kind === "refill" || deadline.kind === "opportunity" ? "info" : "warning",
      title,
      description,
      timeout: 12_000,
      data: { hideCopyButton: true },
      actionProps: {
        children: m(msg("View limits")),
        onClick: () => {
          toastManager.close(toastId);
          open();
        },
      },
    });
    if (
      (document.visibilityState === "visible" && document.hasFocus()) ||
      !hasDesktopNotifications(getClientSettings().notificationMode) ||
      typeof Notification === "undefined" ||
      Notification.permission !== "granted"
    )
      return;

    try {
      const notification = new Notification(title, {
        body: description,
        tag: `usage-reset:${deadline.key}`,
      });
      notification.addEventListener("click", () => {
        notification.close();
        toastManager.close(toastId);
        window.focus();
        void window.desktopBridge?.revealWindow().catch(() => undefined);
        open();
      });
    } catch {
      // Some browsers expose Notification but decline desktop presentation.
    }
  };

  const schedule = () => {
    clearTimeout(timer);
    const now = Date.now();
    let next = Infinity;
    for (const [key, record] of delivered) {
      if (record.at <= now) delivered.delete(key);
    }
    for (const deadline of deadlines) {
      const remaining = deadline.at - now;
      if (remaining <= 0) continue;
      const minutes = deadline.reminderMinutes.find((value) => remaining <= value * RESET_MINUTE);
      if (minutes !== undefined && minutes < (delivered.get(deadline.key)?.minutes ?? Infinity)) {
        delivered.set(deadline.key, { minutes, at: deadline.at });
        present(deadline, now);
      }
      for (const threshold of deadline.reminderMinutes) {
        const at = deadline.at - threshold * RESET_MINUTE;
        if (at > now) next = Math.min(next, at);
      }
    }
    if (Number.isFinite(next)) timer = setTimeout(schedule, Math.min(next - now, 2 ** 31 - 1));
  };

  const unsubscribe = registry.subscribe(
    environmentPresentations.presentationsWithProvidersAtom,
    (presentations) => {
      deadlines = collectUsageResetDeadlines(
        collectLimitAccounts(presentations),
        collectHttpQuotaSources(presentations),
      );
      schedule();
    },
    { immediate: true },
  );
  return () => {
    unsubscribe();
    clearTimeout(timer);
  };
}
