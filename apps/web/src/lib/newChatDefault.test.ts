import {
  DEFAULT_SERVER_SETTINGS,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import { expect, it } from "vite-plus/test";

import { resolveNewChatDefault } from "./newChatDefault";
import { modelAccountRecommendationCapacity } from "../components/usage/usageLimitVisibility";

it("defaults to the Work account with capacity and honors current and legacy project overrides", () => {
  const now = Date.parse("2026-12-01T15:00:00Z");
  const projectId = ProjectId.make("project");
  const codex = ProviderInstanceId.make("codex");
  const claude = ProviderInstanceId.make("claudeAgent");
  const pinned = {
    instanceId: codex,
    model: "gpt-6.2-sol",
    options: [
      { id: "reasoningEffort", value: "medium" },
      { id: "serviceTier", value: "priority" },
    ],
  };
  const work = { instanceId: claude, model: "claude-opus-5-5" };
  const provider = (
    selection: { instanceId: ProviderInstanceId; model: string },
    driver: "codex" | "claudeAgent",
    usedPercent: number,
  ): ServerProvider => ({
    instanceId: selection.instanceId,
    driver: ProviderDriverKind.make(driver),
    displayName: driver,
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: new Date(now).toISOString(),
    models: [{ slug: selection.model, name: selection.model, isCustom: false, capabilities: null }],
    slashCommands: [],
    skills: [],
    usageLimits: {
      checkedAt: new Date(now).toISOString(),
      windows: [
        {
          id: "session",
          label: "5-hour",
          kind: "session",
          usedPercent,
          resetsAt: new Date(now + 60 * 60_000).toISOString(),
        },
      ],
    },
  });
  const providers = [provider(pinned, "codex", 90), provider(work, "claudeAgent", 40)];
  const settings = {
    ...DEFAULT_SERVER_SETTINGS,
    defaultModelSelection: pinned,
    projectSettingsFolded: false,
    modelPresets: [
      { id: "codex-work", name: "Work", modelSelection: pinned },
      { id: "claude-work", name: "Work", modelSelection: work },
    ],
  };

  expect(
    resolveNewChatDefault(
      resolveProjectSettings({ ...settings, defaultModelSelection: null }, projectId),
      providers,
      projectId,
      now,
    ),
  ).toEqual(work);

  const liveAt = Date.parse("2026-12-01T20:11:00.000Z");
  const globalReset = "2026-12-02T00:00:00.000Z";
  const sonam = ProviderInstanceId.make("codex_codex_sonam");
  const codexSnapshot = (
    instanceId: ProviderInstanceId,
    usedPercent: number,
    resetsAt: string,
  ) => ({
    ...provider({ ...pinned, instanceId }, "codex", usedPercent),
    usageLimits: {
      checkedAt: new Date(liveAt).toISOString(),
      announcedWeeklyResetAt: globalReset,
      windows: [{ id: "weekly", kind: "weekly" as const, label: "Weekly", usedPercent, resetsAt }],
    },
  });
  const yanSnapshot = codexSnapshot(codex, 89, "2026-12-02T17:28:00.000Z");
  const sonamSnapshot = codexSnapshot(sonam, 1, "2026-12-08T19:54:00.000Z");
  const claudeSnapshot = provider(work, "claudeAgent", 2);
  const liveClaude = {
    ...claudeSnapshot,
    usageLimits: {
      checkedAt: new Date(liveAt).toISOString(),
      windows: [
        {
          id: "session",
          label: "5-hour",
          kind: "session" as const,
          usedPercent: 2,
          resetsAt: "2026-12-01T23:30:00.000Z",
        },
      ],
    },
  };
  const liveProviders = [yanSnapshot, sonamSnapshot, liveClaude];
  const effective = resolveProjectSettings(
    {
      ...settings,
      defaultModelSelection: null,
      providerInstances: {
        ...settings.providerInstances,
        [sonam]: { driver: "codex", displayName: "Sonam", enabled: true, config: {} },
      },
    },
    projectId,
  );
  expect(resolveNewChatDefault(effective, liveProviders, projectId, liveAt)).toEqual({
    model: pinned.model,
    options: [{ id: "reasoningEffort", value: "medium" }],
    instanceId: sonam,
  });
  expect(resolveNewChatDefault(effective, [yanSnapshot, liveClaude], projectId, liveAt)).toEqual({
    instanceId: codex,
    model: pinned.model,
    options: [{ id: "reasoningEffort", value: "medium" }],
  });
  const sonamDefault = { ...pinned, instanceId: sonam };
  expect(
    resolveNewChatDefault(
      resolveProjectSettings(
        { ...effective.settings, defaultModelSelection: sonamDefault },
        projectId,
      ),
      liveProviders,
      projectId,
      liveAt,
    ),
  ).toEqual(sonamDefault);
  expect(modelAccountRecommendationCapacity(sonamSnapshot, pinned.model, liveAt)?.spendable).toBe(
    92,
  );
  expect(modelAccountRecommendationCapacity(yanSnapshot, pinned.model, liveAt)?.spendable).toBe(9);
  expect(
    modelAccountRecommendationCapacity(sonamSnapshot, pinned.model, Date.parse(globalReset)),
  ).toBeNull();
  expect(
    modelAccountRecommendationCapacity(
      { ...yanSnapshot, usageLimits: { ...yanSnapshot.usageLimits, checkedAt: globalReset } },
      pinned.model,
      Date.parse(globalReset),
    )?.resetPriority,
  ).toBe(false);
  expect(
    resolveNewChatDefault(resolveProjectSettings(settings, projectId), providers, projectId, now),
  ).toEqual(pinned);
  expect(
    resolveNewChatDefault(
      resolveProjectSettings(
        {
          ...settings,
          projectSettingsOverrides: {
            [projectId]: { defaultModelSelection: pinned },
          },
        },
        projectId,
      ),
      providers,
      projectId,
      now,
    ),
  ).toEqual(pinned);
  expect(
    resolveNewChatDefault(
      resolveProjectSettings(settings, projectId, { defaultModelSelection: pinned }),
      providers,
      projectId,
      now,
    ),
  ).toEqual(pinned);
  expect(
    resolveNewChatDefault(resolveProjectSettings(settings, projectId), [], projectId, now),
  ).toEqual(pinned);
});
