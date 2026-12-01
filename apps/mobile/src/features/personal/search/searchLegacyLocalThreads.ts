import * as DateTime from "effect/DateTime";
import { executeAtomQuery, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { type ConversationSearchResult, type EnvironmentId } from "@t3tools/contracts";
import { threadLinkHref } from "@t3tools/shared/threadLinks";
import { appAtomRegistry } from "../../../state/atom-registry";
import { orchestrationEnvironment } from "../../../state/orchestration";
import { environmentThreadShells } from "../../../state/threads";

export async function searchLegacyLocalThreads(
  environmentId: EnvironmentId,
  query: string,
  signal: AbortSignal,
): Promise<ReadonlyArray<ConversationSearchResult>> {
  const response = await executeAtomQuery(
    appAtomRegistry,
    orchestrationEnvironment.threadSearch({ environmentId, input: { query } }),
    { signal, reportFailure: false },
  );
  if (response._tag !== "Success") throw squashAtomCommandFailure(response);
  const shells = appAtomRegistry.get(
    environmentThreadShells.environmentThreadIndexAtom(environmentId),
  );
  const results = new Map<string, ConversationSearchResult>();
  const words = query.toLowerCase().trim().split(/\s+/u);
  for (const shell of shells.values()) {
    if (!words.every((word) => shell.title.toLowerCase().includes(word))) continue;
    results.set(shell.id, {
      id: shell.id,
      title: shell.title,
      source: "T3 Code",
      date: DateTime.formatIso(shell.updatedAt),
      snippet: null,
      url: threadLinkHref({ environmentId, threadId: shell.id }),
    });
  }
  for (const match of response.value.matches) {
    results.set(match.threadId, {
      id: match.threadId,
      title: shells.get(match.threadId)?.title ?? match.snippet,
      source: "T3 Code",
      date: match.messageCreatedAt,
      snippet: match.snippet,
      url: threadLinkHref({ environmentId, threadId: match.threadId }),
      ...(match.messageId ? { messageId: match.messageId } : {}),
    });
  }
  return Array.from(results.values()).slice(0, 50);
}
