import { useAtomValue } from "@effect/atom-react";
import { emailVersion, type EmailDraft } from "@t3tools/client-runtime/personal/email-cards";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { recordFocusedApprovalReceipt } from "./focused-approval-target";
import { useGT } from "gt-react-native";
import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, type ScrollViewInstance, View } from "react-native";

import { AppText } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { appAtomRegistry } from "../../state/atom-registry";
import { readEnvironmentScope } from "../../state/session";
import { environmentThreadDetails } from "../../state/threads";
import { EmailCard } from "../threads/personal/EmailCard";
import { EmailSendEvidence } from "../threads/personal/EmailSendEvidence";
import { PersonalThreadContext } from "../threads/personal/PersonalThreadContext";
import {
  latestFocusedApprovalForTask,
  type FocusedApprovalTarget,
} from "./focused-approval-version";
import { LaneMarkdown } from "./session/LaneMarkdown";
import { useLaneSend } from "./session/useLaneSend";

/** The review has its own subscription and outbox destination throughout presentation. */
export function FocusedApprovalContent({ target }: { readonly target: FocusedApprovalTarget }) {
  const gt = useGT();
  const [showSource, setShowSource] = useState(false);
  const [reviewed, setReviewed] = useState(target);
  const scroll = useRef<ScrollViewInstance>(null);
  const { ref } = target;
  const onConfirmed = useCallback(
    (draft: EmailDraft) => recordFocusedApprovalReceipt(ref, draft),
    [ref],
  );
  const rowsAtom = environmentThreadDetails.timelineVisibleTurnItemsAtom(ref);
  const rows = useAtomValue(rowsAtom);
  const statusAtom = environmentThreadDetails.statusAtom(ref);
  const status = useAtomValue(statusAtom);
  const current = useMemo(
    () => latestFocusedApprovalForTask(rows, target.draft.taskId),
    [rows, target.draft.taskId],
  );
  const sendToOwner = useLaneSend(ref);
  const version = emailVersion(reviewed.draft);
  const changed = current !== null && emailVersion(current.draft) !== version;
  const canOperate = status === "live" && current !== null && !changed && sendToOwner !== null;
  const send = async (instruction: string) => {
    if (
      !canOperate ||
      sendToOwner === null ||
      appAtomRegistry.get(statusAtom) !== "live" ||
      !readEnvironmentScope(ref.environmentId, AuthOrchestrationOperateScope)
    )
      return false;

    // Re-read on the press. A new reply can land after this card rendered.
    const latest = latestFocusedApprovalForTask(appAtomRegistry.get(rowsAtom), target.draft.taskId);
    if (!latest || emailVersion(latest.draft) !== version) return false;
    return sendToOwner(instruction).then(
      () => true,
      () => false,
    );
  };

  const layout = (body: ReactNode, actions: ReactNode) => (
    <>
      <ScrollView
        ref={scroll}
        className="min-h-0 flex-1"
        contentInsetAdjustmentBehavior="automatic"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 16, gap: 8 }}
      >
        <AppText textRole="headline" accessibilityRole="header">
          {target.threadTitle}
        </AppText>
        <Pressable
          className="min-h-[44px] flex-row items-center gap-2"
          accessibilityRole="button"
          accessibilityState={{ expanded: showSource }}
          onPress={() => setShowSource(!showSource)}
        >
          <SymbolView
            name={showSource ? "chevron.down" : "chevron.right"}
            size={13}
            tintColorClassName="accent-foreground-muted"
          />
          <AppText textRole="body">{gt("Source message")}</AppText>
        </Pressable>
        {showSource ? <LaneMarkdown markdown={reviewed.sourceText} /> : null}
        {status === "deleted" || (status === "live" && current === null) ? (
          <AppText textRole="footnote">{gt("This approval is no longer available.")}</AppText>
        ) : status !== "live" ? (
          <AppText textRole="footnote">{gt("Waiting for the latest draft…")}</AppText>
        ) : null}
        {body}
      </ScrollView>
      {!changed && actions ? <View className="shrink-0">{actions}</View> : null}
    </>
  );

  return (
    <>
      <EmailSendEvidence threadRef={ref} localOnly>
        <PersonalThreadContext
          value={{
            environmentId: ref.environmentId,
            threadId: ref.threadId,
            threadKey: scopedThreadKey(ref.environmentId, ref.threadId),
            canOperate,
            send,
            // Only the email card consumes this context inside the review.
            quoteIntoComposer: () => {},
            openMessageActions: () => {},
          }}
        >
          <EmailCard
            key={version}
            draft={reviewed.draft}
            approveAllDrafts={null}
            renderReviewLayout={layout}
            onConfirmed={onConfirmed}
          />
        </PersonalThreadContext>
      </EmailSendEvidence>
      {current && changed ? (
        <Pressable
          className="mx-4 mb-2 min-h-[44px] justify-center rounded-xl bg-secondary px-3 py-2"
          accessibilityRole="button"
          onPress={() => {
            setReviewed({ ...target, ...current });
            scroll.current?.scrollTo({ y: 0, animated: false });
          }}
        >
          <AppText textRole="body">{gt("Review revised email")}</AppText>
        </Pressable>
      ) : null}
    </>
  );
}
