import type { RuntimeRequestId } from "@t3tools/contracts";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

import type { PendingApproval } from "@t3tools/client-runtime/work-log/thread-feed";

type Children = { readonly children?: ReactNode };

vi.mock("react-native", () => ({
  Pressable: ({ children }: Children) => <div>{children}</div>,
  ScrollView: ({ children }: Children) => <div>{children}</div>,
  View: ({ children }: Children) => <div>{children}</div>,
}));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../components/ui/Button", () => ({
  Button: (props: { label: string; disabled?: boolean; onPress: () => void }) => (
    <button type="button" disabled={props.disabled} onClick={props.onPress}>
      {props.label}
    </button>
  ),
}));
vi.mock("../../components/ui/Sheet", () => ({
  Sheet: ({ children }: Children) => <section role="dialog">{children}</section>,
}));
vi.mock("../../native/NativeScrollViewMarker", () => ({ NativeScrollView: () => null }));
vi.mock("@legendapp/list/react-native", () => ({
  LegendList: (props: {
    data: ReadonlyArray<unknown>;
    keyExtractor: (item: unknown) => string;
    renderItem: (input: { item: unknown }) => ReactNode;
    ListFooterComponent: ReactNode;
  }) => (
    <>
      {props.data.map((item) => (
        <div data-review-part key={props.keyExtractor(item)}>
          {props.renderItem({ item })}
        </div>
      ))}
      {props.ListFooterComponent}
    </>
  ),
}));

import { PendingApprovalCard } from "./PendingApprovalCard";

function mount(detail: string) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const onRespond = vi.fn(async () => {});
  const approval: PendingApproval = {
    requestId: "approval-review" as RuntimeRequestId,
    requestKind: "command",
    createdAt: "2026-11-30T15:00:00Z",
    responseCapability: "live",
    detail,
  };
  const render = (next: PendingApproval) =>
    act(() =>
      root.render(
        <PendingApprovalCard
          approval={next}
          canOperateThread
          respondingApprovalId={null}
          onRespond={onRespond}
        />,
      ),
    );
  render(approval);
  return {
    container,
    requestId: approval.requestId,
    replaceRequest: (requestId: RuntimeRequestId) => render({ ...approval, requestId }),
    onRespond,
    button: (label: string) =>
      Array.from(container.querySelectorAll("button")).find(
        (button) => button.textContent === label,
      ),
    unmount: () => act(() => root.unmount()),
  };
}

it("shows every part in full review and keeps acceptance out of the abbreviated card", () => {
  const detail = `Beginning\n${"a".repeat(65_000)}\nMiddle to review\n${"z".repeat(65_000)}\nEnd`;
  const app = mount(detail);
  try {
    expect(app.container.textContent).not.toContain("Middle to review");
    expect(app.button("Allow once")).toBeUndefined();
    expect(app.button("Allow session")).toBeUndefined();
    expect(app.button("Decline")?.disabled).toBe(false);
    act(() => app.button("Decline")?.click());
    expect(app.onRespond).toHaveBeenCalledWith(app.requestId, "decline");

    act(() => app.button("Review full details")?.click());
    const review = app.container.querySelector('[role="dialog"]');
    expect(review).not.toBeNull();
    expect(
      Array.from(review!.querySelectorAll("[data-review-part]"))
        .map((part) => part.textContent)
        .join(""),
    ).toBe(detail);
    act(() => app.button("Allow once")?.click());
    expect(app.onRespond).toHaveBeenLastCalledWith(app.requestId, "accept");
  } finally {
    app.unmount();
  }
});

it("requires a fresh review when a different request has the same details", () => {
  const app = mount("Long approval ".repeat(700));
  try {
    act(() => app.button("Review full details")?.click());
    expect(app.button("Allow once")?.disabled).toBe(false);
    app.replaceRequest("next-approval-review" as RuntimeRequestId);
    expect(app.container.querySelector('[role="dialog"]')).toBeNull();
    expect(app.button("Allow once")).toBeUndefined();
  } finally {
    app.unmount();
  }
});

it("keeps the original direct actions when the card shows the whole request", () => {
  const app = mount("Read the fixture manifest");
  try {
    expect(app.button("Review full details")).toBeUndefined();
    expect(app.button("Allow session")?.disabled).toBe(false);
    act(() => app.button("Allow session")?.click());
    expect(app.onRespond).toHaveBeenCalledWith(app.requestId, "acceptForSession");
  } finally {
    app.unmount();
  }
});
