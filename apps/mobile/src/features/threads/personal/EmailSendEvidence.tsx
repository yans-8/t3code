import { useAtomValue } from "@effect/atom-react";
import type { AtlasEmailDraft, EmailDraft } from "@t3tools/client-runtime/personal/email-cards";
import {
  collectSuperhumanReceipts,
  isApprovedEmailCommand,
  readEmailSendOutcome,
  receiptForEmail,
} from "@t3tools/client-runtime/personal/email-send-outcome";
import type { OrchestrationV2ProjectedTurnItem, ScopedThreadRef } from "@t3tools/contracts";
import { useIsFocused } from "@react-navigation/native";
import { createContext, useContext, useMemo, type ReactNode } from "react";

import { useTurnItemDetail } from "../../../state/queries";
import { environmentThreadDetails } from "../../../state/threads";

const EvidenceContext = createContext<{
  readonly threadRef: ScopedThreadRef;
  readonly commands: readonly OrchestrationV2ProjectedTurnItem[];
  readonly receipts: ReturnType<typeof collectSuperhumanReceipts>;
} | null>(null);

export function EmailSendEvidence(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly children: ReactNode;
}) {
  return props.threadRef === null ? (
    props.children
  ) : (
    <ThreadEmailSendEvidence threadRef={props.threadRef}>{props.children}</ThreadEmailSendEvidence>
  );
}

function ThreadEmailSendEvidence(props: {
  readonly threadRef: ScopedThreadRef;
  readonly children: ReactNode;
}) {
  const rows = useAtomValue(environmentThreadDetails.timelineVisibleTurnItemsAtom(props.threadRef));
  const commands = useMemo(
    () => rows.filter(({ item }) => item.type === "command_execution"),
    [rows],
  );
  const receipts = useMemo(() => collectSuperhumanReceipts(rows), [rows]);
  const value = useMemo(
    () => ({ threadRef: props.threadRef, commands, receipts }),
    [props.threadRef, commands, receipts],
  );
  return <EvidenceContext value={value}>{props.children}</EvidenceContext>;
}

export function useEmailSendEvidence(draft: EmailDraft, atlas: AtlasEmailDraft | null) {
  const evidence = useContext(EvidenceContext);
  const focused = useIsFocused();
  const findExecution = (candidate: AtlasEmailDraft) =>
    evidence?.commands.findLast(
      ({ item }) =>
        item.type === "command_execution" && isApprovedEmailCommand(item.input, candidate),
    );
  const execution = atlas === null ? undefined : findExecution(atlas);
  const command = execution?.item.type === "command_execution" ? execution.item : null;
  const success =
    command?.status === "completed" &&
    (command.exitCode === undefined || command.exitCode === 0) &&
    command.outputIndicatesFailure !== true;
  const detail = useTurnItemDetail(
    focused && evidence && execution && success && command.outputOmitted
      ? { environmentId: evidence.threadRef.environmentId, row: execution }
      : null,
  );
  const fetched = detail.data?.item;
  const outcome =
    atlas === null
      ? evidence
        ? receiptForEmail(evidence.receipts, draft)
        : null
      : success
        ? readEmailSendOutcome(
            fetched?.type === "command_execution" ? fetched.output : command.output,
            atlas,
          )
        : null;
  return { outcome, hasExecution: command !== null, findExecution };
}
