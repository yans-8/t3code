import { Cause } from "effect";
import { AsyncResult } from "effect/reactivity";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, expect, it, vi } from "vite-plus/test";

import { searchLegacyLocalThreads } from "./searchLegacyLocalThreads";
import { ConversationSearchPanel } from "./ConversationSearchPanel";

const { search, hosts, configs, workspace } = vi.hoisted(() => {
  const hosts = ["primary", "fallback"].map((id) => ({
    environmentId: id,
    environmentLabel: id,
    connectionState: "connected",
  }));
  return {
    search: vi.fn(),
    hosts,
    configs: new Map(
      hosts.map(({ environmentId }) => [
        environmentId,
        {
          environment: { capabilities: { conversationSearch: true } },
          settings: { conversationSearchCommand: "fixture-search" },
        },
      ]),
    ),
    workspace: { searchSubmitRevision: 0 },
  };
});

vi.mock("@effect/atom-react", () => ({ useAtomValue: () => configs }));
vi.mock("react-native", () => ({
  Pressable: ({
    children,
    disabled,
    onPress,
  }: {
    children: ReactNode;
    disabled: boolean;
    onPress: () => void;
  }) => (
    <button type="button" disabled={disabled} onClick={onPress}>
      {children}
    </button>
  ),
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../../components/ui/AppActivityIndicator", () => ({
  AppActivityIndicator: () => null,
}));
vi.mock("./searchLegacyLocalThreads", () => ({ searchLegacyLocalThreads: vi.fn(async () => []) }));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../../components/ui/Dialog", () => ({ alert: vi.fn() }));
vi.mock("../../../components/ui/Sheet", () => ({ Sheet: () => null }));
vi.mock("../../../lib/clock", () => ({ useNowMinuteMs: () => 0 }));
vi.mock("../../../lib/copyTextWithHaptic", () => ({ tryCopyTextWithHaptic: vi.fn() }));
vi.mock("../../../lib/openExternalUrl", () => ({ tryOpenExternalUrl: vi.fn() }));
vi.mock("../../../state/atom-registry", () => ({ appAtomRegistry: {} }));
vi.mock("../../../state/projects", () => ({ environmentProjects: {} }));
vi.mock("../../../state/server", () => ({
  environmentServerConfigsAtom: {},
  serverEnvironment: { searchConversations: {} },
}));
vi.mock("../../../state/session", () => ({
  useEnvironmentsWithScope: () => new Set(hosts.map(({ environmentId }) => environmentId)),
}));
vi.mock("../../../state/use-atom-command", () => ({ useAtomCommand: () => search }));
vi.mock("../../../state/use-composer-drafts", () => ({
  createNewTaskDraft: vi.fn(),
  setComposerDraftText: vi.fn(),
  waitForComposerDraftsLoaded: vi.fn(),
}));
vi.mock("../../../state/workspace", () => ({ useWorkspaceEnvironments: () => hosts }));
vi.mock("../../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => vi.fn(),
}));
vi.mock("../../layout/workspace/WorkspaceTabsContext", () => ({
  useWorkspaceTabs: () => workspace,
}));

beforeEach(() => {
  search.mockReset();
  workspace.searchSubmitRevision = 0;
});

function mount(initialQuery: string) {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  let query = initialQuery;
  const onOpenThread = vi.fn();
  const render = () =>
    act(() => root.render(<ConversationSearchPanel query={query} onOpenThread={onOpenThread} />));
  render();
  return {
    container,
    onOpenThread,
    button: () => container.querySelector("button")!,
    submitFromKeyboard: () => {
      workspace.searchSubmitRevision += 1;
      render();
    },
    changeQuery: (nextQuery: string) => {
      query = nextQuery;
      render();
    },
    unmount: () => {
      act(() => root.unmount());
      vi.unstubAllGlobals();
    },
  };
}

const emptyResult = AsyncResult.success({ results: [] });
const interrupted = AsyncResult.failure(Cause.interrupt(1));

it("does not submit the same pending query twice through the keyboard and button", async () => {
  const response = Promise.withResolvers<typeof emptyResult>();
  search.mockReturnValue(response.promise);
  const panel = mount("audit notes");
  try {
    act(() => panel.button().click());
    panel.submitFromKeyboard();
    panel.submitFromKeyboard();
    expect(search).toHaveBeenCalledTimes(1);
    expect(panel.button().disabled).toBe(true);
    await act(async () => response.resolve(emptyResult));
    expect(panel.container.textContent).toContain("No conversations found");
    expect(panel.button().disabled).toBe(false);
  } finally {
    panel.unmount();
  }
});

