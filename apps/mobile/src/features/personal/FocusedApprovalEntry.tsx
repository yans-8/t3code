import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { PaneSheet } from "../../components/ui/PaneSheet";
import { FocusedApprovalContent } from "./FocusedApprovalContent";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useFocusedApprovalTarget, type FocusedApprovalTarget } from "./focused-approval-target";

interface Props {
  readonly origin: ScopedThreadRef;
  readonly originTitle: string;
  readonly compact?: boolean | undefined;
  readonly showEntry?: boolean | undefined;
  /** Captures the mounted reader and its input owner at the moment of interruption. */
  readonly captureReturn: () => () => void;
}

/** The target remains pinned until dismissal, including when its receipt clears the request. */
export function FocusedApprovalEntry({
  origin,
  originTitle,
  compact,
  showEntry,
  captureReturn,
}: Props) {
  const gt = useGT();
  const next = useFocusedApprovalTarget(showEntry === false ? null : origin);
  const [target, setTarget] = useState<FocusedApprovalTarget | null>(null);
  const [open, setOpen] = useState(false);
  const restore = useRef<(() => void) | null>(null);
  const shown = target ?? next;
  if (!shown) return null;

  const finished = () => {
    const returnToReader = restore.current;
    restore.current = null;
    setOpen(false);
    setTarget(null);
    returnToReader?.();
  };
  const canReviewNext =
    target !== null &&
    next !== null &&
    (target.ref.environmentId !== next.ref.environmentId ||
      target.ref.threadId !== next.ref.threadId ||
      target.draft.taskId !== next.draft.taskId);
  const label = gt("Review email to {recipient}", { recipient: shown.draft.to.join(", ") });
  return (
    <>
      {showEntry !== false ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}, ${shown.threadTitle}, ${shown.draft.subject}`}
          onPress={() => {
            if (!next || target) return;
            restore.current = captureReturn();
            setTarget(next);
            setOpen(true);
          }}
          className="min-h-[44px] flex-row items-center gap-2 rounded-xl bg-subtle px-3 py-1.5 active:opacity-70"
        >
          <SymbolView
            name="envelope.badge"
            size={18}
            tintColorClassName="accent-warning-foreground"
          />
          <View className="min-w-0 flex-1">
            <AppText
              className="font-t3-semibold text-sm text-foreground"
              numberOfLines={compact ? 1 : 2}
            >
              {label}
            </AppText>
            {compact ? null : (
              <AppText className="text-xs text-foreground-muted" numberOfLines={1}>
                {shown.threadTitle} · {shown.draft.subject}
              </AppText>
            )}
          </View>
          <SymbolView name="chevron.right" size={12} tintColorClassName="accent-foreground-muted" />
        </Pressable>
      ) : null}
      {target ? (
        <FocusedApprovalSheet
          target={target}
          originTitle={originTitle}
          open={open}
          onClose={() => setOpen(false)}
          onReviewNext={canReviewNext ? () => setTarget(next) : undefined}
          onFinished={finished}
        />
      ) : null}
    </>
  );
}

export function FocusedApprovalSheet({
  target,
  originTitle,
  open,
  onClose,
  onReviewNext,
  onFinished,
}: {
  readonly target: FocusedApprovalTarget;
  readonly originTitle: string;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onReviewNext?: (() => void) | undefined;
  readonly onFinished: () => void;
}) {
  const gt = useGT();
  return (
    <PaneSheet isOpen={open} detents={[1]} onDismiss={onFinished} onNativeDismiss={onFinished}>
      <FocusedApprovalContent
        key={JSON.stringify([
          scopedThreadKey(target.ref.environmentId, target.ref.threadId),
          target.draft.taskId,
        ])}
        target={target}
      />
      <View className="border-t border-border px-3 pb-safe">
        <View className="flex-row flex-wrap items-center justify-between gap-x-2">
          <Pressable
            accessibilityRole="button"
            onPress={onClose}
            className="min-h-11 min-w-0 flex-row items-center gap-2 py-1 active:opacity-70"
          >
            <SymbolView name="chevron.left" size={14} tintColorClassName="accent-foreground" />
            <AppText className="min-w-0 shrink font-t3-semibold text-sm text-foreground">
              {gt("Return to {thread}", { thread: originTitle })}
            </AppText>
          </Pressable>
          {onReviewNext ? (
            <Pressable
              accessibilityRole="button"
              onPress={onReviewNext}
              className="min-h-11 flex-row items-center gap-2 py-1 active:opacity-70"
            >
              <AppText className="font-t3-semibold text-sm text-primary">
                {gt("Review next")}
              </AppText>
              <SymbolView name="chevron.right" size={14} tintColorClassName="accent-primary" />
            </Pressable>
          ) : null}
        </View>
      </View>
    </PaneSheet>
  );
}
