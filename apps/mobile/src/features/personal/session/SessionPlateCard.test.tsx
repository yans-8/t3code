import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { EnvironmentId, ThreadId, sessionThreadTag } from "@t3tools/contracts";
import { OpenPlateLaneContext, SessionPlateCard } from "./SessionPlateCard";
import { plateThreadId } from "./sessionPlateLane";

const coordinator = { environmentId: EnvironmentId.make("host"), threadId: ThreadId.make("desk") };
const stable = plateThreadId(coordinator.threadId, "abc");
const lane = {
  id: stable,
  title: "Previous title",
  tags: [sessionThreadTag(coordinator.threadId)],
  archivedAt: null as string | null,
  deletedAt: null,
  settledOverride: null as string | null,
};
const inventory = { lanes: [] as (typeof lane)[], live: true, complete: true };
let operate = true;
let denied = false;
const start = vi.fn(),
  tag = vi.fn(),
  unsettle = vi.fn(),
  unarchive = vi.fn(),
  open = vi.fn();
vi.mock("react-native", () => ({
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({
    children,
    onPress,
    disabled,
  }: {
    children: ReactNode;
    onPress: () => void;
    disabled: boolean;
  }) => (
    <button onClick={onPress} disabled={disabled}>
      {children}
    </button>
  ),
}));
vi.mock("gt-react-native", () => ({ useGT: () => (text: string) => text }));
vi.mock("../../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../../components/ui/AppSymbol", () => ({ SymbolView: () => <span data-chevron /> }));
vi.mock("./SessionPinnedCard", () => ({ SessionPinnedCard: () => null }));
vi.mock("./sessionPlateInventory", () => ({ sessionPlateInventory: () => "inventory" }));
vi.mock("@effect/atom-react", () => ({ useAtomValue: () => inventory }));
vi.mock("../../../state/atom-registry", () => ({ appAtomRegistry: { get: () => inventory } }));
vi.mock("../../../state/entities", () => ({
  useQuietThreadShell: () => ({ projectId: "project" }),
}));
vi.mock("../../../state/session", () => ({
  useEnvironmentScope: () => operate,
  readEnvironmentScope: () => operate,
  useEnvironmentScopeDenied: () => denied,
  readEnvironmentScopeDenied: () => denied,
}));
vi.mock("../../../state/threads", () => ({
  threadEnvironment: {
    startTurn: "start",
    setTag: "tag",
    unsettle: "unsettle",
    unarchive: "unarchive",
  },
}));
vi.mock("../../../state/use-atom-command", () => ({
  useAtomCommand: (key: "start" | "tag" | "unarchive" | "unsettle") =>
    ({ start, tag, unarchive, unsettle })[key],
}));
vi.mock("../../archive/useArchivedThreadSnapshots", () => ({
  refreshArchivedThreadsForEnvironment: vi.fn(),
}));

const container = document.createElement("div");
let root: ReturnType<typeof createRoot>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  root = createRoot(container);
  inventory.lanes = [];
  inventory.live = true;
  inventory.complete = true;
  operate = true;
  denied = false;
  for (const command of [start, tag, unarchive, unsettle])
    command.mockReset().mockResolvedValue({ _tag: "Success" });
  open.mockClear();
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
// Each render mounts a fresh fixture. Tap-time checks below change the host state without remounting.
let fixtureId = 0;
function render() {
  act(() =>
    root.render(
      <OpenPlateLaneContext key={++fixtureId} value={open}>
        <SessionPlateCard
          threadRef={coordinator}
          streaming={false}
          messageId="plate"
          send={null}
          text={"| Task ID | Item |\n|--|--|\n| abc | New title |"}
        />
      </OpenPlateLaneContext>,
    ),
  );
  return container.querySelector("button")!;
}
it("opens the renamed lane offline with read-only access and zero commands", async () => {
  inventory.lanes = [lane];
  inventory.live = false;
  operate = false;
  const button = render();
  expect(button.textContent).toContain("Open");
  expect(container.querySelector("[data-chevron]")).not.toBeNull();
  await act(async () => button.click());
  expect(open).toHaveBeenCalledWith({ ...coordinator, threadId: stable });
  for (const command of [start, tag, unarchive, unsettle]) expect(command).not.toHaveBeenCalled();
});
it("keeps Start and Reopen disabled offline and rejects revoked permission at tap time", async () => {
  inventory.live = false;
  expect(render().disabled).toBe(true);
  expect(container.querySelector("[data-chevron]")).toBeNull();
  inventory.lanes = [{ ...lane, archivedAt: "yesterday" }];
  expect(render().textContent).toContain("Reopen");
  expect(render().disabled).toBe(true);
  expect(container.querySelector("[data-chevron]")).toBeNull();
  inventory.live = true;
  const button = render();
  operate = false;
  await act(async () => button.click());
  expect(unarchive).not.toHaveBeenCalled();
  expect(start).not.toHaveBeenCalled();
});
it("does not convert a stale Open tap into a Start", async () => {
  inventory.lanes = [lane];
  const button = render();
  inventory.lanes = [];
  await act(async () => button.click());
  expect(start).not.toHaveBeenCalled();
  expect(open).not.toHaveBeenCalled();
});
it("reopens an archived and settled lane without launching a turn", async () => {
  inventory.lanes = [{ ...lane, archivedAt: "yesterday", settledOverride: "settled" }];
  const button = render();
  await act(async () => button.click());
  expect(unarchive).toHaveBeenCalledOnce();
  expect(unsettle).toHaveBeenCalledOnce();
  expect(open).toHaveBeenCalledOnce();
  expect(start).not.toHaveBeenCalled();
});
it("starts a new lane once on rapid taps, only after inventory is complete", async () => {
  inventory.complete = false;
  expect(render().disabled).toBe(true);
  expect(container.querySelector("[data-chevron]")).toBeNull();
  inventory.complete = true;
  const button = render();
  expect(button.textContent).toContain("Start");
  await act(async () => {
    button.click();
    button.click();
  });
  expect(start).toHaveBeenCalledOnce();
  expect(tag).toHaveBeenCalledTimes(2);
  expect(open).toHaveBeenCalledOnce();
});
