import { useNavigation } from "@react-navigation/native";
import { providerClients } from "@t3tools/client-runtime/provider-clients";
import { collectHttpQuotaSources, collectLimitAccounts } from "@t3tools/shared/usageLimits";
import type { UsageResetDeadline } from "@t3tools/shared/usageResetDeadlines";
import { useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Pressable } from "react-native";

import { environmentPresentations } from "../../state/presentation";
import { useAtomValueWhileVisible } from "../home/home-route-visibility";
import { openSettings } from "../settings/settings-navigation";
import { UsageResetWarnings } from "../usage/UsageResetWarnings";
import {
  alertingResetDeadlines,
  needsYouResetDeadlines,
  nextResetChange,
} from "./needs-you-usage-resets";

/**
 * Wall time that changes only when a deadline enters the alert window or a shown minute passes.
 * Nothing is fetched, and nothing runs while no reset is near.
 */
function useResetClock(times: string, active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Schedules the next visible countdown change.
  useEffect(() => {
    if (!active) return;
    const deadlines = JSON.parse(times) as Pick<UsageResetDeadline, "at" | "kind">[];
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tick = () => {
      const current = Date.now();
      setNow(current);
      const next = nextResetChange(deadlines, current);
      if (next !== null) timer = setTimeout(tick, Math.min(next - current, 2 ** 31 - 1));
    };
    tick();
    return () => clearTimeout(timer);
  }, [times, active]);
  return now;
}

export function NeedsYouUsageResets({ visible }: { readonly visible: boolean }) {
  const gt = useGT();
  const navigation = useNavigation();
  const presentations = useAtomValueWhileVisible(
    environmentPresentations.presentationsWithProvidersAtom,
    visible,
  );
  const deadlines = needsYouResetDeadlines(
    collectLimitAccounts(presentations),
    collectHttpQuotaSources(presentations),
    (driver) => providerClients.get(driver)?.label ?? driver,
  );
  const now = useResetClock(
    JSON.stringify(deadlines.map(({ at, kind }) => ({ at, kind }))),
    visible,
  );
  const alerting = alertingResetDeadlines(deadlines, now);
  if (alerting.length === 0) return null;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityHint={gt`Opens usage limits`}
      className="px-5 py-2 active:opacity-70"
      onPress={() => openSettings(navigation, "SettingsUsage")}
    >
      <UsageResetWarnings deadlines={alerting} now={now} />
    </Pressable>
  );
}
