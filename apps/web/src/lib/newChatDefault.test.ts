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

it("defaults to the Work account with capacity and honors current and legacy project overrides", () => {
  const now = Date.parse("2026-12-01T15:00:00Z");
  const projectId = ProjectId.make("project");
  const codex = ProviderInstanceId.make("codex");
  const claude = ProviderInstanceId.make("claudeAgent");
  const pinned = { instanceId: codex, model: "gpt-6.2-sol" };
  const work = { instanceId: claude, model: "claude-opus-5-5" };
  const provider = (
    selection: typeof pinned,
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
    resolveNewChatDefault(resolveProjectSettings(settings, projectId), providers, projectId, now),
  ).toEqual(work);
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