it("aborts a superseded query and skips fallback when its first host settles late", async () => {
  const first = Promise.withResolvers<typeof interrupted>();
  search.mockReturnValueOnce(first.promise).mockResolvedValueOnce(emptyResult);
  const panel = mount("old query");
  try {
    panel.submitFromKeyboard();
    const signal = search.mock.calls[0]?.[1]?.signal as AbortSignal;
    panel.changeQuery("new query");
    expect(signal.aborted).toBe(true);
    await act(async () => panel.submitFromKeyboard());
    await act(async () => first.resolve(interrupted));
    expect(search.mock.calls.map(([input]) => input)).toEqual([
      { environmentId: "primary", input: { query: "old query" } },
      { environmentId: "primary", input: { query: "new query" } },
    ]);
    expect(panel.container.textContent).toContain("No conversations found");
  } finally {
    panel.unmount();
  }
});

it("reports an interrupted search instead of an empty successful result", async () => {
  search.mockResolvedValue(interrupted);
  const panel = mount("audit notes");
  try {
    await act(async () => panel.submitFromKeyboard());
    expect(search).toHaveBeenCalledTimes(2);
    expect(panel.container.textContent).toContain("Search was interrupted. Try again.");
    expect(panel.container.textContent).not.toContain("No conversations found");
    expect(panel.button().disabled).toBe(false);
  } finally {
    panel.unmount();
  }
});

it("shows no matches when the fallback host completes after the primary is interrupted", async () => {
  search.mockResolvedValueOnce(interrupted).mockResolvedValueOnce(emptyResult);
  const panel = mount("audit notes");
  try {
    await act(async () => panel.submitFromKeyboard());
    expect(search).toHaveBeenCalledTimes(2);
    expect(panel.container.textContent).toContain("Conversation index · fallback");
    expect(panel.container.textContent).toContain("No conversations found");
    expect(panel.container.textContent).not.toContain("Search was interrupted");
  } finally {
    panel.unmount();
  }
});

it("merges another host's live results without a second transcript index request", async () => {
  search.mockResolvedValue(emptyResult);
  vi.mocked(searchLegacyLocalThreads).mockResolvedValueOnce([
    {
      title: "Fresh secondary thread",
      id: "new",
      url: "t3-thread://v2/fallback/new",
      date: null,
      snippet: "audit notes",
      source: "T3 Code",
    },
  ]);
  const panel = mount("audit notes");
  try {
    await act(async () => panel.submitFromKeyboard());
    expect(search).toHaveBeenCalledTimes(1);
    expect(panel.container.textContent).toContain("Fresh secondary thread");
    expect(panel.container.textContent).not.toContain("No conversations found");
    const result = [...panel.container.querySelectorAll("button")].find((button) =>
      button.textContent.includes("Fresh secondary thread"),
    );
    expect(result).toBeDefined();
    act(() => result?.click());
    expect(panel.onOpenThread).toHaveBeenCalledWith({
      environmentId: "fallback",
      threadId: "new",
    });
    expect(panel.container.textContent).toContain("Fresh secondary thread");
  } finally {
    panel.unmount();
  }
});

it("queries the shared index once and requests live-only rows from another capable host", async () => {
  const secondary = configs.get("fallback")!;
  const previous = secondary.environment.capabilities;
  const upgraded = { ...previous, conversationSearchLiveOnly: true };
  secondary.environment.capabilities = upgraded;
  search.mockResolvedValueOnce(emptyResult).mockResolvedValueOnce(
    AsyncResult.success({
      results: [
        {
          title: "Fresh live host result",
          id: "new",
          url: null,
          date: null,
          snippet: "audit notes",
          source: "T3 Code",
        },
      ],
    }),
  );
  const panel = mount("audit notes");
  try {
    await act(async () => panel.submitFromKeyboard());
    expect(search.mock.calls.map(([input]) => input)).toEqual([
      { environmentId: "primary", input: { query: "audit notes" } },
      { environmentId: "fallback", input: { query: "audit notes", liveOnly: true } },
    ]);
    expect(panel.container.textContent).toContain("Fresh live host result");
  } finally {
    secondary.environment.capabilities = previous;
    panel.unmount();
  }
});
