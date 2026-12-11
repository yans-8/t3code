import {
  threadFolderTag,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ThreadId,
  type ServerProvider,
} from "@t3tools/contracts";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";
import { openThreadAccountSwap, ThreadAccountSwapDialogHost } from "./ThreadAccountSwapDialog";

const environmentId = EnvironmentId.make("test-account-swap");
const sonam = ProviderInstanceId.make("codex_codex_sonam");
const yan = ProviderInstanceId.make("codex");
const projectId = ProjectId.make("work");
const folder = { id: "audit", name: "Audit" };
const before = {
  instanceId: sonam,
  model: "gpt-6.2-sol",
  options: [{ id: "reasoningEffort", value: "medium" }],
};
const after = { ...before, instanceId: yan };
const dispatch = vi.hoisted(() => vi.fn(async () => ({ _tag: "Success" as const })));

function provider(instanceId: ProviderInstanceId, displayName: string): ServerProvider {
  return {
    instanceId,
    displayName,
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-02T16:00:00Z",
    models: [
      { slug: before.model, name: "GPT-6.2 Sol", isCustom: false, capabilities: null },
      { slug: "gpt-6.2-astra", name: "GPT-6.2 Astra", isCustom: false, capabilities: null },
    ],
    slashCommands: [],
    skills: [],
  };
}

function thread(title: string, tags: string[], project = projectId, selection = before) {
  const source = {
    title,
    id: ThreadId.make(title),
    projectId: project,
    modelSelection: selection,
    status: "idle" as const,
    deletedAt: null,
    archivedAt: null,
    activeRunId: null,
    pendingRuntimeRequest: null,
    tags,
  } as unknown as EnvironmentThreadShell["source"];
  return { ...source, environmentId, source } as unknown as EnvironmentThreadShell;
}

vi.mock(import("../state/primaryEnvironment"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  return { ...(await original()), primaryEnvironmentIdAtom: Atom.make(() => environmentId) };
});
vi.mock(import("../state/server"), async (original) => {
  const { Atom } = await import("effect/reactivity");
  const providers = Atom.make(() => [provider(sonam, "Sonam"), provider(yan, "Yan")]);
  return { ...(await original()), providersIgnoringCheckedAtAtom: () => providers };
});
vi.mock(import("../hooks/useSettings"), async (original) => ({
  ...(await original()),
  useEnvironmentSettings: (() => ({
    ...DEFAULT_SERVER_SETTINGS,
    providerInstances: {
      ...DEFAULT_SERVER_SETTINGS.providerInstances,
      [sonam]: { driver: ProviderDriverKind.make("codex"), enabled: true },
    },
    threadFolders: [folder],
  })) as never,
  useEnvironmentModelPresets: () => [],
}));
vi.mock(import("../state/entities"), async (original) => ({
  ...(await original()),
  useQuietThreadShells: () => [
    thread("Selected audit", [threadFolderTag(folder.id)]),
    thread("Unfiled audit", []),
    thread("Yan audit", [], projectId, after),
    thread("Other project audit", [threadFolderTag(folder.id)], ProjectId.make("elsewhere")),
  ],
  useProjects: (() => [{ environmentId, id: projectId, title: "Work" }]) as never,
}));
vi.mock(import("../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentScope: () => true,
}));
vi.mock(import("../state/use-orchestration-command"), async (original) => ({
  ...(await original()),
  useOrchestrationCommand: (() => dispatch) as never,
}));

