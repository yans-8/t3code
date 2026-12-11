import {
  AuthOrchestrationOperateScope,
  CONVERSATION_SEARCH_QUERY_MAX_LENGTH,
  type ConversationSearchInput,
  type ConversationSearchResult,
  type EnvironmentId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { rankConversationSearchEntries } from "@t3tools/client-runtime/personal/conversation-search";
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
import { findForMessageMatch, openThreadFindOnQuery } from "./chat/threadFindStore";
import { HighlightedSearchText } from "./ThreadSearchMatch";
import { Spinner } from "./ui/spinner";
import { stackedThreadToast, toastManager } from "./ui/toast";

/** The value of this view's only group; the palette rebuilds the view live while it is open. */
export const CONVERSATION_SEARCH_GROUP = "conversation-search";

interface ConversationSearchEntry {
  readonly environmentId: EnvironmentId;
  readonly result: ConversationSearchResult;
}

interface ConversationSearchRun {
  /** Identifies one search, so a slower earlier one cannot replace a newer one's results. */
  readonly token: object;
  readonly query: string;
  readonly pending: boolean;
  readonly entries: ReadonlyArray<ConversationSearchEntry>;
  readonly failures: ReadonlyArray<{ environmentId: EnvironmentId; message: string }>;
}

const searchableQuery = (query: string) =>
  query.trim().slice(0, CONVERSATION_SEARCH_QUERY_MAX_LENGTH).trim();

function ConversationSearchResultLine(props: {
  readonly entry: ConversationSearchEntry;
  readonly query: string;
}) {
  const { result } = props.entry;
  return (
    <span className="block truncate">
      {result.snippet ? (
        <HighlightedSearchText
          text={result.snippet}
          ranges={findSearchTokenRanges(result.snippet, props.query)}
        />
      ) : (
        result.source
      )}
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
      (environment.serverConfig.environment.capabilities.conversationSearchLiveOnly === true ||
        environment.serverConfig.settings.conversationSearchCommand !== ""),
  );
  const permitted = useEnvironmentsWithScope(configured, AuthOrchestrationOperateScope);
  const searchable = configured.filter((environment) => permitted.has(environment.environmentId));
  const searchConversations = useAtomCommand(serverEnvironment.searchConversations, {
    reportFailure: false,
  });
  const openLink = useOpenLink(input.linkThreadRef);
  const [run, setRun] = useState<ConversationSearchRun | null>(null);

  const search = async (
    rawQuery: string,
    retry: ConversationSearchRun | null = null,
  ): Promise<void> => {
    const query = searchableQuery(rawQuery);
    const failedIds = new Set(retry?.failures.map((failure) => failure.environmentId));
    const targets = retry
      ? searchable.filter((host) => failedIds.has(host.environmentId))
      : searchable;
    if (query.length < 2 || targets.length === 0) return;
    const targetIds = new Set(targets.map((host) => host.environmentId));
    const token = {};
    const retainedEntries =
      retry?.entries.filter((entry) => !targetIds.has(entry.environmentId)) ?? [];
    const retainedFailures =
      retry?.failures.filter((failure) => !targetIds.has(failure.environmentId)) ?? [];
    setRun({
      token,
      query,
      pending: true,
      entries: retainedEntries,
      failures: retainedFailures,
    });
    const read = async (
      environment: (typeof targets)[number],
      request: ConversationSearchInput,
    ) => {
      const { environmentId } = environment;
      const response = await searchConversations({ environmentId, input: request });
      if (response._tag === "Success") {
        setRun((previous) =>
          previous?.token === token
            ? {
                ...previous,
                entries: [
                  ...previous.entries,
                  ...response.value.results.map((result) => ({ environmentId, result })),
                ],
              }
            : previous,
        );
        return;
      }
      const message = isAtomCommandInterrupted(response)
        ? gt`The search was interrupted.`
        : (thrownErrorMessage(squashAtomCommandFailure(response), m) ??
          gt`The search could not be run.`);
      const failure = {
        environmentId,
        message:
          searchable.length > 1
            ? gt`${{ environment: environment.label }}: ${{ message }}`
            : message,
      };
      setRun((previous) =>
        previous?.token === token &&
        !previous.failures.some((entry) => entry.environmentId === environmentId)
          ? { ...previous, failures: [...previous.failures, failure] }
          : previous,
      );
    };
    await Promise.all(
      targets.flatMap((environment) => {
        const config = environment.serverConfig!;
        const hasIndex = config.settings.conversationSearchCommand !== "";
        if (!hasIndex) return [read(environment, { query, liveOnly: true })];
        if (config.environment.capabilities.conversationSearchIndexedOnly !== true)
          return [read(environment, { query })];
        return [
          read(environment, { query, liveOnly: true }),
          read(environment, { query, indexedOnly: true }),
        ];
      }),
    );
    setRun((previous) => (previous?.token === token ? { ...previous, pending: false } : previous));
  };

  const openEntry = async (entry: ConversationSearchEntry, query: string): Promise<void> => {
    const { url, id } = entry.result;
    if (url === null) {
      if (id === null) return;
      await writeTextToClipboard(id);
      toastManager.add({ type: "success", title: gt`Copied the conversation's ID` });
      return;
    }
    const threadLink = parseThreadLinkHref(url);
    if (threadLink) {
      const environmentId = threadLink.environmentId ?? entry.environmentId;
      if (!environments.some((environment) => environment.environmentId === environmentId)) {
        toastManager.add(
          stackedThreadToast({
            type: "error",
            title: gt`Thread unavailable`,
            description: gt`That thread is on an environment this app is not connected to.`,
          }),
        );
        return;
      }
      const threadRef = scopeThreadRef(environmentId, threadLink.threadId);
      await navigate({
        to: "/$environmentId/$threadId",
        params: buildThreadRouteParams(threadRef),
      });
      const { snippet, messageId } = entry.result;
      if (messageId || snippet) {
        // For indexed results without a native location, use an excerpt to
        // distinguish this passage from other mentions of the same keywords.
        const excerpt = snippet
          ?.replace(/^(?:user|assistant):\s+/i, "")
          .split(/\s…\s|\n/u)
          .map((part) => part.trim())
          .sort((left, right) => right.length - left.length)[0];
        const find =
          !messageId && excerpt
            ? { query: excerpt.split(/\s+/).slice(0, 12).join(" ") }
            : findForMessageMatch(
                { snippet: snippet ?? "", ...(messageId ? { messageId } : {}) },
                query,
              );
        openThreadFindOnQuery(scopedThreadKey(threadRef), { ...find, highlightQuery: query });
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
      title: gt`Copied the link`,
      description: gt`T3 Code cannot open this kind of link, so it is on your clipboard.`,
    });
  };

  const view = (initialQuery: string): CommandPaletteView => ({
    addonIcon: <HistoryIcon className={ADDON_ICON_CLASS} />,
    groups: [{ value: CONVERSATION_SEARCH_GROUP, label: "", items: [] }],
    initialQuery,
  });

  if (searchable.length === 0 && !input.inView) {
    return { entryItem: null, queryItem: null, groups: [], emptyStateMessage: null } as const;
  }

  const entryItem: CommandPaletteSubmenuItem = {
    kind: "submenu",
    value: "action:search-conversations",
    title: gt`Search all conversations`,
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
          title: gt`Search all conversations for “${{ query: rootQuery }}”`,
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
  const retry = showsCurrentQuery && !run.pending && run.failures.length > 0 ? run : null;
  if (query.length >= 2 && (!showsCurrentQuery || run.pending || retry)) {
    const pending = run?.pending === true && showsCurrentQuery;
    const canRetry = retry?.failures.some(({ environmentId }) =>
      searchable.some((host) => host.environmentId === environmentId),
    );
    actionItems.push({
      kind: "action",
      value: "conversation-search:run",
      title: pending
        ? gt`Searching all conversations for “${{ query }}”…`
        : retry
          ? gt`Retry search for “${{ query }}”`
          : gt`Search all conversations for “${{ query }}”`,
      searchTerms: [],
      icon: pending ? (
        <Spinner size="md" tone="muted" aria-hidden />
      ) : (
        <HistoryIcon className={ITEM_ICON_CLASS} />
      ),
      keepOpen: true,
      ...(pending || (retry && !canRetry) ? { disabled: true } : {}),
      run: () => search(query, retry),
    });
  }
  for (const failure of showsCurrentQuery && !run.pending ? run.failures : []) {
    actionItems.push({
      kind: "action",
      value: `conversation-search:failure:${failure.environmentId}`,
      title: failure.message,
      searchTerms: [],
      icon: <TriangleAlertIcon className={ITEM_ICON_CLASS} />,
      disabled: true,
      run: async () => {},
    });
  }
  // Always present, so the open view keeps a group to be recognized by.
  groups.push({ value: CONVERSATION_SEARCH_GROUP, label: "", items: actionItems });

  const entries = showsCurrentQuery ? rankConversationSearchEntries(run.entries, run.query) : [];
  if (entries.length > 0 && run !== null) {
    groups.push({
      value: "conversation-search:results",
      label: gt`Conversations`,
      items: entries.map((entry, index): CommandPaletteActionItem => {
        const { result } = entry;
        const isThread = result.url !== null && parseThreadLinkHref(result.url) !== null;
        const timestamp = result.date
          ? formatRelativeTimeLabel(result.date, undefined, messages)
          : "";
        return {
          kind: "action",
          value: `conversation-search:result:${entry.environmentId}:${result.url ?? result.id ?? index}`,
          title: result.title,
          searchTerms: [],
          ...(result.snippet || (!isThread && result.source)
            ? {
                description: <ConversationSearchResultLine entry={entry} query={run.query} />,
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
      ? gt`Type what to look for, then press Enter to search every conversation.`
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
                title: gt`No conversations found`,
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
