import {
  AuthOrchestrationOperateScope,
  CONVERSATION_SEARCH_QUERY_MAX_LENGTH,
  type ConversationSearchResult,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { findSearchTokenRanges } from "@t3tools/shared/paletteSearch";
import { parseThreadLinkHref } from "@t3tools/shared/threadLinks";
import { useNavigate } from "@tanstack/react-router";
import { useGT, useMessages } from "gt-react";
import {
  ClipboardCopyIcon,
  ExternalLinkIcon,
  HistoryIcon,
  MessageSquareIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useState } from "react";

import { useOpenLink } from "../browser/useOpenLink";
import { isWebUrl } from "../browser/webUrl";
import { writeTextToClipboard } from "../hooks/useCopyToClipboard";
import { m } from "../i18n/messages";
import { readLocalApi } from "../localApi";
import { useEnvironments } from "../state/environments";
import { serverEnvironment } from "../state/server";
import { useEnvironmentsWithScope } from "../state/session";
import { useAtomCommand } from "../state/use-atom-command";
import { buildThreadRouteParams } from "../threadRoutes";
import { formatRelativeTimeLabel } from "../timestampFormat";
import {
  ADDON_ICON_CLASS,
  ITEM_ICON_CLASS,
  type CommandPaletteActionItem,
  type CommandPaletteGroup,
  type CommandPaletteSubmenuItem,
  type CommandPaletteView,
} from "./CommandPalette.logic";
import { openThreadFindOnQuery } from "./chat/threadFindStore";
import { HighlightedSearchText } from "./ThreadSearchMatch";
import { Spinner } from "./ui/spinner";
import { stackedThreadToast, toastManager } from "./ui/toast";

/** The value of this view's only group; the palette rebuilds the view live while it is open. */
export const CONVERSATION_SEARCH_GROUP = "conversation-search";

interface ConversationSearchEntry {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly result: ConversationSearchResult;
}

interface ConversationSearchRun {
  /** Identifies one search, so a slower earlier one cannot replace a newer one's results. */
  readonly token: object;
  readonly query: string;
  readonly pending: boolean;
  readonly entries: ReadonlyArray<ConversationSearchEntry>;
  readonly failures: ReadonlyArray<string>;
}

const searchableQuery = (query: string) =>
  query.trim().slice(0, CONVERSATION_SEARCH_QUERY_MAX_LENGTH).trim();

function ConversationSearchResultLine(props: {
  readonly entry: ConversationSearchEntry;
  readonly query: string;
  readonly showEnvironment: boolean;
}) {
  const { result } = props.entry;
  const context = [result.source, props.showEnvironment ? props.entry.environmentLabel : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <span className="block truncate">
      {context}
      {context && result.snippet ? " · " : null}
      {result.snippet ? (
        <HighlightedSearchText
          text={result.snippet}
          ranges={findSearchTokenRanges(result.snippet, props.query)}
        />
      ) : null}
    </span>
  );
}

/**
 * Search across tools through each environment's `conversationSearchCommand`. A search runs
 * only when asked (Enter or a click on the search row), never per keystroke: each run starts a
 * program on the host and may spend money there.
 */
export function useCommandPaletteConversationSearch(input: {
  readonly query: string;
  readonly inView: boolean;
  /** Links open as links from this thread would, honoring the browser setting. */
  readonly linkThreadRef: ScopedThreadRef | null;
  readonly openView: (view: CommandPaletteView) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigate = useNavigate();
  const { environments } = useEnvironments();
  const configured = environments.filter(
    (environment) =>
      environment.connection.phase === "connected" &&
      environment.serverConfig?.environment.capabilities.conversationSearch === true &&
      environment.serverConfig.settings.conversationSearchCommand !== "",
  );
  const permitted = useEnvironmentsWithScope(configured, AuthOrchestrationOperateScope);
  const searchable = configured.filter((environment) => permitted.has(environment.environmentId));
  const searchConversations = useAtomCommand(serverEnvironment.searchConversations, {
    reportFailure: false,
  });
  const openLink = useOpenLink(input.linkThreadRef);
  const [run, setRun] = useState<ConversationSearchRun | null>(null);

  const search = async (rawQuery: string): Promise<void> => {
    const query = searchableQuery(rawQuery);
    if (query.length < 2 || searchable.length === 0) return;
    const token = {};
    setRun((previous) => ({
      token,
      query,
      pending: true,
      entries: previous?.query === query ? previous.entries : [],
      failures: [],
    }));
    const responses = await Promise.all(
      searchable.map(async (environment) => ({
        environment,
        response: await searchConversations({
          environmentId: environment.environmentId,
          input: { query },
        }),
      })),
    );
    const entries: ConversationSearchEntry[] = [];
    const failures: string[] = [];
    for (const { environment, response } of responses) {
      if (isAtomCommandInterrupted(response)) continue;
      if (response._tag === "Success") {
        for (const result of response.value.results) {
          entries.push({
            environmentId: environment.environmentId,
            environmentLabel: environment.label,
            result,
          });
        }
        continue;
      }
      const message =
        thrownErrorMessage(squashAtomCommandFailure(response), m) ??
        gt("The search could not be run.");
      failures.push(
        searchable.length > 1
          ? gt("{environment}: {message}", { environment: environment.label, message })
          : message,
      );
    }
    setRun((previous) =>
      previous?.token === token ? { token, query, pending: false, entries, failures } : previous,
    );
  };

  const openEntry = async (entry: ConversationSearchEntry, query: string): Promise<void> => {
    const { url, id } = entry.result;
    if (url === null) {
      if (id === null) return;
      await writeTextToClipboard(id);
      toastManager.add({ type: "success", title: gt("Copied the conversation's ID") });
      return;
    }
    const threadLink = parseThreadLinkHref(url);
    if (threadLink) {
      const environmentId = threadLink.environmentId ?? entry.environmentId;
      if (!environments.some((environment) => environment.environmentId === environmentId)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt("Thread unavailable"),
            description: gt("That thread is on an environment this app is not connected to."),
          }),
        );
        return;
      }
      const threadRef = scopeThreadRef(environmentId, threadLink.threadId);
      await navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(threadRef),
      });
      if (
        query.trim().length > 1 &&
        entry.result.snippet?.toLowerCase().includes(query.toLowerCase())
      ) {
        openThreadFindOnQuery(scopedThreadKey(threadRef), { query });
      }
      return;
    }
    if (isWebUrl(url)) {
      await openLink(url);
      return;
    }
    // Another app's own link; the desktop app opens only the link shapes it knows.
    const api = readLocalApi();
    const opened = api
      ? await api.shell.openExternal(url).then(
          () => true,
          () => false,
        )
      : false;
    if (opened) return;
    await writeTextToClipboard(url);
    toastManager.add({
      type: "info",
      title: gt("Copied the link"),
      description: gt("T3 Code cannot open this kind of link, so it is on your clipboard."),
    });
  };

  const view = (initialQuery: string): CommandPaletteView => ({
    addonIcon: <HistoryIcon className={ADDON_ICON_CLASS} />,
    groups: [{ value: CONVERSATION_SEARCH_GROUP, label: "", items: [] }],
    initialQuery,
  });

  if (searchable.length === 0) {
    return { entryItem: null, queryItem: null, groups: [], emptyStateMessage: null } as const;
  }

  const entryItem: CommandPaletteSubmenuItem = {
    kind: "submenu",
    value: "action:search-conversations",
    title: gt("Search all conversations"),
    searchTerms: [
      "search all conversations",
      "past conversations",
      "conversation history",
      "transcripts",
      "claude",
      "codex",
    ],
    icon: <HistoryIcon className={ITEM_ICON_CLASS} />,
    ...view(""),
  };

  const rootQuery = searchableQuery(input.query);
  const queryItem: CommandPaletteActionItem | null =
    rootQuery.length >= 2 && !input.inView
      ? {
          kind: "action",
          value: "action:search-conversations-for-query",
          title: gt("Search all conversations for “{query}”", { query: rootQuery }),
          searchTerms: [],
          icon: <HistoryIcon className={ITEM_ICON_CLASS} />,
          keepOpen: true,
          run: async () => {
            input.openView(view(rootQuery));
            await search(rootQuery);
          },
        }
      : null;

  const query = searchableQuery(input.query);
  const showsCurrentQuery = run !== null && run.query === query;
  const groups: CommandPaletteGroup[] = [];
  const actionItems: CommandPaletteActionItem[] = [];
  if (query.length >= 2 && !(showsCurrentQuery && !run.pending)) {
    const pending = run?.pending === true && showsCurrentQuery;
    actionItems.push({
      kind: "action",
      value: "conversation-search:run",
      title: pending
        ? gt("Searching all conversations for “{query}”…", { query })
        : gt("Search all conversations for “{query}”", { query }),
      searchTerms: [],
      icon: pending ? (
        <Spinner size="md" tone="muted" aria-hidden />
      ) : (
        <HistoryIcon className={ITEM_ICON_CLASS} />
      ),
      keepOpen: true,
      ...(pending ? { disabled: true } : {}),
      run: () => search(query),
    });
  }
  for (const failure of run?.pending === false ? run.failures : []) {
    actionItems.push({
      kind: "action",
      value: `conversation-search:failure:${failure}`,
      title: failure,
      searchTerms: [],
      icon: <TriangleAlertIcon className={ITEM_ICON_CLASS} />,
      disabled: true,
      run: async () => {},
    });
  }
  // Always present, so the open view keeps a group to be recognized by.
  groups.push({ value: CONVERSATION_SEARCH_GROUP, label: "", items: actionItems });

  const entries = run?.entries ?? [];
  const environmentIds = new Set(entries.map((entry) => entry.environmentId));
  const showEnvironment = environmentIds.size > 1;
  if (entries.length > 0 && run !== null) {
    groups.push({
      value: "conversation-search:results",
      label: gt("Conversations"),
      items: entries.map((entry, index): CommandPaletteActionItem => {
        const { result } = entry;
        const isThread = result.url !== null && parseThreadLinkHref(result.url) !== null;
        const timestamp = result.date
          ? formatRelativeTimeLabel(result.date, undefined, messages)
          : "";
        return {
          kind: "action",
          value: `conversation-search:result:${index}`,
          title: result.title,
          searchTerms: [],
          ...(result.source || result.snippet
            ? {
                description: (
                  <ConversationSearchResultLine
                    entry={entry}
                    query={run.query}
                    showEnvironment={showEnvironment}
                  />
                ),
              }
            : {}),
          ...(timestamp ? { timestamp } : {}),
          icon: isThread ? (
            <MessageSquareIcon className={ITEM_ICON_CLASS} />
          ) : result.url !== null ? (
            <ExternalLinkIcon className={ITEM_ICON_CLASS} />
          ) : (
            <ClipboardCopyIcon className={ITEM_ICON_CLASS} />
          ),
          ...(result.url === null && result.id === null ? { disabled: true } : {}),
          run: () => openEntry(entry, run.query),
        };
      }),
    });
  }

  const emptyStateMessage =
    query.length < 2
      ? gt("Type what to look for, then press Enter to search every conversation.")
      : null;
  const noResults =
    showsCurrentQuery && !run.pending && run.entries.length === 0 && run.failures.length === 0;

  return {
    entryItem,
    queryItem,
    groups: noResults
      ? [
          ...groups,
          {
            value: "conversation-search:empty",
            label: "",
            items: [
              {
                kind: "action",
                value: "conversation-search:none",
                title: gt("No conversations found"),
                searchTerms: [],
                icon: <HistoryIcon className={ITEM_ICON_CLASS} />,
                disabled: true,
                run: async () => {},
              } satisfies CommandPaletteActionItem,
            ],
          },
        ]
      : groups,
    emptyStateMessage,
  } as const;
}
