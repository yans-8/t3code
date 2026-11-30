import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  RunId,
  ThreadId,
  type ServerProvider,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import "~/index.css";
import { render } from "../../../test/render";
import { TidyWorkReview } from "./TidyWorkReview";

const { archive, switchAccount, current } = vi.hoisted(() => ({
  archive: vi.fn(async () => ({ _tag: "Success" })),
  switchAccount: vi.fn(async () => ({ _tag: "Success" })),
  current: new Map<string, EnvironmentThreadShell>(),
}));
const environmentId = EnvironmentId.make("desk");
const source = ProviderInstanceId.make("codex_codex_sonam");
const destination = ProviderInstanceId.make("codex");
const model = "gpt-6.2-sol";
const run = RunId.make("latest");
const datetime = "2026-11-30T20:15:00Z";

function shell(title: string) {
  return {
    environmentId,
    id: ThreadId.make(title),
    projectId: ProjectId.make("project"),
    title,
    providerInstanceId: source,
    updatedAt: datetime,
    archivedAt: null,
    deletedAt: null,
    source: {},
    lineage: {},
    latestRun: { runId: run, status: "completed" },
    runtime: null,
    pendingBackgroundTasks: [],
  } as unknown as EnvironmentThreadShell;
}

const rows = [
  shell("Shipping estimates"),
  shell("Coaching notes"),
  shell("Pickup"),
  shell("Another completed task"),
];

const conversation = new Map([
  [
    "Shipping estimates",
    [
      "Calculate shipping for all deliveries",
      "The quote still needs to include the untested tin rate.",
    ],
  ],
  ["Coaching notes", ["Add a calendar block", "Added the calendar block."]],
  ["Pickup", ["Check for pickup details", "Verified the listing. The pickup remains open."]],
  ["Another completed task", ["Update the notes", "Updated the notes."]],
]);

const provider = {
  instanceId: destination,
  driver: ProviderDriverKind.make("codex"),
  displayName: "Yan",
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
  checkedAt: datetime,
  version: null,
  models: [{ slug: model, name: "GPT-6.2-Sol", isCustom: false, capabilities: null }],
  slashCommands: [],
  skills: [],
} satisfies ServerProvider;

vi.mock(import("../../state/entities"), async (load) => ({
  ...(await load()),
  readThreadShell: ({ threadId }) => current.get(threadId) ?? null,
  useThreadProjection: ((ref: { threadId: ThreadId }) => {
    const [request, reply] = conversation.get(ref.threadId)!;
    return {
      projection: {
        messages: [
          { role: "user", text: request, runId: run },
          { role: "assistant", text: reply, runId: run },
        ],
      },
    };
  }) as never,
  useThreadError: () => null,
}));
vi.mock(import("../../hooks/useSettings"), async (load) => ({
  ...(await load()),
  useEnvironmentSettings: (() => DEFAULT_SERVER_SETTINGS) as never,
}));
vi.mock(import("../../hooks/useThreadActions"), () => ({
  useThreadActions: (() => ({ archiveThread: archive })) as never,
}));
vi.mock(import("../../state/environments"), async (load) => ({
  ...(await load()),
  useEnvironmentProviders: () => new Map([[environmentId, [provider]]]),
}));
vi.mock(import("../../state/session"), async (load) => ({
  ...(await load()),
  useEnvironmentScope: () => true,
}));
vi.mock(import("../../state/use-orchestration-command"), async (load) => ({
  ...(await load()),
  useOrchestrationCommand: (() => switchAccount) as never,
}));

it("previews work and applies only current rows selected for explicit approval", async () => {
  for (const row of rows) current.set(row.id, row);
  await using screen = await render(<TidyWorkReview threads={rows} onNavigate={() => {}} />);
  await screen.getByRole("button", { name: "Preview work" }).click();
  await expect.element(screen.getByText(/Switch to Yan · 6\.2 Sol/)).toBeVisible();
  await expect.element(screen.getByText("Archive completed work").first()).toBeVisible();
  await expect.element(screen.getByText("Waiting on a dependency")).toBeVisible();
  await expect
    .element(screen.getByRole("checkbox", { name: "Select change for Pickup" }))
    .not.toBeInTheDocument();
  expect(archive).not.toHaveBeenCalled();
  expect(switchAccount).not.toHaveBeenCalled();

  for (const title of ["Shipping estimates", "Coaching notes", "Another completed task"]) {
    await screen.getByRole("checkbox", { name: `Select change for ${title}` }).click();
  }
  const stale = rows[3]!;
  current.set(stale.id, { ...stale, hasPendingApprovals: true });
  expect(archive).not.toHaveBeenCalled();
  expect(switchAccount).not.toHaveBeenCalled();

  await screen.getByRole("button", { name: "Approve 3 selected" }).click();
  await expect.element(screen.getByText("Thread changed. Open a new preview.")).toBeVisible();
  expect(archive).toHaveBeenCalledExactlyOnceWith(
    { environmentId, threadId: rows[1]!.id },
    { navigate: false },
  );
  expect(switchAccount).toHaveBeenCalledExactlyOnceWith({
    environmentId,
    input: { threadId: rows[0]!.id, modelSelection: { instanceId: destination, model } },
  });
});