it("swaps the intersection and restores its exact selection after reopening", async () => {
  localStorage.removeItem(`t3:account-swap:last:${environmentId}`);
  await using screen = await render(
    <>
      <button onClick={() => openThreadAccountSwap()}>Open swap</button>
      <ThreadAccountSwapDialogHost />
    </>,
  );
  const open = screen.getByRole("button", { name: "Open swap" });
  await open.click();
  const dialog = page.getByRole("dialog");
  await expect.element(dialog).toBeVisible();
  await dialog.getByRole("combobox", { name: "From account" }).selectOptions(sonam);
  await dialog.getByRole("combobox", { name: "To account" }).selectOptions(yan);
  await dialog.getByRole("combobox", { name: "Project" }).selectOptions(projectId);
  await dialog.getByRole("combobox", { name: "Folder" }).selectOptions(folder.id);
  await expect.element(dialog.getByText("Selected audit")).toBeVisible();
  await expect.element(dialog.getByText("Unfiled audit")).not.toBeInTheDocument();
  await expect.element(dialog.getByText("Other project audit")).not.toBeInTheDocument();
  expect(dispatch).not.toHaveBeenCalled();
  await dialog.getByRole("button", { name: "Swap 1 thread" }).click();
  await expect.element(dialog.getByText("Switched 1 thread.")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
  await open.click();
  await dialog.getByRole("button", { name: "Undo last swap" }).click();
  await expect.element(dialog.getByText("Restored 1 thread.")).toBeVisible();
  expect(dispatch.mock.calls).toEqual([
    [
      {
        environmentId,
        input: {
          threadId: "Selected audit",
          modelSelection: after,
          expectedModelSelection: before,
        },
      },
    ],
    [
      {
        environmentId,
        input: {
          threadId: "Selected audit",
          modelSelection: before,
          expectedModelSelection: after,
        },
      },
    ],
  ]);
  await dialog.getByRole("button", { name: "Close" }).click();
});

it("lists the source before a destination is picked and swaps from all other accounts", async () => {
  await using screen = await render(
    <>
      <button onClick={() => openThreadAccountSwap({ environmentId, from: sonam })}>
        Open from Usage
      </button>
      <ThreadAccountSwapDialogHost />
    </>,
  );
  await screen.getByRole("button", { name: "Open from Usage" }).click();
  const dialog = page.getByRole("dialog");
  const from = dialog.getByRole("combobox", { name: "From account" });
  const to = dialog.getByRole("combobox", { name: "To account" });
  await expect.element(from).toHaveValue(sonam);
  await expect.element(dialog.getByText("Selected audit")).toBeVisible();
  await from.selectOptions(yan);
  await expect.element(dialog.getByText("Yan audit")).toBeVisible();
  await expect.element(dialog.getByText("Selected audit")).not.toBeInTheDocument();
  await from.selectOptions(from.getByRole("option", { name: "All", exact: true }));
  await to.selectOptions(sonam);
  await expect.element(dialog.getByText("Yan audit")).toBeVisible();
  await expect.element(dialog.getByText("Selected audit")).not.toBeInTheDocument();
  await expect.element(dialog.getByRole("button", { name: "Swap 1 thread" })).toBeEnabled();
  await dialog.getByRole("button", { name: "Close" }).click();
});

it("applies the explicitly selected destination model shown in the preview", async () => {
  dispatch.mockClear();
  await using screen = await render(
    <>
      <button onClick={() => openThreadAccountSwap({ environmentId, from: yan })}>Open swap</button>
      <ThreadAccountSwapDialogHost />
    </>,
  );
  await screen.getByRole("button", { name: "Open swap" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("combobox", { name: "To account" }).selectOptions(sonam);
  const model = dialog.getByRole("combobox", { name: "To model" });
  await expect.element(model).toHaveValue("");
  await model.selectOptions("gpt-6.2-astra");
  await expect.element(dialog.getByRole("listitem").getByText(/Astra/)).toBeVisible();
  await dialog.getByRole("button", { name: "Swap 1 thread" }).click();
  await expect.element(dialog.getByText("Switched 1 thread.")).toBeVisible();
  expect(dispatch).toHaveBeenCalledWith({
    environmentId,
    input: {
      threadId: "Yan audit",
      modelSelection: { instanceId: sonam, model: "gpt-6.2-astra" },
      expectedModelSelection: after,
    },
  });
  await dialog.getByRole("button", { name: "Undo last swap" }).click();
  await expect.element(dialog.getByText("Restored 1 thread.")).toBeVisible();
  await dialog.getByRole("button", { name: "Close" }).click();
});
