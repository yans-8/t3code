import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react-native";
import { useRef, useState } from "react";
import { Pressable, View } from "react-native";

import { SymbolView } from "../../components/ui/AppSymbol";
import { AppText } from "../../components/ui/AppText";
import { PaneSheet } from "../../components/ui/PaneSheet";
import { FocusedApprovalContent } from "./FocusedApprovalContent";
import { useFocusedApprovalTarget, type FocusedApprovalTarget } from "./focused-approval-target";

interface Props {
  readonly origin: ScopedThreadRef;
  readonly originTitle: string;
  /** Captures the mounted reader and its input owner at the moment of interruption. */
  readonly captureReturn: () => () => void;
}

/** The target remains pinned until dismissal, including when its receipt clears the request. */
export function FocusedApprovalEntry({ origin, originTitle, captureReturn }: Props) {
  const gt = useGT();
  const next = useFocusedApprovalTarget(origin);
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
  const label = gt("Review email to {recipient}", { recipient: shown.draft.to.join(", ") });
  return (
    <>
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
          <AppText className="font-t3-semibold text-sm text-foreground" numberOfLines={2}>
            {label}
          </AppText>
          <AppText className="text-xs text-foreground-muted" numberOfLines={1}>
            {shown.threadTitle} · {shown.draft.subject}
          </AppText>
        </View>
        <SymbolView name="chevron.right" size={12} tintColorClassName="accent-foreground-muted" />
      </Pressable>
      {target ? (
        <FocusedApprovalSheet
          target={target}
          originTitle={originTitle}
          open={open}
          onClose={() => setOpen(false)}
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
  onFinished,
}: {
  readonly target: FocusedApprovalTarget;
  readonly originTitle: string;
  readonly open: boolean;
  readonly onClose: () => void;
  readonly onFinished: () => void;
}) {
  const gt = useGT();
  return (
    <PaneSheet isOpen={open} detents={[1]} onDismiss={onFinished} onNativeDismiss={onFinished}>
      <View className="border-b border-border px-3 pt-3">
        <Pressable
          accessibilityRole="button"
          onPress={onClose}
          className="min-h-[44px] flex-row items-center gap-2 py-1 active:opacity-70"
        >
          <SymbolView name="chevron.left" size={14} tintColorClassName="accent-foreground" />
          <AppText className="min-w-0 flex-1 font-t3-semibold text-base text-foreground">
            {gt("Return to {thread}", { thread: originTitle })}
          </AppText>
        </Pressable>
      </View>
      <FocusedApprovalContent target={target} />
    </PaneSheet>
  );
}
