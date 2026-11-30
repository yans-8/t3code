import type { ScopedThreadRef } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import type { FocusedApprovalTarget } from "./focused-approval-target";
import { FocusedApprovalEntry } from "./FocusedApprovalEntry";

const state = vi.hoisted(() => ({
  next: null as FocusedApprovalTarget | null,
  dismiss: () => {},
}));
vi.mock("./focused-approval-target", () => ({ useFocusedApprovalTarget: () => state.next }));
vi.mock("./FocusedApprovalContent", () => ({
  FocusedApprovalContent: ({ target }: { target: FocusedApprovalTarget }) => (
    <article>{target.draft.subject}</article>
  ),
}));
vi.mock("gt-react-native", () => ({
  useGT: () => (template: string, fields: Record<string, string>) =>
    template.replace(/\{(\w+)\}/g, (_, key: string) => fields[key] ?? ""),
}));
vi.mock("react-native", () => ({
  Pressable: ({ children, onPress }: { children: ReactNode; onPress: () => void }) => (
    <button onClick={onPress}>{children}</button>
  ),
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children: ReactNode }) => <span>{children}</span>,
}));
vi.mock("../../components/ui/PaneSheet", () => ({
  PaneSheet: ({
    children,
    onDismiss,
    isOpen,
  }: {
    children: ReactNode;
    onDismiss: () => void;
    isOpen: boolean;
  }) => {
    state.dismiss = onDismiss;
    return <aside data-open={isOpen}>{children}</aside>;
  },
}));

it("retains the opened request through queue replacement and restores the original editor after dismissal", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  using _globals = { [Symbol.dispose]: () => vi.unstubAllGlobals() };
  const element = document.createElement("div");
  const root = createRoot(element);
  using _root = { [Symbol.dispose]: () => act(() => root.unmount()) };
  const origin = { environmentId: "mac", threadId: "ember" } as ScopedThreadRef;
  const makeTarget = (threadTitle: string, subject: string): FocusedApprovalTarget => ({
    ref: { ...origin, threadId: threadTitle as ScopedThreadRef["threadId"] },
    threadTitle,
    messageId: "draft",
    sourceText: "Sample request",
    draft: {
      to: ["priya@example.com"],
      subject,
      cc: [],
      bcc: [],
      body: "Hello",
      thread: null,
      threadUrl: null,
      attachments: [],
      taskId: threadTitle,
      code: "sample",
      title: null,
      send: null,
      sourceUrl: null,
    },
  });
  const focusEmber = vi.fn();
  const capture = vi.fn(() => focusEmber);
  const render = () =>
    act(() =>
      root.render(
        <FocusedApprovalEntry origin={origin} originTitle="Ember" captureReturn={capture} />,
      ),
    );
  state.next = makeTarget("Acme", "Mailer samples");
  render();
  act(() => element.querySelector("button")!.click());
  expect(capture).toHaveBeenCalledOnce();
  state.next = makeTarget("Cobalt", "Rate card");
  render();
  expect(element.querySelector("article")?.textContent).toBe("Mailer samples");
  state.next = null;
  render();
  expect(element.querySelector("aside button")?.textContent).toBe("Return to Ember");
  act(() => element.querySelector<HTMLButtonElement>("aside button")!.click());
  expect(element.querySelector("aside")?.dataset.open).toBe("false");
  expect(focusEmber).not.toHaveBeenCalled();
  act(() => {
    state.dismiss();
    state.dismiss();
  });
  expect(focusEmber).toHaveBeenCalledOnce();
  expect(element.textContent).toBe("");
});
