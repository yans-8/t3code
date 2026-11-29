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
} from "@t3tools/contracts";
import { useGT, useMessages } from "gt-react-native";
import { useMemo, useState } from "react";
import { Pressable, View } from "react-native";

import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { m } from "../../../i18n/messages";
import { tryCopyTextWithHaptic } from "../../../lib/copyTextWithHaptic";
import { tryOpenExternalUrl } from "../../../lib/openExternalUrl";
import { useNowMinuteMs } from "../../../lib/clock";
import { relativeTime } from "../../../lib/time";
import { environmentServerConfigsAtom, serverEnvironment } from "../../../state/server";
import { useEnvironmentsWithScope } from "../../../state/session";
import { useAtomCommand } from "../../../state/use-atom-command";
import { useWorkspaceEnvironments } from "../../../state/workspace";
import { useSelectWorkspaceDetail } from "../../layout/workspace/useSelectWorkspaceDetail";

interface SearchEntry {
  readonly environmentId: EnvironmentId;
  readonly environmentLabel: string;
  readonly result: ConversationSearchResult;
}

interface SearchRun {
  /** One search, so a slower earlier one cannot replace a newer one's results. */
  readonly token: object;
  readonly query: string;
  readonly pending: boolean;
  readonly entries: ReadonlyArray<SearchEntry>;
  readonly failures: ReadonlyArray<string>;
}

/** Connected environments whose server runs a conversation search command. */
function useSearchableEnvironments() {
  const environments = useWorkspaceEnvironments();
  const configs = useAtomValue(environmentServerConfigsAtom);
  const configured = useMemo(
    () =>
      environments.flatMap((environment) => {
        const config = configs.get(environment.environmentId);
        return environment.connectionState === "connected" &&
          config?.environment.capabilities.conversationSearch === true &&
          config.settings.conversationSearchCommand !== ""
          ? [{ environmentId: environment.environmentId, label: environment.environmentLabel }]
          : [];
      }),
    [configs, environments],
  );
  const permitted = useEnvironmentsWithScope(configured, AuthOrchestrationOperateScope);
  return configured.filter((environment) => permitted.has(environment.environmentId));
}

/**
 * "Search all conversations" for the Threads search: runs each environment's conversation
 * search command only when asked, never per keystroke, since every run starts a program on
 * the host and may spend money there. T3 results open in the app, links open, and a result
 * without a link copies its id.
 */
export function ConversationSearchPanel(props: { readonly query: string }) {
  const gt = useGT();
  const messages = useMessages();
  const searchable = useSearchableEnvironments();
  const searchConversations = useAtomCommand(serverEnvironment.searchConversations, {
    reportFailure: false,
  });
  const selectDetail = useSelectWorkspaceDetail();
  const [run, setRun] = useState<SearchRun | null>(null);
  const nowMs = useNowMinuteMs();
  const query = searchableConversationQuery(props.query);
  if (searchable.length === 0 || !canSearchConversations(query)) return null;

  const search = async () => {
    const token = {};
    setRun({ token, query, pending: true, entries: [], failures: [] });
    const responses = await Promise.all(
      searchable.map(async (environment) => ({
        environment,
        response: await searchConversations({
          environmentId: environment.environmentId,
          input: { query },
        }),
      })),
    );
    const entries: SearchEntry[] = [];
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

  const open = async (entry: SearchEntry) => {
    const action = conversationSearchResultAction(entry.result, entry.environmentId);
    if (action.kind === "none") return;
    if (action.kind === "copy-id") {
      if (await tryCopyTextWithHaptic(action.id, { target: "conversation-id" })) {
        Dialog.alert(gt("Copied the conversation's ID"), action.id);
      }
      return;
    }
    if (action.kind === "thread") {
      if (!searchable.some((environment) => environment.environmentId === action.environmentId)) {
        Dialog.alert(
          gt("Thread unavailable"),
          gt("That thread is on an environment this app is not connected to."),
        );
        return;
      }
      selectDetail({
        name: "Thread",
        params: { environmentId: String(action.environmentId), threadId: String(action.threadId) },
      });
      return;
    }
    if (await tryOpenExternalUrl(action.url)) return;
    if (await tryCopyTextWithHaptic(action.url, { target: "conversation-link" })) {
      Dialog.alert(
        gt("Copied the link"),
        gt("This app cannot open this kind of link, so it is on your clipboard."),
      );
    }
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
            const context = [result.source, showEnvironment ? entry.environmentLabel : null]
              .filter((part) => part !== null && part !== "")
              .join(" · ");
            const when = result.date === null ? null : relativeTime(result.date, nowMs, messages);
            return (
              <Pressable
                key={`${entry.environmentId}:${result.id ?? result.url ?? index}`}
                accessibilityRole="button"
                disabled={action.kind === "none"}
                onPress={() => void open(entry)}
                className="min-h-11 gap-0.5 px-3 py-2.5"
                style={({ pressed }) => ({ opacity: pressed ? 0.6 : 1 })}
              >
                <View className="flex-row items-center gap-2">
                  <SymbolView
                    name={
                      action.kind === "thread"
                        ? "text.bubble"
                        : action.kind === "link"
                          ? "arrow.up.right"
                          : "doc.on.doc"
                    }
                    size={13}
                    tintColorClassName="accent-foreground-muted"
                    type="monochrome"
                  />
                  <Text className="flex-1 text-sm font-t3-medium text-foreground" numberOfLines={1}>
                    {result.title}
                  </Text>
                  {when === null ? null : (
                    <Text className="text-xs text-foreground-muted">{when}</Text>
                  )}
                </View>
                {context !== "" || result.snippet ? (
                  <Text className="text-xs text-foreground-muted" numberOfLines={2}>
                    {[context, result.snippet].filter((part) => part).join(" · ")}
                  </Text>
                ) : null}
              </Pressable>
            );
          })}
        </View>
      ) : null}
    </View>
  );
}
