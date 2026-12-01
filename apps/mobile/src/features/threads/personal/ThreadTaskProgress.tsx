import { useAtomValue } from "@effect/atom-react";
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
  if (!steps?.length) return null;
  const done = steps.filter((step) => step.status === "completed").length;
  const current =
    steps.find((step) => step.status === "running") ??
    steps.find((step) => step.status === "pending");
  return (
    <View className="rounded-xl bg-card px-3 py-1">
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        className="min-h-11 flex-row items-center gap-2"
      >
        <SymbolView
          name="checkmark.circle"
          size={16}
          tintColorClassName="accent-foreground-muted"
        />
        <AppText className="min-w-0 flex-1 text-sm text-foreground" numberOfLines={1}>
          {current
            ? gt("Tasks {done}/{total} · {current}", {
                done,
                total: steps.length,
                current: current.text,
              })
            : gt("Tasks {done}/{total}", { done, total: steps.length })}
        </AppText>
        <SymbolView
          name={expanded ? "chevron.up" : "chevron.down"}
          size={14}
          tintColorClassName="accent-foreground-muted"
        />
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
                    ? gt("Completed")
                    : step.status === "running"
                      ? gt("In progress")
                      : gt("Pending")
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
