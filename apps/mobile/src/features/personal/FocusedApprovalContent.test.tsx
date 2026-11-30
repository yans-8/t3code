import {
  isAtlasDraft,
  parseEmailBlock,
  type AtlasEmailDraft,
} from "@t3tools/client-runtime/personal/email-cards";
import { act, useContext, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import { PersonalThreadContext } from "../threads/personal/PersonalThreadContext";
import type { FocusedApprovalTarget } from "./focused-approval-version";
import { FocusedApprovalContent } from "./FocusedApprovalContent";

const state = vi.hoisted(() => ({
  current: null as FocusedApprovalTarget | null,
  owner: vi.fn<() => Promise<void>>(async () => {}),
  destination: null as FocusedApprovalTarget["ref"] | null,
}));

vi.mock("@effect/atom-react", () => ({
  useAtomValue: (atom: string) => (atom === "status" ? "live" : state.current),
}));
vi.mock("react-native", () => ({
  ScrollView: ({ children }: { children: ReactNode }) => <section>{children}</section>,
  Pressable: ({ onPress, children }: { onPress: () => void; children: ReactNode }) => (
    <button onClick={onPress}>{children}</button>
  ),
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: { get: (atom: string) => (atom === "status" ? "live" : state.current) },
}));
vi.mock("../../state/session", () => ({ readEnvironmentScope: () => true }));
vi.mock("../../state/threads", () => ({
  environmentThreadDetails: {
    timelineVisibleTurnItemsAtom: () => "rows",
    statusAtom: () => "status",
  },
}));
vi.mock("./focused-approval-target", () => ({ recordFocusedApprovalReceipt: vi.fn() }));
vi.mock("./focused-approval-version", () => ({
  latestFocusedApprovalForTask: (current: FocusedApprovalTarget) => current,
}));
vi.mock("./session/LaneMarkdown", () => ({
  LaneMarkdown: ({ markdown }: { markdown: string }) => <p>{markdown}</p>,
}));
vi.mock("./session/useLaneSend", () => ({
  useLaneSend: (ref: FocusedApprovalTarget["ref"]) => {
    state.destination = ref;
    return state.owner;
  },
}));
vi.mock("../threads/personal/EmailSendEvidence", () => ({
  EmailSendEvidence: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("../threads/personal/EmailCard", () => ({
  EmailCard: ({ draft }: { draft: AtlasEmailDraft }) => {
    const actions = useContext(PersonalThreadContext);
    return (
      <button disabled={!actions?.canOperate} onClick={() => void actions?.send(draft.code)}>
        {draft.body}
      </button>
    );
  },
}));

it("requires inspecting the new version before sending to the owner across a race with an incoming edit", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const node = document.createElement("div");
  const root = createRoot(node);
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  const draft = parseEmailBlock(
    JSON.stringify({
      task_id: "mailer",
      code: "v1",
      to: ["priya@example.com"],
      subject: "Samples",
      body: "Ship Dec 8",
    }),
  );
  if (!draft || !isAtlasDraft(draft)) throw Error("Missing Atlas draft");
  const ref = { environmentId: "host-b", threadId: "acme" } as FocusedApprovalTarget["ref"];
  const target = {
    ref,
    threadTitle: "Acme Packaging",
    messageId: "a1",
    draft,
    sourceText: "A reply for Priya.",
  } as FocusedApprovalTarget;
  state.current = target;
  const render = () => act(() => root.render(<FocusedApprovalContent target={target} />));
  const button = (text: string) =>
    Array.from(node.querySelectorAll("button")).find((el) => el.textContent === text)!;
  render();
  const revised = {
    ...target,
    messageId: "a2",
    draft: { ...draft, code: "v2", body: "Ship Dec 9" },
  };
  state.current = revised;
  act(() => button("Ship Dec 8").click());
  expect(state.owner).not.toHaveBeenCalled();
  render();
  expect(button("Ship Dec 8").disabled).toBe(true);
  act(() => button("Review revised email").click());
  act(() => button("Ship Dec 9").click());
  expect(state.owner).toHaveBeenCalledWith("v2");
  expect(state.destination).toEqual(ref);
});
