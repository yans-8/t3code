import type { Notification, NotificationBehavior } from "expo-notifications";

import { extractAgentNotificationDeepLink, threadDeepLinkOnScreen } from "./notificationPayload";

const SHOW: NotificationBehavior = {
  shouldShowBanner: true,
  shouldShowList: true,
  shouldPlaySound: true,
  shouldSetBadge: false,
};

// While the microphone records, a sound (or an AirPods announcement) interrupts iOS's
// audio session and ends the dictation. Keep the alert in Notification Center only.
const QUIET: NotificationBehavior = {
  shouldShowBanner: false,
  shouldShowList: true,
  shouldPlaySound: false,
  shouldSetBadge: false,
};

const SUPPRESS: NotificationBehavior = {
  shouldShowBanner: false,
  shouldShowList: false,
  shouldPlaySound: false,
  shouldSetBadge: false,
};

export function foregroundNotificationBehavior(
  notification: Notification,
  deepLinkOnScreen: string | null,
  recording = false,
): NotificationBehavior {
  const target = extractAgentNotificationDeepLink({ notification });
  if (target !== null && threadDeepLinkOnScreen(target) === deepLinkOnScreen) {
    return SUPPRESS;
  }
  return recording ? QUIET : SHOW;
}
