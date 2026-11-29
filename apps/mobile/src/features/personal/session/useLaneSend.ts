import { AuthOrchestrationOperateScope, CommandId, MessageId } from "@t3tools/contracts";
import type { ScopedThreadRef } from "@t3tools/contracts";

import { uuidv4 } from "../../../lib/uuid";
import { useEnvironmentScope } from "../../../state/session";
import { enqueueThreadOutboxMessage } from "../../../state/thread-outbox";

/**
 * Posts a user message into a lane's thread through the outbox, which delivers it once the
 * environment takes it and queues it behind a running turn. Null without permission to.
 */
export function useLaneSend(threadRef: ScopedThreadRef): ((text: string) => Promise<void>) | null {
  const canOperate = useEnvironmentScope(threadRef.environmentId, AuthOrchestrationOperateScope);
  if (!canOperate) return null;
  return (text) =>
    enqueueThreadOutboxMessage({
      environmentId: threadRef.environmentId,
      threadId: threadRef.threadId,
      messageId: MessageId.make(uuidv4()),
      commandId: CommandId.make(uuidv4()),
      text,
      attachments: [],
      dispatchMode: "queue",
      createdAt: new Date().toISOString(),
    });
}
