import {
  RESET_MINUTE,
  usageResetIsVisible,
  type UsageResetDeadline,
} from "@t3tools/shared/usageResetDeadlines";
import { msg, useMessages } from "gt-react-native";
import { View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import type { MessageResolver } from "../../i18n/messages";
import { cn } from "../../lib/cn";

// Kept apart from the Usage limits view so Needs you can show the same cards without loading it.

function usageResetMessage(deadline: UsageResetDeadline, now: number, resolve: MessageResolver) {
  const minutes = Math.ceil((deadline.at - now) / RESET_MINUTE);
  if (deadline.kind === "opportunity") return resolve(msg`Use your fresh weekly quota`);
  if (deadline.kind === "expiry") {
    return resolve(msg`Banked reset expires in ${{ minutes }} min`);
  }
  if (deadline.kind === "global") return resolve(msg`Global reset in ${{ minutes }} min`);
  return resolve(msg`Quota refills in ${{ minutes }} min`);
}

export function Callout({
  tone,
  title,
  description,
}: {
  readonly tone: "info" | "warning" | "error";
  readonly title: string;
  readonly description?: string;
}) {
  return (
    <View
      accessible
      accessibilityRole="alert"
      className={cn(
        "flex-row items-start gap-2 rounded-xl border px-3.5 py-3",
        tone === "error"
          ? "border-danger-border bg-danger"
          : tone === "warning"
            ? "border-warning-border bg-warning"
            : "border-border-subtle bg-grouped-card",
      )}
    >
      <SymbolView
        name="exclamationmark.triangle"
        size={15}
        tintColorClassName={
          tone === "error"
            ? "accent-danger-foreground"
            : tone === "warning"
              ? "accent-warning-foreground"
              : "accent-icon-muted"
        }
      />
      <View className="min-w-0 flex-1 gap-0.5">
        <Text
          className={cn(
            "text-sm font-t3-medium",
            tone === "error"
              ? "text-danger-foreground"
              : tone === "warning"
                ? "text-warning-foreground"
                : "text-foreground",
          )}
        >
          {title}
        </Text>
        {description ? <Text className="text-xs text-foreground-muted">{description}</Text> : null}
      </View>
    </View>
  );
}

export function UsageResetWarnings({
  deadlines,
  now,
}: {
  readonly deadlines: readonly UsageResetDeadline[];
  readonly now: number;
}) {
  const m = useMessages();
  const upcoming = deadlines.filter((deadline) => usageResetIsVisible(deadline, now));
  if (upcoming.length === 0) return null;
  return (
    <View className="gap-2">
      {upcoming.map((deadline) => (
        <Callout
          key={deadline.key}
          tone={
            deadline.kind === "refill" || deadline.kind === "opportunity"
              ? "info"
              : deadline.at - now <= 5 * RESET_MINUTE
                ? "error"
                : "warning"
          }
          title={usageResetMessage(deadline, now, m)}
          description={
            deadline.kind === "opportunity"
              ? m(
                  msg`${{ account: deadline.label }} · Prioritize useful work in the first day or two. If you’re nearly out and the next free refill is still days away, consider using a banked reset.`,
                )
              : deadline.label
          }
        />
      ))}
    </View>
  );
}
