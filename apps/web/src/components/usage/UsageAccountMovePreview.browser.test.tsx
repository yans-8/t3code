import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type ServerProvider,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";
import { UsageAccountMovePreview } from "./UsageAccountMovePreview";

const environmentId = EnvironmentId.make("desk");
const sonam = ProviderInstanceId.make("codex_codex_sonam");
const yan = ProviderInstanceId.make("codex");
const now = Date.parse("2026-11-30T20:28:00Z");
const model = "gpt-6.2-sol";
const settings = {
  ...DEFAULT_SERVER_SETTINGS,
  modelPresets: [{ id: "build", name: "Build", modelSelection: { instanceId: yan, model } }],
};

function thread(title: string, overrides: Partial<EnvironmentThreadShell> = {}) {
  return {
    environmentId,
    id: ThreadId.make(title),
    title,
    projectId: ProjectId.make("work"),
    providerInstanceId: sonam,
    modelSelection: { instanceId: sonam, model },
    updatedAt: "2026-11-30T20:25:00Z",
    archivedAt: null,
    deletedAt: null,
    settledOverride: null,
    lineage: {},
    hasPendingApprovals: false,
    hasPendingUserInput: false,
    pendingBackgroundTasks: [],
    delegatedFrom: null,
    workflowRun: null,
    source: {},
    ...overrides,
  } as EnvironmentThreadShell;
}

vi.mock(import("../../state/entities"), async (original) => ({
  ...(await original()),
  useThreadShells: () => [
    thread("Continue the audit"),
    thread("Review the draft", { hasPendingApprovals: true }),
    thread("Already finished", { settledOverride: "settled" }),
    thread("From another machine", { environmentId: EnvironmentId.make("different") }),
    thread("Already on Yan", { providerInstanceId: yan }),
  ],
  useProjects: () => [],
}));

vi.mock(import("../../hooks/useSettings"), async (original) => ({
  ...(await original()),
  useEnvironmentSettings: (() => settings) as never,
}));

it("shows proposed accounts for open source threads and keeps the preview read-only", async () => {
  const codex: ServerProvider = {
    instanceId: yan,
    driver: ProviderDriverKind.make("codex"),
    displayName: "Yan",
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: new Date(now).toISOString(),
    models: [{ slug: model, name: "GPT-6.2-Sol", isCustom: false, capabilities: null }],
    slashCommands: [],
    skills: [],
  };
  await using screen = await render(
    <UsageAccountMovePreview
      environmentId={environmentId}
      environmentLabel="Desk"
      providers={[codex]}
      now={now}
    />,
  );

  await screen.getByRole("button", { name: "Preview moves from Sonam" }).click();
  const dialog = page.getByRole("dialog");
  await expect.element(dialog.getByText("Continue the audit")).toBeVisible();
  await expect.element(dialog.getByText("Decision pending in source thread")).toBeVisible();
  await expect.element(dialog.getByText(/Yan · 6\.2 Sol/).first()).toBeVisible();
  await expect.element(dialog.getByText("Already finished")).not.toBeInTheDocument();
  await expect.element(dialog.getByText("From another machine")).not.toBeInTheDocument();
  await expect.element(dialog.getByText("Already on Yan")).not.toBeInTheDocument();
  await expect.element(dialog.getByRole("button", { name: "Close" })).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect.element(dialog).not.toBeInTheDocument();
});
