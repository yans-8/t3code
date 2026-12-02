import { useAtomValue } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  canSearchConversations,
  conversationSearchResultAction,
  searchableConversationQuery,
} from "@t3tools/client-runtime/personal/conversation-search";
import {
  isAtomCommandInterrupted,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  AuthOrchestrationOperateScope,
  type ConversationSearchResult,
  type EnvironmentId,
  type ProjectId,
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { Sheet } from "../../../components/ui/Sheet";
import { m } from "../../../i18n/messages";
import { useNowMinuteMs } from "../../../lib/clock";
import { cn } from "../../../lib/cn";
import { tryCopyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { tryOpenExternalUrl } from "../../../lib/openExternalUrl";
import { relativeTime } from "../../../lib/time";
import { threadLinkHref } from "@t3tools/shared/threadLinks";
import { requestThreadMessageJump } from "../../threads/threadMessageJump";
import { scopedThreadKey } from "../../../lib/scopedEntities";
import { searchLegacyLocalThreads } from "./searchLegacyLocalThreads";
import { useStableCallback } from "../../../lib/useStableCallback";
import { appAtomRegistry } from "../../../state/atom-registry";
import { environmentProjects } from "../../../state/projects";
import { environmentServerConfigsAtom, serverEnvironment } from "../../../state/server";
import { useEnvironmentsWithScope } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
import {
  createNewTaskDraft,
  setComposerDraftText,
  waitForComposerDraftsLoaded,
} from "../../../state/use-composer-drafts";
import { useWorkspaceEnvironments } from "../../../state/workspace";
import { useSelectWorkspaceDetail } from "../../layout/workspace/useSelectWorkspaceDetail";
import { useWorkspaceTabs } from "../../layout/workspace/WorkspaceTabsContext";

interface SearchEntry {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly result: ConversationSearchResult;
}

interface SearchRun {
  readonly query: string;
  readonly pending: boolean;
  readonly entries: ReadonlyArray<SearchEntry>;
  readonly index?: string;
  readonly failures: ReadonlyArray<string>;
}

const WEB_URL_RE = /^https?:\/\//i;

/** Connected environments whose server runs a conversation search command. */
function useSearchableEnvironments() {
  const environments = useWorkspaceEnvironments();
  const configs = useAtomValue(environmentServerConfigsAtom);
  const configured = useMemo(
    () =>
      environments.flatMap((environment) => {
        const config = configs.get(environment.environmentId);
        return environment.connectionState === "connected" && config !== undefined
          ? [
              {
                environmentId: environment.environmentId,
                label: environment.environmentLabel,
                indexed:
                  config.environment.capabilities.conversationSearch === true &&
                  config.settings.conversationSearchCommand !== "",
                liveOnly: config.environment.capabilities.conversationSearchLiveOnly === true,
              },
            ]
          : [];
      }),
    [configs, environments],
  );
  const permitted = useEnvironmentsWithScope(configured, AuthOrchestrationOperateScope);
  return configured.filter((environment) => permitted.has(environment.environmentId));
}

function formatPreviewDate(isoDate: string | null): string | null {
  if (isoDate === null) return null;
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

function ConversationPreviewSheet(props: {
  readonly entry: SearchEntry;
  readonly onClose: () => void;
  readonly onContinueInT3: (
    entry: SearchEntry,
    environmentId: EnvironmentId,
    projectId: ProjectId,
  ) => Promise<void>;
}) {
  const gt = useGT();
  const { entry } = props;
  const projects = useAtomValue(environmentProjects.projectsAtom).filter(
    (project) => project.archivedAt == null,
  );
  const hosts = useWorkspaceEnvironments();
  const [choosing, setChoosing] = useState(false);
  const [destination, setDestination] = useState<{
    environmentId: EnvironmentId;
    projectId: ProjectId;
  } | null>(null);
  const project = destination
    ? projects.find(
        (p) => p.id === destination.projectId && p.environmentId === destination.environmentId,
      )
    : projects.find((p) => p.environmentId === entry.environmentId);
  const label = (p: (typeof projects)[number]) =>
    p.title +
    " · " +
    (hosts.find((h) => h.environmentId === p.environmentId)?.environmentLabel ?? p.environmentId);
  const { result } = entry;
  const action = conversationSearchResultAction(result, entry.environmentId);
  const formattedDate = formatPreviewDate(result.date);
  const copyValue =
    result.id ??
    (action.kind === "copy-id" ? action.id : action.kind === "link" ? action.url : null);
  const webUrl = action.kind === "link" && WEB_URL_RE.test(action.url) ? action.url : null;
  const [copied, setCopied] = useState(false);

  return (
    <Sheet title={result.source || gt("Conversation")} onClose={props.onClose}>
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        contentContainerStyle={{ padding: 16, gap: 14 }}
      >
        <View className="gap-2">
          <View className="flex-row flex-wrap items-center gap-2">
            {result.source ? (
              <View className="rounded-full bg-secondary px-2.5 py-0.5">
                <Text className="text-xs font-t3-medium text-foreground-secondary">
                  {result.source}
                </Text>
              </View>
            ) : null}
            {formattedDate ? (
              <Text className="text-xs text-foreground-muted">{formattedDate}</Text>
            ) : null}
          </View>
          <Text selectable className="text-lg font-t3-semibold text-foreground">
            {result.title}
          </Text>
        </View>

        {result.snippet ? (
          <View className="rounded-xl bg-card p-3.5">
            <Text selectable className="text-sm leading-5 text-foreground-secondary">
              {result.snippet}
            </Text>
          </View>
        ) : null}

        <View className="gap-2.5 pt-1">
          <Pressable
            accessibilityRole="button"
            onPress={() =>
              project
                ? void props.onContinueInT3(entry, project.environmentId, project.id)
                : setChoosing(true)
            }
            className="min-h-11 flex-row items-center justify-center gap-2 rounded-xl bg-primary px-4"
            style={({ pressed }) => ({ opacity: pressed ? 0.75 : 1 })}
          >
            <SymbolView
              name="square.and.pencil"
              size={15}
              tintColorClassName="accent-primary-foreground"
              type="monochrome"
            />
            <Text className="text-sm font-t3-semibold text-primary-foreground">
              {project
                ? gt("Continue in {destination}", { destination: label(project) })
                : gt("Choose destination")}
            </Text>
          </Pressable>

          {project && projects.length > 1 ? (
            <Pressable
              accessibilityRole="button"
              className="min-h-[44px] justify-center"
              onPress={() => setChoosing(!choosing)}
            >
              <Text>{gt("Change project")}</Text>
            </Pressable>
          ) : null}
          {choosing && projects.length === 0 ? (
            <Text>{gt("Add a project to start a new thread.")}</Text>
          ) : null}
          {choosing &&
            projects.map((p) => (
              <Pressable
                accessibilityRole="button"
                className="min-h-[44px] justify-center"
                key={p.environmentId + ":" + p.id}
                onPress={() => {
                  setDestination({ environmentId: p.environmentId, projectId: p.id });
                  setChoosing(false);
                }}
              >
                <Text>{label(p)}</Text>
              </Pressable>
            ))}
          {copyValue !== null ? (
            <Pressable
              accessibilityRole="button"
              onPress={async () => {
                if (await tryCopyTextWithHaptic(copyValue, { target: "conversation-id" })) {
                  setCopied(true);
                }
              }}
              className="min-h-11 flex-row items-center justify-center gap-2 rounded-xl bg-secondary px-4"
              style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
            >
              <SymbolView
                name={copied ? "checkmark" : "doc.on.doc"}
                size={15}
                tintColorClassName="accent-foreground"
                type="monochrome"
              />
              <Text className="text-sm font-t3-medium text-foreground">
                {copied ? gt("Copied") : result.id !== null ? gt("Copy ID") : gt("Copy link")}
              </Text>
            </Pressable>
          ) : null}

          {webUrl !== null ? (
            <Pressable
              accessibilityRole="button"
              onPress={() => void tryOpenExternalUrl(webUrl)}
              className="min-h-11 flex-row items-center justify-center gap-2 rounded-xl bg-secondary px-4"
              style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
            >
              <SymbolView
                name="arrow.up.right"
                size={15}
                tintColorClassName="accent-foreground"
                type="monochrome"
              />
              <Text className="text-sm font-t3-medium text-foreground">{gt("Open link")}</Text>
            </Pressable>
          ) : null}
        </View>
      </ScrollView>
    </Sheet>
  );
}

/**
 * Search the shared transcript index once and collect live matches from each connected host on submit.
 * T3 results open in-app; non-T3 results open a preview sheet to read or continue in T3.
 */
export function ConversationSearchPanel(props: {
  readonly query: string;
  readonly onOpenThread: (params: ReactNavigation.RootParamList["Thread"]) => void;
}) {
  const gt = useGT();
  const messages = useMessages();
  const allEnvironments = useWorkspaceEnvironments();
  const searchable = useSearchableEnvironments();
  const searchConversations = useAtomCommand(serverEnvironment.searchConversations, {
    reportFailure: false,
  });
  const selectDetail = useSelectWorkspaceDetail();
  const workspace = useWorkspaceTabs();
  const [run, setRun] = useState<SearchRun | null>(null);
  const [previewEntry, setPreviewEntry] = useState<SearchEntry | null>(null);
  const startingEntry = useRef<SearchEntry | null>(null);
  const activeSearch = useRef<{ query: string; controller: AbortController } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- cancel asynchronous panel work when the panel unmounts
  useLayoutEffect(
    () => () => {
      startingEntry.current = null;
      activeSearch.current?.controller.abort();
      activeSearch.current = null;
    },
    [],
  );
  const nowMs = useNowMinuteMs();
  const query = searchableConversationQuery(props.query);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- stops host work and clears the spinner when the user edits a submitted query
  useLayoutEffect(() => {
    const active = activeSearch.current;
    if (active === null || active.query === query) return;
    activeSearch.current = null;
    active.controller.abort();
    setRun(null);
  }, [query]);
  const connectedEnvironmentIds = useMemo(
    () =>
      new Set(
        allEnvironments
          .filter((environment) => environment.connectionState === "connected")
          .map((environment) => environment.environmentId),
      ),
    [allEnvironments],
  );

  const search = useStableCallback(async () => {
    if (searchable.length === 0 || !canSearchConversations(query)) return;
    if (activeSearch.current?.query === query) return;
    activeSearch.current?.controller.abort();
    const request = { query, controller: new AbortController() };
    activeSearch.current = request;
    setRun({ query, pending: true, entries: [], failures: [] });
    const entries: SearchEntry[] = [];
    const failures: string[] = [];
    let index: string | undefined;
    const seen = new Set<string>();
    let indexedHost: EnvironmentId | null = null;
    const add = (environment: (typeof searchable)[number], result: ConversationSearchResult) => {
      const action = conversationSearchResultAction(result, environment.environmentId);
      const key =
        action.kind === "thread"
          ? threadLinkHref(action)
          : (result.url ?? result.id ?? JSON.stringify([result.source, result.title, result.date]));
      if (seen.has(key)) {
        if (result.messageId) {
          const existing = entries.findIndex((entry) => {
            const previous = conversationSearchResultAction(entry.result, entry.environmentId);
            return previous.kind === "thread" && threadLinkHref(previous) === key;
          });
          if (existing >= 0)
            entries[existing] = {
              environmentId: environment.environmentId,
              environmentLabel: environment.label,
              result,
            };
        }
        return;
      }
      seen.add(key);
      entries.push({
        environmentId: environment.environmentId,
        environmentLabel: environment.label,
        result,
      });
    };
    for (const environment of searchable.filter((host) => host.indexed)) {
      const response = await searchConversations(
        { environmentId: environment.environmentId, input: { query } },
        { signal: request.controller.signal },
      );
      // The transport may settle an old call after cancellation. Never fall back to another
      // host or publish its result after the user has moved on.
      if (activeSearch.current !== request) return;
      if (isAtomCommandInterrupted(response)) continue;
      if (response._tag === "Success") {
        index = environment.label;
        failures.length = 0;
        indexedHost = environment.environmentId;
        for (const result of response.value.results) add(environment, result);
        break;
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
    // Older combined-search hosts may return index rows alone. Their normal thread search fills in local matches without rerunning the index.
    const secondary = searchable.filter(
      (host) => host.environmentId !== indexedHost || !host.liveOnly,
    );
    let liveSucceeded = false;
    const readLive = async (host: (typeof searchable)[number]) => {
      if (!host.liveOnly)
        return searchLegacyLocalThreads(host.environmentId, query, request.controller.signal);
      const response = await searchConversations(
        { environmentId: host.environmentId, input: { query, liveOnly: true } },
        { signal: request.controller.signal },
      );
      if (response._tag !== "Success") throw squashAtomCommandFailure(response);
      return response.value.results;
    };
    const live = await Promise.all(
      secondary.map((host) =>
        readLive(host).then(
          (rows) => ({ host, rows, error: null }),
          (error: unknown) => ({
            host,
            rows: null,
            error: thrownErrorMessage(error, m) ?? gt("The search could not be run."),
          }),
        ),
      ),
    );
    if (activeSearch.current !== request) return;
    for (const result of live) {
      if (result.rows) {
        liveSucceeded = true;
        for (const row of result.rows) add(result.host, row);
      } else
        failures.push(
          gt("{environment}: {message}", { environment: result.host.label, message: result.error }),
        );
    }
    const missedIndex = searchable.some((host) => host.indexed) && index === undefined;
    activeSearch.current = null;
    setRun({
      query,
      pending: false,
      entries,
      ...(index === undefined ? {} : { index }),
      failures:
        (missedIndex || (index === undefined && !liveSucceeded)) && failures.length === 0
          ? [gt("Search was interrupted. Try again.")]
          : failures,
    });
  });

  const searchSubmitRevision = workspace?.searchSubmitRevision;
  const lastSubmitRevisionRef = useRef(searchSubmitRevision);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- triggers conversation search when the keyboard Search key submits the query
  useEffect(() => {
    if (
      searchSubmitRevision === undefined ||
      searchSubmitRevision === lastSubmitRevisionRef.current
    ) {
      return;
    }
    lastSubmitRevisionRef.current = searchSubmitRevision;
    if (searchable.length > 0 && canSearchConversations(query)) {
      void search();
    }
  }, [query, search, searchSubmitRevision, searchable.length]);

  if (searchable.length === 0 || !canSearchConversations(query)) return null;

  const continueInNewThread = async (
    entry: SearchEntry,
    environmentId: EnvironmentId,
    projectId: ProjectId,
  ) => {
    if (startingEntry.current) return;
    startingEntry.current = entry;
    try {
      await waitForComposerDraftsLoaded();
    } catch {
      if (startingEntry.current === entry) {
        startingEntry.current = null;
        Dialog.alert(gt("Could not start the thread"), gt("Drafts could not be loaded."));
      }
      return;
    }
    if (startingEntry.current !== entry) return;
    startingEntry.current = null;
    const project = appAtomRegistry
      .get(environmentProjects.projectsAtom)
      .find(
        (candidate) =>
          candidate.environmentId === environmentId &&
          candidate.id === projectId &&
          candidate.archivedAt == null,
      );
    if (project === undefined) {
      Dialog.alert(gt("Add a project first"), gt("Add a project to start a new thread."));
      return;
    }
    const { result } = entry;
    const draftId = createNewTaskDraft({
      environmentId: project.environmentId,
      projectId: project.id,
    });
    const sourcePrefix = result.source ? `${result.source} ` : "";
    const lines = [
      `Continue from ${sourcePrefix}conversation: "${result.title}"`,
      ...(result.id ? [`ID: ${result.id}`] : []),
      ...(result.snippet ? ["", result.snippet] : []),
    ];
    setComposerDraftText(draftId, lines.join("\n"));
    setPreviewEntry(null);
    selectDetail({
      name: "Thread",
      params: { draft: { draftId, title: project.title } },
    });
  };

  const open = (entry: SearchEntry) => {
    const action = conversationSearchResultAction(entry.result, entry.environmentId);
    if (action.kind === "thread") {
      if (!connectedEnvironmentIds.has(action.environmentId)) {
        Dialog.alert(
          gt("Thread unavailable"),
          gt("That thread is on an environment this app is not connected to."),
        );
        return;
      }
      if (entry.result.messageId)
        requestThreadMessageJump(
          scopedThreadKey(action.environmentId, action.threadId),
          entry.result.messageId,
        );
      props.onOpenThread({
        environmentId: String(action.environmentId),
        threadId: String(action.threadId),
      });
      return;
    }
    if (action.kind === "none" && !entry.result.snippet) return;
    setPreviewEntry(entry);
  };

  const shown = run !== null && run.query === query ? run : null;
  const showEnvironment = new Set(shown?.entries.map((entry) => entry.environmentId)).size > 1;

  return (
    <View className="px-4 pb-2 pt-1">
      <Pressable
        accessibilityRole="button"
        disabled={shown?.pending === true}
        onPress={() => void search()}
        className="min-h-11 flex-row items-center gap-2.5 rounded-xl bg-secondary px-3"
        style={({ pressed }) => ({ opacity: pressed ? 0.7 : 1 })}
      >
        {shown?.pending === true ? (
          <AppActivityIndicator colorClassName="accent-icon-muted" />
        ) : (
          <SymbolView
            name="magnifyingglass"
            size={15}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
        )}
        <Text className="flex-1 text-sm font-t3-medium text-foreground" numberOfLines={2}>
          {shown?.pending === true
            ? gt("Searching all conversations for “{query}”…", { query })
            : shown !== null
              ? gt("Search all conversations again")
              : gt("Search all conversations for “{query}”", { query })}
        </Text>
      </Pressable>
      {shown?.index ? (
        <Text className="px-1 pt-2 text-sm text-foreground-muted">
          {gt("Conversation index · {host}", { host: shown.index })}
        </Text>
      ) : null}
      {shown?.failures.map((failure) => (
        <Text key={failure} className="px-1 pt-2 text-sm text-danger">
          {failure}
        </Text>
      ))}
      {shown !== null &&
      !shown.pending &&
      shown.entries.length === 0 &&
      shown.failures.length === 0 ? (
        <Text className="px-1 pt-2 text-sm text-foreground-muted">
          {gt("No conversations found")}
        </Text>
      ) : null}
      {shown !== null && shown.entries.length > 0 ? (
        <View className="mt-2 overflow-hidden rounded-xl bg-card">
          {shown.entries.map((entry, index) => {
            const { result } = entry;
            const action = conversationSearchResultAction(result, entry.environmentId);
            const isWebLink = action.kind === "link" && WEB_URL_RE.test(action.url);
            const iconName =
              action.kind === "thread"
                ? ("text.bubble" as const)
                : isWebLink
                  ? ("arrow.up.right" as const)
                  : action.kind === "link" || action.kind === "copy-id"
                    ? ("doc.text" as const)
                    : null;
            const when = result.date === null ? null : relativeTime(result.date, nowMs, messages);
            const rowDisabled = action.kind === "none" && !result.snippet;
            return (
              <Pressable
                key={`${entry.environmentId}:${result.url ?? result.id ?? index}`}
                accessibilityRole="button"
                disabled={rowDisabled}
                onPress={() => open(entry)}
                className={cn(
                  "min-h-11 gap-1 px-3 py-2.5",
                  index > 0 && "border-t border-border-subtle",
                )}
                style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
              >
                <View className="flex-row items-center gap-2">
                  {iconName !== null ? (
                    <SymbolView
                      name={iconName}
                      size={13}
                      tintColorClassName="accent-foreground-muted"
                      type="monochrome"
                    />
                  ) : null}
                  <Text
                    className="flex-1 text-sm font-t3-medium text-foreground"
                    numberOfLines={1}
                    ellipsizeMode="middle"
                  >
                    {result.title}
                  </Text>
                  {when === null ? null : (
                    <Text className="text-xs tabular-nums text-foreground-muted">{when}</Text>
                  )}
                </View>
                {result.source || showEnvironment || result.snippet ? (
                  <View className="flex-row items-center gap-1.5">
                    {result.source ? (
                      <View className="rounded bg-secondary px-1.5 py-0.5">
                        <Text className="text-2xs font-t3-medium text-foreground-secondary">
                          {result.source}
                        </Text>
                      </View>
                    ) : null}
                    {showEnvironment ? (
                      <Text className="text-2xs text-foreground-muted" numberOfLines={1}>
                        {entry.environmentLabel}
                      </Text>
                    ) : null}
                    {result.snippet ? (
                      <Text
                        className="min-w-0 flex-1 text-xs text-foreground-muted"
                        numberOfLines={2}
                      >
                        {result.snippet}
                      </Text>
                    ) : null}
                  </View>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
      {previewEntry !== null ? (
        <ConversationPreviewSheet
          entry={previewEntry}
          onClose={() => {
            startingEntry.current = null;
            setPreviewEntry(null);
          }}
          onContinueInT3={continueInNewThread}
        />
      ) : null}
    </View>
  );
}
