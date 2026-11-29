import {
  emailCardKey,
  emailDraftsInMarkdown,
  isAtlasDraft,
  isEmailFenceLanguage,
  parseEmailBlock,
  uniqueAtlasDrafts,
} from "@t3tools/client-runtime/personal/email-cards";
import type { ReactElement } from "react";

import { EmailCard } from "./EmailCard";

/**
 * Renders a reply's finished ```email fences as cards. The last Atlas card of a message with two
 * or more carries Approve all; a reply still streaming shows its cards without actions.
 */
export function emailCodeBlockRenderer(markdown: string, streaming: boolean) {
  return (block: {
    readonly language: string;
    readonly code: string;
    readonly isComplete: boolean;
  }): ReactElement | undefined => {
    if (!isEmailFenceLanguage(block.language) || !block.isComplete) return undefined;
    const draft = parseEmailBlock(block.code);
    if (draft === null) return undefined;
    const atlasDrafts = streaming ? [] : uniqueAtlasDrafts(emailDraftsInMarkdown(markdown));
    const isLastAtlasDraft =
      isAtlasDraft(draft) &&
      atlasDrafts.length >= 2 &&
      emailCardKey(atlasDrafts.at(-1)!) === emailCardKey(draft);
    return (
      <EmailCard
        key={emailCardKey(draft)}
        draft={draft}
        actionsHidden={streaming}
        approveAllDrafts={isLastAtlasDraft ? atlasDrafts : null}
      />
    );
  };
}
