import { DEFAULT_SERVER_SETTINGS } from "@t3tools/contracts";
import * as Option from "effect/Option";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/shell";
import { TIDY_RETITLE_BATCH_LIMIT } from "@t3tools/client-runtime/personal/tidy";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { TodayTidySection } from "./TodayTidySection";

const { regenerateTitle } = vi.hoisted(() => ({
  regenerateTitle: vi.fn(async () => ({ _tag: "Success", value: { status: "renamed" } })),
}));

const { archiveWork, switchAccount, current, readConfigs } = vi.hoisted(() => ({
  readConfigs: vi.fn((config: Map<unknown, unknown>) => config),
  switchAccount: vi.fn(async () => ({ _tag: "Success" })),
  archiveWork: vi.fn(async () => ({ _tag: "Success" })),
  current: new Map<string, EnvironmentThreadShell>(),
}));

type Action = {
  label: string;
  onPress: () => void;
  disabled?: boolean;
};

function ActionButton({ label, onPress, disabled }: Action) {
  return (
    <button type="button" disabled={disabled} onClick={onPress}>
      {label}
    </button>
  );
}

vi.mock("@effect/atom-react", () => ({
  useAtomValue: (value: unknown) => value,
}));
vi.mock("expo-haptics", () => ({
  notificationAsync: async () => {},
  NotificationFeedbackType: { Success: "success" },
}));
vi.mock("react-native", () => ({
  Pressable: () => null,
  TextInput: () => null,
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../../components/ui/Button", () => ({ Button: ActionButton }));
vi.mock("../../../components/ui/ListRow", () => ({ ListRow: ActionButton }));
vi.mock("../../../components/ui/ListActionRow", () => ({ ListActionRow: ActionButton }));
vi.mock("../../../components/ui/ListSection", () => ({
  ListSection: ({ children, trailing }: { children: ReactNode; trailing?: ReactNode }) => (
    <section>
      {trailing}
      {children}
    </section>
  ),
}));
vi.mock("../../../components/ui/SegmentedControl", () => ({ SegmentedControl: () => null }));
vi.mock("../../../components/ui/SelectionRow", () => ({
  SelectionRow: (props: { title: string; selected: boolean; onPress: () => void }) => (
    <button type="button" role="checkbox" aria-checked={props.selected} onClick={props.onPress}>
      {props.title}
    </button>
  ),
}));
vi.mock("../../../state/atom-registry", () => ({
  appAtomRegistry: {
    get: (id: string | Map<unknown, unknown>) =>
      typeof id === "string" ? current.get(id) : readConfigs(id),
  },
}));
vi.mock("../../../state/server", () => ({
  environmentServerConfigsAtom: new Map([
    [
      "mac",
      {
        settings: {
          ...DEFAULT_SERVER_SETTINGS,
          modelPresets: [
            {
              name: "Work",
              id: "work",
              modelSelection: { instanceId: "codex", model: "gpt-6.2-sol" },
            },
          ],
        },
        providers: [
          {
            instanceId: "codex",
            driver: "codex",
            displayName: "Yan",
            enabled: true,
            installed: true,
            status: "ready",
            auth: { status: "authenticated" },
            usageLimits: {
              checkedAt: "2026-12-01T12:00:00Z",
              windows: [
                {
                  kind: "weekly",
                  usedPercent: 10,
                  resetsAt: "2026-12-02T12:00:00Z",
                  windowDurationMins: 10080,
                },
              ],
            },
            models: [{ slug: "gpt-6.2-sol", name: "Sol", isCustom: false }],
          },
        ],
      },
    ],
  ]),
}));
vi.mock("../../../state/presentation", () => ({
  connectedEnvironmentIdsAtom: ["mac"],
  threadListEnvironmentsAtom: { titleRegenerationEnvironmentIds: new Set(["mac"]) },
}));
vi.mock("../../../state/session", () => ({
  useEnvironmentsWithScope: () => new Set(["mac"]),
  readEnvironmentScope: () => true,
}));
vi.mock("../../../state/threads", () => ({
  threadEnvironment: { regenerateTitle, archive: archiveWork, setModelSelection: switchAccount },
  environmentThreadShells: { threadShellAtom: (ref: { threadId: string }) => ref.threadId },
  useEnvironmentThread: (_env: string, id: string) => ({
    status: "live",
    data: Option.some({
      messages: [
        { role: "user", text: id === "Save" ? "Summarize decisions and takeaways" : "Fix tests" },
        {
          role: "assistant",
          runId: id,
          streaming: false,
          text:
            id === "Hold"
              ? "Waiting on confirmation."
              : id.startsWith("Switch")
                ? "The work is still incomplete."
                : "Fixed the failing tests.",
        },
      ],
    }),
    error: Option.none(),
  }),
}));
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: (command: unknown) => command,
}));
vi.mock("../../archive/useArchivedThreadSnapshots", () => ({
  refreshArchivedThreadsForEnvironment: () => {},
}));
vi.mock("../../threads/threadListV2", () => ({
  resolveThreadListV2Status: () => "ready",
}));

function candidate(id: string, hour: string): EnvironmentThreadShell {
  return {
    id,
    title: id,
    projectId: "project",
    environmentId: "mac",
    archivedAt: null,
    deletedAt: null,
    titleRegeneration: null,
    source: {},
    latestRun: null,
    latestUserMessageAt: `2026-11-30T${hour}:00:00Z`,
  } as unknown as EnvironmentThreadShell;
}

