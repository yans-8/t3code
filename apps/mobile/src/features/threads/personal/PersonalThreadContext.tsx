import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { createContext, useContext } from "react";

/** A message the long-press sheet acts on. */
export interface MessageActionTarget {
  readonly messageId: string;
  /** The turn item id a pin follows; the message id when the item is not projected yet. */
  readonly itemId: string;
  readonly role: "user" | "assistant";
  readonly text: string;
  readonly streaming: boolean;
}

/**
 * What the thread screen lends the feed for Yan's thread features: posting a user message (email
 * cards, recording follow-ups), quoting into the composer (Reply) and opening a message's sheet.
 * Absent where the feed renders outside a thread screen, which shows the cards without actions.
 */
export interface PersonalThreadActions {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly threadKey: string;
  readonly canOperate: boolean;
  /** Posts `text` as the user's next message; false when it could not be queued. */
  readonly send: (text: string) => Promise<boolean>;
  /** Puts a Markdown quote at the start of the composer draft and focuses it. */
  readonly quoteIntoComposer: (quote: string) => void;
  readonly openMessageActions: (target: MessageActionTarget) => void;
}

export const PersonalThreadContext = createContext<PersonalThreadActions | null>(null);

export function usePersonalThreadActions(): PersonalThreadActions | null {
  return useContext(PersonalThreadContext);
}
