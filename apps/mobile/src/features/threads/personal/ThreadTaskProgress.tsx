import { useAtomValue } from "@effect/atom-react";
import { taskProgress } from "@t3tools/client-runtime/personal/reply-cards";
import type { RunId, ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppText } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { environmentThreadDetails } from "../../../state/threads";

export function ThreadTaskProgress({
  target,
  runId,
}: {
  readonly target: ScopedThreadRef;
  readonly runId: RunId;
}) {
  const gt = useGT();
  const steps = useAtomValue(environmentThreadDetails.quietThreadAtom(target), (thread) => {
    const projection = thread?.projection;
    if (!projection) return null;
    const latest = projection.plans.findLast(
      (plan) => plan.runId === runId && plan.kind === "todo_list" && plan.status !== "superseded",
    );
    return latest?.kind === "todo_list" ? latest.steps : null;
  });
  const [expanded, setExpanded] = useState(false);
  const progress = steps ? taskProgress(steps) : null;
  if (!steps || !progress) return null;
  const { done, total, current } = progress;
  return (
    <View className="rounded-2xl border border-border bg-card px-3 py-1">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        accessibilityLabel={gt`Tasks, ${{ done }} of ${{ total }} done`}
        onPress={() => setExpanded(!expanded)}
        className="min-h-11 justify-center gap-1.5 py-1.5"
      >
        <View className="flex-row items-center gap-2">
          <AppText
            className="min-w-0 flex-1 font-t3-medium text-sm text-foreground"
            numberOfLines={1}
          >
            {current ?? gt`All tasks done`}
          </AppText>
          <AppText className="text-xs tabular-nums text-foreground-muted">
            {gt`${{ done }} of ${{ total }}`}
          </AppText>
          <SymbolView
            name={expanded ? "chevron.up" : "chevron.down"}
            size={12}
            tintColorClassName="accent-foreground-muted"
          />
        </View>
        <View accessible={false} className="h-1.5 overflow-hidden rounded-full bg-subtle">
          <View
            className="h-full rounded-full bg-primary"
            style={{ width: `${Math.round((done / total) * 100)}%` }}
          />
        </View>
      </Pressable>
      {expanded ? (
        <ScrollView
          style={{ maxHeight: 160 }}
          keyboardShouldPersistTaps="handled"
          nestedScrollEnabled
        >
          {steps.map((step) => (
            <View key={step.id} className="flex-row items-start gap-2 pb-2">
              <AppText
                className="text-sm text-foreground-muted"
                accessibilityLabel={
                  step.status === "completed"
                    ? gt`Completed`
                    : step.status === "running"
                      ? gt`In progress`
                      : gt`Pending`
                }
              >
                {step.status === "completed" ? "✓" : step.status === "running" ? "●" : "○"}
              </AppText>
              <AppText className="flex-1 text-sm text-foreground">{step.text}</AppText>
            </View>
          ))}
        </ScrollView>
      ) : null}
    </View>
  );
}
