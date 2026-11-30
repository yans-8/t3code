import { useAtomValue } from "@effect/atom-react";
import {
  emailRevisionHistory,
  emailVersion,
  type AtlasEmailDraft,
  type EmailDraft,
} from "@t3tools/client-runtime/personal/email-cards";
import {
  collectSuperhumanReceipts,
  isApprovedEmailCommand,
  readAtlasCommandOutcome,
  receiptForEmail,
} from "@t3tools/client-runtime/personal/email-send-outcome";
import type { OrchestrationV2ProjectedTurnItem, ScopedThreadRef } from "@t3tools/contracts";
import { useIsFocused } from "@react-navigation/native";
import { createContext, useContext, useMemo, type ReactNode } from "react";

import { useTurnItemDetail } from "../../../state/queries";
import { environmentThreadDetails } from "../../../state/threads";

const EvidenceContext = createContext<{
  readonly threadRef: ScopedThreadRef;
  readonly revisions: ReturnType<typeof emailRevisionHistory>;
  readonly commands: readonly OrchestrationV2ProjectedTurnItem[];
  readonly receipts: ReturnType<typeof collectSuperhumanReceipts>;
} | null>(null);

export function EmailSendEvidence(props: {
  readonly threadRef: ScopedThreadRef | null;
  readonly children: ReactNode;
  readonly localOnly?: boolean;
}) {
  return props.threadRef === null ? (
    props.children
  ) : (
    <ThreadEmailSendEvidence threadRef={props.threadRef} localOnly={props.localOnly === true}>
      {props.children}
    </ThreadEmailSendEvidence>
  );
}

function ThreadEmailSendEvidence(props: {
  readonly threadRef: ScopedThreadRef;
  readonly children: ReactNode;
  readonly localOnly?: boolean;
}) {
  const visible = useAtomValue(
    environmentThreadDetails.timelineVisibleTurnItemsAtom(props.threadRef),
  );
  const rows = useMemo(
    () =>
      props.localOnly
        ? visible.filter(
            (row) => row.visibility === "local" && row.sourceThreadId === props.threadRef.threadId,
          )
        : visible,
    [visible, props.localOnly, props.threadRef.threadId],
  );
  const commands = useMemo(
    () => rows.filter(({ item }) => item.type === "command_execution"),
    [rows],
  );
  const receipts = useMemo(() => collectSuperhumanReceipts(rows), [rows]);
  const revisions = useMemo(
    () =>
      emailRevisionHistory(
        rows.flatMap(({ item }) =>
          item.type === "assistant_message" && !item.streaming ? [item.text] : [],
        ),
      ),
    [rows],
  );
  const value = useMemo(
    () => ({ threadRef: props.threadRef, commands, receipts, revisions }),
    [props.threadRef, commands, receipts, revisions],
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
  const finished =
    command?.status === "completed" ||
    command?.status === "failed" ||
    command?.status === "interrupted" ||
    command?.status === "cancelled";
  const detail = useTurnItemDetail(
    focused && evidence && execution && finished && command.outputOmitted
      ? { environmentId: evidence.threadRef.environmentId, row: execution }
      : null,
  );
  const fetched = detail.data?.item;
  const outcome =
    atlas === null
      ? evidence
        ? receiptForEmail(evidence.receipts, draft)
        : null
      : command
        ? readAtlasCommandOutcome(fetched?.type === "command_execution" ? fetched : command, atlas)
        : null;
  const versions = atlas ? evidence?.revisions.get(atlas.taskId) : undefined;
  const index =
    versions?.findLastIndex((version) => emailVersion(draft) === emailVersion(version)) ?? -1;
  const latest = versions?.at(-1);
  const superseded = (candidate: EmailDraft) => {
    const newest = candidate.taskId ? evidence?.revisions.get(candidate.taskId)?.at(-1) : undefined;
    return !!newest && emailVersion(newest) !== emailVersion(candidate);
  };
  const requiresReview = (candidate: AtlasEmailDraft) =>
    (evidence?.revisions.get(candidate.taskId)?.length ?? 0) > 1;
  const reusedCode =
    atlas != null &&
    !!versions?.some(
      (version) => version.code === atlas.code && emailVersion(version) !== emailVersion(atlas),
    );
  return {
    outcome: reusedCode ? null : outcome,
    reusedCode,
    requiresReview,
    hasExecution: command !== null,
    findExecution,
    previous: index > 0 ? versions?.[index - 1] : undefined,
    superseded,
    latest,
  };
}
