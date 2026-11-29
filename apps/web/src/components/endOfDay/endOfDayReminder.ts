import type { AnyRouter } from "@tanstack/react-router";
import { msg } from "gt-react";

import { getClientSettings, subscribeClientSettings } from "../../hooks/useSettings";
import { m } from "../../i18n/messages";
import { hasDesktopNotifications } from "../../threadNotifications";
import { END_OF_DAY_PATH } from "../sidebar/mainAppLocation";
import { toastManager } from "../ui/toast";
import { nextReminderAt } from "@t3tools/client-runtime/personal/end-of-day";

// A timer that slept through the evening should not announce the summary the next morning.
const STALE_AFTER_MS = 60 * 60_000;

/**
 * One timeout to the next `endOfDayReminderTime`, rescheduled after it fires or when the
 * setting changes. Nothing runs while the setting is empty.
 */
export function startEndOfDayReminder(router: AnyRouter): () => void {
  let scheduledFor: string | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const open = () => {
    void router.navigate({ to: END_OF_DAY_PATH });
  };

  const present = () => {
    const title = m(msg("End-of-day summary ready"));
    const toastId = toastManager.add({
      type: "info",
      title,
      data: { hideCopyButton: true },
      actionProps: {
        children: m(msg("Open summary")),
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
    ) {
      return;
    }
    try {
      const notification = new Notification(title, { silent: true });
      notification.addEventListener("click", () => {
        notification.close();
        toastManager.close(toastId);
        window.focus();
        void window.desktopBridge?.revealWindow().catch(() => undefined);
        open();
      });
    } catch {
      // Some browsers expose Notification but reject desktop presentation.
    }
  };

  const schedule = (reminderTime: string, afterMs: number) => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
    scheduledFor = reminderTime;
    const at = nextReminderAt(Math.max(Date.now(), afterMs), reminderTime);
    if (at === null) return;
    timer = setTimeout(() => {
      timer = null;
      if (Date.now() - at < STALE_AFTER_MS) present();
      schedule(reminderTime, at);
    }, at - Date.now());
  };

  const sync = () => {
    const reminderTime = getClientSettings().endOfDayReminderTime;
    if (reminderTime !== scheduledFor) schedule(reminderTime, Date.now());
  };

  const unsubscribe = subscribeClientSettings(sync);
  sync();
  return () => {
    unsubscribe();
    if (timer !== null) clearTimeout(timer);
  };
}
