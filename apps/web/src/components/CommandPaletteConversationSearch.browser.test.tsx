import { PrimaryConnectionTarget } from "@t3tools/client-runtime/connection";
import {
  EnvironmentId,
  MessageId,
  ServerConfig,
  type ConversationSearchResults,
} from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { AsyncResult } from "effect/reactivity";
import * as Schema from "effect/Schema";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { openCommandPalette } from "../commandPaletteBus";
import { useCommandPaletteStore } from "../commandPaletteStore";
import type { EnvironmentPresentation } from "../state/environments";
import { CommandPalette } from "./CommandPalette";
import { closeThreadFind, useThreadFindStore } from "./chat/threadFindStore";

const environmentId = EnvironmentId.make("desk");
const config = Schema.decodeSync(ServerConfig)({
  environment: {
    environmentId,
    label: "Desk",
    platform: { os: "darwin", arch: "arm64" },
    serverVersion: "1.0.0",
    orchestrationProtocolVersion: 2,
    capabilities: { conversationSearch: true },
  },
  auth: {
    policy: "loopback-browser",
    bootstrapMethods: ["one-time-token"],
    sessionMethods: ["browser-session-cookie"],
    sessionCookieName: "t3_session",
  },
  cwd: "/workspace",
  keybindingsConfigPath: "/workspace/keybindings.json",
  keybindings: [],
  issues: [],
  providers: [],
  availableEditors: [],
  observability: {
    logsDirectoryPath: "/workspace/logs",
    localTracingEnabled: false,
    otlpTracesEnabled: false,
    otlpMetricsEnabled: false,
  },
  settings: { conversationSearchCommand: "/usr/local/bin/search-conversations" },
});
const environments: EnvironmentPresentation[] = [
  {
    environmentId,
    label: "Desk",
    pinned: false,
    displayUrl: "http://localhost:12345",
    relayManaged: false,
    entry: {
      target: new PrimaryConnectionTarget({
        environmentId,
        label: "Desk",
        httpBaseUrl: "http://localhost:12345",
        wsBaseUrl: "ws://localhost:12345/ws",
      }),
      profile: Option.none(),
      enabled: true,
    },
    connection: { phase: "connected", error: null, traceId: null },
    refusedRouteIds: [],
    serverConfig: config,
  },
];

const searchConversations = vi.hoisted(() => vi.fn());
let presentedEnvironments = environments;

vi.mock(import("../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: () => ({
    isReady: true,
    networkStatus: "online" as const,
    environments: presentedEnvironments,
    presentationById: new Map(),
  }),
}));
vi.mock(import("../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentsWithScope: () =>
    new Set(presentedEnvironments.map((entry) => entry.environmentId)),
}));
vi.mock(import("../state/use-atom-command"), async (original) => {
  const actual = await original();
  return {
    useAtomCommand: ((command, options) =>
      command.label === "environment-data:server:search-conversations"
        ? searchConversations
        : actual.useAtomCommand(command, options)) as typeof actual.useAtomCommand,
  };
});
vi.mock(import("../state/entities"), async (original) => ({
  ...(await original()),
  useProjects: () => [],
  useVisibleThreadShells: () => [],
  useDelegatedUnderParent: () => new Set<string>(),
}));

const found: ConversationSearchResults = {
  results: [
    {
      id: "t3:desk_thread-1",
      title: "Why we passed on ShipSage",
      source: "T3 Code",
      date: "2026-11-20T10:00:00.000Z",
      snippet: "ShipSage wanted a two-year minimum",
      url: "t3-thread://v2/desk/thread-1",
    },
    {
      id: "claude:abc",
      title: "ShipSage rate card review",
      source: "Claude Code",
      date: null,
      snippet: null,
      url: null,
    },
  ],
};

