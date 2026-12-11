import {
  DEFAULT_SERVER_SETTINGS,
  ProviderDriverKind,
  ProviderInstanceId,
  threadFolderTag,
  type ModelSelection,
  type OrchestrationV2ThreadShell,
  type ServerConfig,
  type ServerProvider,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  decodeStoredSwapHistory,
  encodeStoredSwapHistory,
  planThreadAccountSwaps,
  SWAP_ALL_ACCOUNTS,
} from "./threadAccountSwap";

const yan = ProviderInstanceId.make("codex");
const sonam = ProviderInstanceId.make("codex_codex_sonam");
const claude = ProviderInstanceId.make("claudeAgent");

function provider(
  instanceId: ServerProvider["instanceId"],
  driver: string,
  models: readonly string[],
  overrides: Partial<ServerProvider> = {},
): ServerProvider {
  return {
    instanceId,
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-05T10:00:00.000Z",
    models: models.map((slug) => ({ slug, name: slug, isCustom: false, capabilities: null })),
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

function config(
  providers: readonly ServerProvider[],
  modelPresets: ServerConfig["settings"]["modelPresets"] = [],
): ServerConfig {
  return {
    providers,
    settings: {
      ...DEFAULT_SERVER_SETTINGS,
      providerInstances: {
        ...DEFAULT_SERVER_SETTINGS.providerInstances,
        [sonam]: { driver: ProviderDriverKind.make("codex"), enabled: true, config: {} },
      },
      modelPresets,
      threadFolders: [{ id: "atlas", name: "Atlas" }],
    },
  } as unknown as ServerConfig;
}

function thread(
  id: string,
  modelSelection: ModelSelection,
  overrides: Partial<OrchestrationV2ThreadShell> = {},
): OrchestrationV2ThreadShell {
  return {
    id,
    title: `Thread ${id}`,
    projectId: "project-a",
    modelSelection,
    deletedAt: null,
    activeRunId: null,
    pendingRuntimeRequest: null,
    pendingBackgroundTasks: [],
    status: "idle",
    tags: [],
    ...overrides,
  } as unknown as OrchestrationV2ThreadShell;
}

const codexProviders = [provider(yan, "codex", ["gpt"]), provider(sonam, "codex", ["gpt"])];
const onSonam = { instanceId: sonam, model: "gpt" } satisfies ModelSelection;

describe("planThreadAccountSwaps", () => {
  it("moves same-provider threads to the destination account with the same model", () => {
    const preview = planThreadAccountSwaps({
      threads: [thread("a", onSonam), thread("b", { instanceId: yan, model: "gpt" })],
      from: sonam,
      to: yan,
      config: config(codexProviders),
      project: "",
      folder: "",
    });
    expect(preview).toEqual([
      {
        id: "a",
        title: "Thread a",
        before: onSonam,
        after: { instanceId: yan, model: "gpt" },
        reason: null,
      },
    ]);
  });

  it("lists source threads before a destination is chosen", () => {
    const preview = planThreadAccountSwaps({
      threads: [thread("a", onSonam)],
      from: sonam,
      to: "",
      config: config(codexProviders),
      project: "",
      folder: "",
    });
    expect(preview.map(({ reason, after }) => ({ reason, after }))).toEqual([
      { reason: "choose-destination", after: null },
    ]);
  });

  it("holds busy threads and skips deleted ones", () => {
    const preview = planThreadAccountSwaps({
      threads: [
        thread("running", onSonam, { status: "running" }),
        thread("pending", onSonam, { activeRunId: "run-1" } as never),
        thread("deleted", onSonam, { deletedAt: "2026-12-04T00:00:00.000Z" } as never),
      ],
      from: sonam,
      to: yan,
      config: config(codexProviders),
      project: "",
      folder: "",
    });
    expect(preview.map(({ id, reason }) => [id, reason])).toEqual([
      ["running", "busy"],
      ["pending", "busy"],
    ]);
  });

  it("filters by project and folder", () => {
    const threads = [
      thread("a", onSonam, { tags: [threadFolderTag("atlas")] } as never),
      thread("b", onSonam, { projectId: "project-b" } as never),
      thread("c", onSonam),
    ];
    const base = { threads, from: sonam, to: yan, config: config(codexProviders) };
    expect(
      planThreadAccountSwaps({ ...base, project: "project-b", folder: "" }).map(({ id }) => id),
    ).toEqual(["b"]);
    expect(
      planThreadAccountSwaps({ ...base, project: "", folder: "atlas" }).map(({ id }) => id),
    ).toEqual(["a"]);
  });

  it("moves from all accounts except the destination", () => {
    const preview = planThreadAccountSwaps({
      threads: [thread("a", { instanceId: yan, model: "gpt" }), thread("b", onSonam)],
      from: SWAP_ALL_ACCOUNTS,
      to: sonam,
      config: config(codexProviders),
      project: "",
      folder: "",
    });
    expect(preview.map(({ id, after }) => [id, after?.instanceId])).toEqual([["a", sonam]]);
  });

  it("keeps the Quick, Work or Deep tier when moving to another provider", () => {
    const providers = [...codexProviders, provider(claude, "claudeAgent", ["opus"])];
    const presets = [
      { id: "work-codex", name: "Work", modelSelection: { instanceId: yan, model: "gpt" } },
      { id: "work-claude", name: "Work", modelSelection: { instanceId: claude, model: "opus" } },
    ];
    const preview = planThreadAccountSwaps({
      threads: [thread("a", onSonam), thread("b", { instanceId: sonam, model: "other" })],
      from: sonam,
      to: claude,
      config: config(providers, presets as never),
      project: "",
      folder: "",
    });
    expect(preview.map(({ id, after, reason }) => [id, after, reason])).toEqual([
      ["a", { instanceId: claude, model: "opus" }, null],
      ["b", null, "unmatched"],
    ]);
  });

  it("pairs Sonnet and Sol regardless of the source effort or preset name", () => {
    const sol = "gpt-6.2-sol";
    const sonnet = "claude-sonnet-5-5";
    const claudeQuick = {
      instanceId: claude,
      model: sonnet,
      options: [{ id: "effort", value: "medium" }],
    } satisfies ModelSelection;
    const solWork = {
      instanceId: yan,
      model: sol,
      options: [{ id: "reasoningEffort", value: "high" }],
    } satisfies ModelSelection;
    const base = {
      config: config(
        [
          provider(claude, "claudeAgent", [sonnet]),
          provider(yan, "codex", ["gpt-6.1-terra", sol]),
          provider(sonam, "codex", [sol]),
        ],
        [
          { id: "claude-quick", name: "Quick", modelSelection: claudeQuick },
          {
            id: "codex-quick",
            name: "Quick",
            modelSelection: { instanceId: yan, model: "gpt-6.1-terra" },
          },
          { id: "codex-work", name: "Work", modelSelection: solWork },
        ],
      ),
      project: "",
      folder: "",
    };
    const preview = planThreadAccountSwaps({
      ...base,
      from: SWAP_ALL_ACCOUNTS,
      to: sonam,
      threads: [
        thread("default-high", { instanceId: claude, model: sonnet }),
        thread("medium", claudeQuick),
        thread("explicit-high", { ...claudeQuick, options: [{ id: "effort", value: "high" }] }),
      ],
    });
    expect(preview.map(({ after }) => after)).toEqual([
      { ...solWork, instanceId: sonam },
      { ...solWork, instanceId: sonam },
      { ...solWork, instanceId: sonam },
    ]);
    const reverse = planThreadAccountSwaps({
      ...base,
      from: yan,
      to: claude,
      threads: [thread("sol", solWork)],
    });
    expect(reverse.map(({ after }) => after)).toEqual([claudeQuick]);
  });

  it("covers every model on the three bars and allows a different return model", () => {
    const gemini = ProviderInstanceId.make("antigravity");
    const claudeModels = [
      "claude-fable-5-2",
      "claude-opus-5-5",
      "claude-sonnet-5-5",
      "claude-haiku-5-5",
    ];
    const codexModels = ["gpt-6.2-astra", "gpt-6.1-terra", "gpt-6.2-sol", "gpt-6-luna"];
    const geminiModels = ["gemini-4-carbon", "gemini-4-neon", "gemini-4-hydrogen"];
    const providers = [
      provider(claude, "claudeAgent", claudeModels),
      provider(yan, "codex", codexModels),
      provider(sonam, "codex", codexModels),
      provider(gemini, "antigravity", geminiModels),
    ];
    const sources = [
      {
        instanceId: claude,
        models: claudeModels,
        targets: [
          [yan, ["gpt-6.2-astra", "gpt-6.2-astra", "gpt-6.2-sol", "gpt-6-luna"]],
          [gemini, ["gemini-4-neon", "gemini-4-neon", "gemini-4-hydrogen", "gemini-4-hydrogen"]],
        ],
      },
      {
        instanceId: yan,
        models: codexModels,
        targets: [
          [
            claude,
            ["claude-opus-5-5", "claude-sonnet-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
          ],
          [gemini, ["gemini-4-neon", "gemini-4-hydrogen", "gemini-4-neon", "gemini-4-hydrogen"]],
        ],
      },
      {
        instanceId: gemini,
        models: geminiModels,
        targets: [
          [claude, ["claude-opus-5-5", "claude-opus-5-5", "claude-sonnet-5-5"]],
          [yan, ["gpt-6.2-astra", "gpt-6.2-sol", "gpt-6.1-terra"]],
        ],
      },
    ] as const;
    for (const { instanceId, models, targets } of sources) {
      for (const [to, expected] of targets) {
        const base = {
          threads: models.map((model) => thread(model, { instanceId, model })),
          from: instanceId,
          to,
          config: config(providers),
          project: "",
          folder: "",
        };
        expect(planThreadAccountSwaps(base).map(({ after }) => after?.model)).toEqual(expected);
        const destinationModels = providers.find(({ instanceId }) => instanceId === to)!.models;
        for (const { slug } of destinationModels) {
          expect(
            planThreadAccountSwaps({ ...base, destinationModel: slug }).map(
              ({ after }) => after?.model,
            ),
          ).toEqual(models.map(() => slug));
        }
        expect(
          planThreadAccountSwaps({ ...base, destinationModel: "unavailable-model" }).map(
            ({ reason }) => reason,
          ),
        ).toEqual(models.map(() => "unmatched"));
      }
    }
    expect(
      planThreadAccountSwaps({
        from: gemini,
        to: sonam,
        project: "",
        folder: "",
        config: config(providers),
        threads: [thread("older-neon", { instanceId: gemini, model: "gemini-4-neon-high" })],
      })[0]?.after,
    ).toEqual({ instanceId: sonam, model: "gpt-6.2-sol" });
  });

  it("refuses a destination that is signed out", () => {
    const preview = planThreadAccountSwaps({
      threads: [thread("a", onSonam)],
      from: sonam,
      to: yan,
      config: config([
        provider(yan, "codex", ["gpt"], { auth: { status: "unauthenticated" } }),
        provider(sonam, "codex", ["gpt"]),
      ]),
      project: "",
      folder: "",
    });
    expect(preview.map(({ reason }) => reason)).toEqual(["unmatched"]);
  });
});

describe("swap history", () => {
  it("round-trips the last swap and ignores unreadable values", () => {
    const entries = [
      {
        id: "a",
        title: "Thread a",
        before: onSonam,
        after: { instanceId: yan, model: "gpt" },
      },
    ] as never;
    expect(decodeStoredSwapHistory(encodeStoredSwapHistory(entries))).toEqual(entries);
    expect(decodeStoredSwapHistory(null)).toEqual([]);
    expect(decodeStoredSwapHistory({ not: "a list" })).toEqual([]);
  });
});
