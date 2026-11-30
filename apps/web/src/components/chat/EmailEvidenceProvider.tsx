import type { ScopedThreadRef } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { useQuietThreadVisibleTurnItems, useTimelineVisibleTurnItems } from "../../state/entities";
import {
  EmailSendCommands,
  SuperhumanReceipts,
  collectSuperhumanReceipts,
} from "./EmailSendOutcome";
import { EmailRevisions, collectEmailRevisions } from "./EmailRevisions";

export function EmailEvidenceProvider(props: {
  threadRef: ScopedThreadRef | null;
  children: ReactNode;
}) {
  const rows = useQuietThreadVisibleTurnItems(props.threadRef).filter(
    (row) => row.sourceThreadId === props.threadRef?.threadId,
  );
  const timeline = useTimelineVisibleTurnItems(props.threadRef);
  const commands = rows.filter(
    ({ item }) => item.type === "command_execution" && item.input.includes("send_approved.py"),
  );
  return (
    <EmailSendCommands value={commands}>
      <SuperhumanReceipts value={collectSuperhumanReceipts(rows)}>
        <EmailRevisions
          value={collectEmailRevisions(
            timeline.filter((row) => row.sourceThreadId === props.threadRef?.threadId),
          )}
        >
          {props.children}
        </EmailRevisions>
      </SuperhumanReceipts>
    </EmailSendCommands>
  );
}