describe("Search all conversations", () => {
  it("runs the search only when asked and opens a T3 result in the app", async () => {
    useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
    searchConversations.mockReset();
    searchConversations.mockResolvedValue(AsyncResult.success(found));
    await using screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ query: "ShipSage" });
    const searchRow = page.getByRole("option", {
      name: "Search all conversations for “ShipSage”",
    });
    await expect.element(searchRow).toBeVisible();
    // Typing alone never starts the command.
    expect(searchConversations).not.toHaveBeenCalled();

    await userEvent.click(searchRow);
    await expect.element(page.getByPlaceholder("Search all conversations…")).toBeVisible();
    const result = page.getByRole("option", { name: /Why we passed on ShipSage/ });
    await expect.element(result).toBeVisible();
    await expect
      .element(page.getByRole("option", { name: /ShipSage rate card review/ }))
      .toBeVisible();
    expect(searchConversations).toHaveBeenCalledOnce();
    expect(searchConversations).toHaveBeenCalledWith({
      environmentId,
      input: { query: "ShipSage" },
    });

    await userEvent.keyboard("{Enter}");
    await expect.poll(() => screen.router?.state.location.pathname).toBe("/desk/thread-1");
    expect(useCommandPaletteStore.getState().open).toBe(false);
    expect(searchConversations).toHaveBeenCalledOnce();
  });

  it("searches from its own view with Enter and says when nothing matched", async () => {
    useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
    searchConversations.mockReset();
    searchConversations.mockResolvedValue(AsyncResult.success({ results: [] }));
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ query: "Search all conv" });
    await userEvent.click(page.getByRole("option", { name: "Search all conversations" }));
    const input = page.getByPlaceholder("Search all conversations…");
    await expect.element(input).toHaveFocus();
    await userEvent.keyboard("cold chain");
    await expect
      .element(page.getByRole("option", { name: "Search all conversations for “cold chain”" }))
      .toBeVisible();
    expect(searchConversations).not.toHaveBeenCalled();

    await userEvent.keyboard("{Enter}");
    await expect.element(page.getByText("No conversations found")).toBeVisible();
    expect(searchConversations).toHaveBeenCalledOnce();
    expect(searchConversations).toHaveBeenCalledWith({
      environmentId,
      input: { query: "cold chain" },
    });
  });
  it("opens token search at the matching native message", async () => {
    using _find = { [Symbol.dispose]: closeThreadFind };
    useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
    const messageId = MessageId.make("older-message");
    searchConversations.mockReset();
    searchConversations.mockResolvedValue(
      AsyncResult.success({ results: [{ ...found.results[0]!, messageId }] }),
    );
    await using screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ query: "ShipSage minimum" });
    await page
      .getByRole("option", { name: "Search all conversations for “ShipSage minimum”" })
      .click();
    await page.getByRole("option", { name: /Why we passed on ShipSage/ }).click();

    expect(screen.router?.state.location.pathname).toBe("/desk/thread-1");
    expect(useThreadFindStore.getState()).toMatchObject({
      query: "ShipSage",
      highlightQuery: "ShipSage minimum",
      start: { entryId: messageId, occurrence: 0 },
    });
  });

  it("opens the matching exchange with Enter while other Macs are still searching history", async () => {
    using _restore = {
      [Symbol.dispose]() {
        closeThreadFind();
        presentedEnvironments = environments;
      },
    };
    useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
    const remoteId = EnvironmentId.make("other-mac");
    const splitSearchConfig = {
      ...config,
      environment: {
        ...config.environment,
        capabilities: {
          ...config.environment.capabilities,
          conversationSearchLiveOnly: true,
          conversationSearchIndexedOnly: true,
        },
      },
    };
    presentedEnvironments = [
      {
        ...environments[0]!,
        environmentId: remoteId,
        label: "Other Mac",
        serverConfig: splitSearchConfig,
      },
      { ...environments[0]!, serverConfig: splitSearchConfig },
    ];
    const messageId = MessageId.make("webinar-in-the-middle");
    const staleResult = {
      ...found.results[0]!,
      title: "YouTube Video Key Points",
      snippet: "Allie discussed the webinar",
    };
    const olderResult = {
      ...found.results[1]!,
      title: "Atlas planning",
      date: "2026-06-20T10:00:00.000Z",
      snippet: "Prep for the DOSS webinar",
    };
    const unfinished =
      Promise.withResolvers<ReturnType<typeof AsyncResult.success<ConversationSearchResults>>>();
    searchConversations.mockReset();
    searchConversations.mockImplementation(
      ({
        environmentId: host,
        input,
      }: {
        environmentId: EnvironmentId;
        input: { liveOnly?: boolean };
      }) =>
        host === remoteId
          ? Promise.resolve(
              AsyncResult.success({ results: input.liveOnly ? [] : [olderResult, staleResult] }),
            )
          : input.liveOnly
            ? Promise.resolve(
                AsyncResult.success({
                  results: [
                    {
                      ...staleResult,
                      title: "Deal Revenue Forecast Dashboard",
                      messageId,
                      date: "2026-12-10T10:00:00.000Z",
                      snippet: "Allie said on the webinar that they moved DTC in July",
                    },
                  ],
                }),
              )
            : unfinished.promise,
    );
    await using screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ query: "allie webinar" });
    await page
      .getByRole("option", { name: "Search all conversations for “allie webinar”" })
      .click();
    await expect
      .element(page.getByRole("option", { name: /Deal Revenue Forecast Dashboard/ }))
      .toBeVisible();
    await expect.element(page.getByRole("option", { name: /Atlas planning/ })).toBeVisible();
    await expect
      .element(page.getByRole("option", { name: /YouTube Video Key Points/ }))
      .not.toBeInTheDocument();
    expect(searchConversations).toHaveBeenCalledTimes(4);

    await userEvent.keyboard("{Enter}");
    await expect.poll(() => screen.router?.state.location.pathname).toBe("/desk/thread-1");
    expect(useThreadFindStore.getState()).toMatchObject({
      highlightQuery: "allie webinar",
      start: { entryId: messageId },
    });
    unfinished.resolve(AsyncResult.success({ results: [] }));
  });

  it("retries a failed conversation query without changing it", async () => {
    useCommandPaletteStore.setState(useCommandPaletteStore.getInitialState(), true);
    searchConversations.mockReset();
    searchConversations
      .mockResolvedValueOnce(AsyncResult.failure(Cause.fail(new Error("Temporary search failure"))))
      .mockResolvedValueOnce(AsyncResult.success(found));
    await using _screen = await render(<CommandPalette>{null}</CommandPalette>);

    openCommandPalette({ query: "ShipSage" });
    await page.getByRole("option", { name: "Search all conversations for “ShipSage”" }).click();
    await expect.element(page.getByText("Temporary search failure", { exact: true })).toBeVisible();
    await expect
      .element(page.getByRole("option", { name: "Retry search for “ShipSage”" }))
      .toBeVisible();
    await userEvent.keyboard("{Enter}");
    await expect
      .element(page.getByRole("option", { name: /Why we passed on ShipSage/ }))
      .toBeVisible();
    expect(searchConversations.mock.calls).toEqual([
      [{ environmentId, input: { query: "ShipSage" } }],
      [{ environmentId, input: { query: "ShipSage" } }],
    ]);
  });
});
