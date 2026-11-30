import type { ScopedThreadRef } from "@t3tools/contracts";
import { useThreadVisibleTurnItems } from "../state/entities";
import { threadReviewSummary } from "./threadReviewSummary";

/** Only an on-screen toast subscribes to the source request, never the whole sidebar. */
export function ThreadNotificationDescription(props: {
  refToThread: ScopedThreadRef;
  requestId: string | null;
  title: string;
  reason: string | null;
}) {
  const rows = useThreadVisibleTurnItems(props.refToThread);
  const summary = threadReviewSummary(rows, props.requestId)?.slice(0, 200) || props.reason;
  return (
    <>
      {props.title}
      {summary ? ` · ${summary}` : ""}
    </>
  );
}
