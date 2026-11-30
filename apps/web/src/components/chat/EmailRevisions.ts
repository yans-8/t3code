import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts";
import { createContext } from "react";
import { findEmailDrafts, type EmailDraft } from "./EmailCard.logic";

function family(draft: EmailDraft) {
  return draft.taskId ? `task:${draft.taskId}` : draft.thread ? `mail:${draft.thread}` : null;
}

function edition(draft: EmailDraft) {
  return JSON.stringify([
    draft.code,
    draft.thread,
    draft.subject,
    draft.to,
    draft.cc,
    draft.bcc,
    draft.attachments,
    draft.body,
    draft.send,
  ]);
}

const noDrafts: readonly EmailDraft[] = [];
const parsed = new WeakMap<object, readonly EmailDraft[]>();
export function collectEmailRevisions(rows: readonly OrchestrationV2ProjectedTurnItem[]) {
  const families = new Map<string, EmailDraft[]>();
  for (const { item } of rows) {
    if (item.type !== "assistant_message" || item.streaming) continue;
    let drafts = parsed.get(item);
    if (!drafts) {
      drafts = /(?:`{3,}|~{3,})[ \t]*email\b/i.test(item.text)
        ? findEmailDrafts(item.text)
        : noDrafts;
      parsed.set(item, drafts);
    }
    for (const draft of drafts) {
      const id = family(draft);
      if (!id) continue;
      const history = families.get(id) ?? [];
      const last = history.at(-1);
      if (!last || edition(last) !== edition(draft)) history.push(draft);
      families.set(id, history);
    }
  }
  return families;
}

export const EmailRevisions = createContext(collectEmailRevisions([]));

export function emailRevision(
  history: ReturnType<typeof collectEmailRevisions>,
  draft: EmailDraft,
) {
  const versions = history.get(family(draft) ?? "") ?? [];
  const current = edition(draft);
  const index = versions.findLastIndex((candidate) => edition(candidate) === current);
  return {
    previous: index > 0 ? versions[index - 1] : undefined,
    superseded: index >= 0 && index < versions.length - 1,
    ambiguousCode:
      draft.code !== null &&
      versions.some((candidate) => candidate.code === draft.code && edition(candidate) !== current),
  };
}

export function changedWords(previous: string, current: string) {
  const oldWords = previous.match(/\s+|\S+/g) ?? [];
  const newWords = current.match(/\s+|\S+/g) ?? [];
  let start = 0;
  while (start < oldWords.length && start < newWords.length && oldWords[start] === newWords[start])
    start++;
  let tail = 0;
  while (
    tail < oldWords.length - start &&
    tail < newWords.length - start &&
    oldWords[oldWords.length - 1 - tail] === newWords[newWords.length - 1 - tail]
  )
    tail++;
  return {
    before: newWords.slice(0, start).join(""),
    removed: oldWords.slice(start, oldWords.length - tail).join(""),
    added: newWords.slice(start, newWords.length - tail).join(""),
    after: newWords.slice(newWords.length - tail).join(""),
  };
}