it("preserves the reviewed batch at the cap and renames only still-eligible selections", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  regenerateTitle.mockClear();
  const container = document.createElement("div");
  const root = createRoot(container);
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  const chosen = candidate("Existing suggestion", "10");
  const vanished = candidate("Removed by another client", "09");
  const arrived = candidate("New suggestion", "11");
  const reviewed = [
    chosen,
    vanished,
    ...Array.from({ length: TIDY_RETITLE_BATCH_LIMIT - 2 }, (_, index) =>
      candidate(`Suggestion ${index + 3}`, "08"),
    ),
  ];
  const render = (threads: readonly EnvironmentThreadShell[]) =>
    act(() =>
      root.render(
        <TodayTidySection
          threads={threads}
          projects={[]}
          nowMs={Date.parse("2026-11-30T12:00:00Z")}
          onOpenThread={() => {}}
          onToast={() => {}}
        />,
      ),
    );
  const buttons = () => [...container.querySelectorAll("button")];
  const button = (label: string) => {
    const node = buttons().find((entry) => entry.textContent === label);
    expect(node, label).toBeDefined();
    return node!;
  };
  const renameLabel = () =>
    buttons().find((entry) => entry.textContent?.startsWith("Rename "))?.textContent;

  render(reviewed);
  act(() => button("Review suggestions").click());
  expect(button(chosen.title).getAttribute("aria-checked")).toBe("true");
  expect(button(vanished.title).getAttribute("aria-checked")).toBe("true");
  expect(renameLabel()).toBe(`Rename ${TIDY_RETITLE_BATCH_LIMIT} threads`);

  render([arrived, ...reviewed]);
  expect(container.textContent).not.toContain(arrived.title);
  expect(button(reviewed.at(-1)!.title).getAttribute("aria-checked")).toBe("true");
  expect(renameLabel()).toBe(`Rename ${TIDY_RETITLE_BATCH_LIMIT} threads`);

  render([arrived, chosen]);
  expect(button(arrived.title).getAttribute("aria-checked")).toBe("false");
  expect(container.textContent).not.toContain(vanished.title);
  expect(renameLabel()).toBe("Rename 1 thread");
  await act(async () => button("Rename 1 thread").click());
  expect(regenerateTitle.mock.calls).toEqual([
    [{ environmentId: "mac", input: { threadId: chosen.id } }],
  ]);

  act(() => button(arrived.title).click());
  await act(async () => button("Rename 1 thread").click());
  expect(regenerateTitle.mock.calls).toEqual([
    [{ environmentId: "mac", input: { threadId: chosen.id } }],
    [{ environmentId: "mac", input: { threadId: arrived.id } }],
  ]);
});

it("applies only checked work from the preview and skips a thread changed after review", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const container = document.createElement("div");
  const root = createRoot(container);
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  const now = Date.parse("2026-12-01T12:05:00Z");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(now);
  using _clock = { [Symbol.dispose]: () => vi.useRealTimers() };
  const rows = [
    "Reviewed",
    "Changed",
    "Switch",
    "Switch after reset",
    "Save",
    "Hold",
    "Unselected",
  ].map(
    (id) =>
      ({
        ...candidate(id, "10"),
        providerInstanceId: "codex_codex_sonam",
        lineage: {},
        pendingBackgroundTasks: [],
        updatedAt: "2026-11-30",
        latestRun: { runId: id, status: "completed" },
      }) as unknown as EnvironmentThreadShell,
  );
  for (const row of rows) current.set(row.id, row);
  act(() =>
    root.render(
      <TodayTidySection
        threads={rows}
        projects={[]}
        nowMs={now}
        onOpenThread={() => {}}
        onToast={() => {}}
      />,
    ),
  );
  const buttons = (label: string) =>
    [...container.querySelectorAll("button")].filter((b) => b.textContent === label);
  const click = (label: string) => act(() => buttons(label)[0]!.click());
  click("Review selected threads");
  click("Reviewed");
  click("Changed");
  for (const id of ["Switch", "Switch after reset", "Save", "Hold"]) click(id);
  click("Preview selected threads (6)");
  expect(container.textContent).toContain("Save the outcome before archiving");
  expect(container.textContent).toContain("Waiting on a dependency");
  for (const button of buttons("Switch to Yan · Sol")) act(() => button.click());
  readConfigs.mockImplementationOnce((config) => config).mockImplementationOnce(() => new Map());
  expect(switchAccount).not.toHaveBeenCalled();
  expect(container.textContent).not.toContain("Unselected");
  expect(buttons("Archive completed work")).toHaveLength(2);
  for (const button of buttons("Archive completed work")) act(() => button.click());
  expect(archiveWork).not.toHaveBeenCalled();
  current.set("Changed", { ...rows[1]!, updatedAt: "newer" });
  await act(async () => buttons("Approve 4 selected")[0]!.click());
  expect(archiveWork.mock.calls).toEqual([
    [{ environmentId: "mac", input: { threadId: "Reviewed" } }],
  ]);
  expect(switchAccount.mock.calls).toEqual([
    [
      {
        environmentId: "mac",
        input: {
          threadId: "Switch",
          modelSelection: { instanceId: "codex", model: "gpt-6.2-sol" },
        },
      },
    ],
  ]);
  expect(container.textContent).toContain("Account availability changed. Open a new preview.");
  expect(container.textContent).toContain("Thread changed. Open a new preview.");
});
