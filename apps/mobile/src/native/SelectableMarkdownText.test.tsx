import { act, useEffect, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { SelectableMarkdownText } from "./SelectableMarkdownText";
import { defaultChatTableGrid } from "./chatTableResponsive";

const layoutHandlers = vi.hoisted(
  () => new Set<(event: { nativeEvent: { layout: { width: number } } }) => void>(),
);

vi.mock("react-native", () => ({
  Platform: { OS: "ios", isPad: false },
  StyleSheet: { hairlineWidth: 1, create: (styles: object) => styles },
  useAnimatedValue: () => 0,
  useWindowDimensions: () => ({ width: 360, fontScale: 1 }),
  Animated: {
    ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
    View: ({
      children,
      style,
    }: {
      children: ReactNode;
      style: { width: number; transform?: unknown };
    }) => (
      <div data-cell-width={style.width} data-pinned={Boolean(style.transform)}>
        {children}
      </div>
    ),
    event: () => () => {},
  },
  ScrollView: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Pressable: ({ children, onPress }: { children: ReactNode; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {children}
    </button>
  ),
  Text: ({
    children,
    style,
    numberOfLines,
  }: {
    children: ReactNode;
    style: { color?: string; textAlign?: string };
    numberOfLines?: number;
  }) => (
    <span data-color={style.color} data-lines={numberOfLines} data-align={style.textAlign}>
      {children}
    </span>
  ),
  View: ({
    children,
    style,
    onLayout,
  }: {
    children: ReactNode;
    style?: { width?: string };
    onLayout?: (event: { nativeEvent: { layout: { width: number } } }) => void;
  }) => {
    useEffect(() => {
      if (!onLayout) return;
      layoutHandlers.add(onLayout);
      return () => {
        layoutHandlers.delete(onLayout);
      };
    }, [onLayout]);
    return <div data-width={style?.width}>{children}</div>;
  },
}));
vi.mock("react-native-reanimated", () => ({
  default: {
    View: ({ children }: { children: ReactNode }) => <div data-row>{children}</div>,
  },
  measure: () => null,
  useAnimatedRef: () => () => {},
  useAnimatedStyle: () => ({}),
  useSharedValue: (value: number) => ({ get: () => value, set: () => {} }),
}));
vi.mock("../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark" }),
}));
vi.mock("../components/ui/Sheet", () => ({
  Sheet: ({
    children,
    onClose,
    title,
  }: {
    children: ReactNode;
    onClose: () => void;
    title: string;
  }) => (
    <section aria-label={title}>
      {children}
      <button type="button" onClick={onClose}>
        Close
      </button>
    </section>
  ),
}));
vi.mock("../components/AssistantCitationSheet", () => ({ AssistantCitationSheet: () => null }));
vi.mock("../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: vi.fn() }));
vi.mock("../lib/mobileTheme", () => ({ themeColorWithAlpha: () => "#abc" }));
vi.mock("../lib/useUniwindTheme", () => ({ useUniwindTheme: () => ({}) }));
vi.mock("./EnrichedMarkdownText", () => ({
  MobileEnrichedMarkdownText: ({
    markdown,
    chatTableCell,
    streaming,
  }: {
    markdown: string;
    chatTableCell?: string;
    streaming?: boolean;
  }) => (
    <pre data-cell={chatTableCell} data-streaming={streaming}>
      {markdown}
    </pre>
  ),
}));

vi.mock("../lib/appHaptics", () => ({ selectionAsync: vi.fn(async () => {}) }));
vi.mock("../components/ui/Menu", () => ({
  Menu: ({
    actions,
    onPressAction,
    children,
  }: {
    actions: ReadonlyArray<{ id: string; title: string }>;
    onPressAction: (event: { nativeEvent: { event: string } }) => void;
    children: ReactNode;
  }) => (
    <div data-row-menu>
      {children}
      {actions.map((action) => (
        <button
          key={action.id}
          type="button"
          onClick={() => onPressAction({ nativeEvent: { event: action.id } })}
        >
          {action.title}
        </button>
      ))}
    </div>
  ),
}));

it("toggles only the selected iPhone chat table and keeps links in both views", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const explanation =
    "You already picked [IINA][player] for the Mac setup, so these two players overlap.";
  const first = `| Category | Size | Why |\n| --- | --- | --- |\n| Playback | 141 MB | ${explanation} |`;
  const second =
    "| App | Size | Use | Last used | Owner | Status | Notes |\n| --- | --- | --- | --- | --- | --- | --- |\n| VLC | 141 MB | Video | Nov 18 | Yan | Remove | Duplicate |";
  const definition = "[player]: https://iina.io";
  try {
    act(() =>
      root.render(
        <SelectableMarkdownText
          chatTables
          markdown={`Before\n\n${first}\n\nBetween\n\n${second}\n\n${definition}`}
          textStyle={
            { linkColor: "#abc", fontSize: 14 } as Parameters<
              typeof SelectableMarkdownText
            >[0]["textStyle"]
          }
        />,
      ),
    );
    const buttons = () => [...container.querySelectorAll("button")];
    expect(buttons().map((button) => button.textContent)).toEqual(["View grid", "View grid"]);
    expect(container.querySelector('pre[data-cell="primary"]')?.textContent).toBe("Playback");
    expect(container.textContent).toContain("[IINA][player]");
    const labels = [...container.querySelectorAll("span[data-color]")];
    expect(
      labels.find((label) => label.textContent === "Category")?.getAttribute("data-color"),
    ).toBe("#93baff");
    expect(labels.find((label) => label.textContent === "Why")?.getAttribute("data-color")).toBe(
      "#ffa1a7",
    );
    const wideTableLabels = labels.filter((label) =>
      ["App", "Size", "Use", "Last used", "Owner", "Status", "Notes"].includes(label.textContent!),
    );
    wideTableLabels.shift(); // The first table also has a Size label.
    expect(wideTableLabels).toHaveLength(7);
    expect(new Set(wideTableLabels.map((label) => label.getAttribute("data-color"))).size).toBe(7);
    expect(wideTableLabels.every((label) => label.parentElement?.dataset.width === "30%")).toBe(
      true,
    );
    expect(container.textContent).toContain(definition);

    act(() => buttons()[0]!.click());
    expect(buttons()[0]?.textContent).toBe("View stacked rows");
    expect(buttons().at(-1)?.textContent).toBe("View grid");
    expect(container.textContent).toContain("Between");
    expect(container.querySelectorAll('[data-pinned="true"]')).toHaveLength(2);
    expect(
      Number(container.querySelector('[data-pinned="true"]')?.getAttribute("data-cell-width")),
    ).toBeLessThanOrEqual(328 * 0.3);
    expect(container.querySelector('[data-align="right"]')?.textContent).toBe("Size");
    const preview = container.querySelector('[data-lines="2"]');
    expect(preview?.textContent).toContain("You already picked IINA");
    expect(container.textContent).not.toContain(explanation);
    act(() => preview?.closest("button")?.click());
    expect(container.querySelector('section[aria-label="Why"]')?.textContent).toContain(
      explanation,
    );
    expect(container.querySelector('section[aria-label="Why"]')?.textContent).toContain(definition);
    act(() =>
      buttons()
        .find((button) => button.textContent === "Close")
        ?.click(),
    );

    act(() => buttons()[0]!.click());
    expect(container.querySelector('pre[data-cell="primary"]')?.textContent).toBe("Playback");
    expect(container.textContent).not.toContain(first);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("quotes a chat table row from its long-press menu in both views", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const onReplyTableRow = vi.fn();
  const table =
    "| Deal | Status | Next |\n| --- | --- | --- |\n| [Lola](https://example.com) | `waiting` | Call |\n| Venus | Live |  |";
  try {
    act(() =>
      root.render(
        <SelectableMarkdownText
          chatTables
          markdown={table}
          onReplyTableRow={onReplyTableRow}
          textStyle={
            { linkColor: "#abc", fontSize: 14 } as Parameters<
              typeof SelectableMarkdownText
            >[0]["textStyle"]
          }
        />,
      ),
    );
    const replyButtons = () =>
      [...container.querySelectorAll("button")].filter(
        (button) => button.textContent === "Reply quoting this row",
      );
    // Stacked rows: one menu per label, so a row's labels all quote that row.
    expect(replyButtons()).toHaveLength(6);
    act(() => replyButtons()[3]!.click());
    expect(onReplyTableRow).toHaveBeenLastCalledWith("> Deal: Venus · Status: Live\n\n");

    act(() =>
      [...container.querySelectorAll("button")]
        .find((button) => button.textContent === "View grid")!
        .click(),
    );
    // Grid: one menu per body row, none on the header.
    expect(replyButtons()).toHaveLength(2);
    act(() => replyButtons()[0]!.click());
    expect(onReplyTableRow).toHaveBeenLastCalledWith(
      "> Deal: Lola · Status: waiting · Next: Call\n\n",
    );
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("defaults to grid in wide panes and stacked in narrow panes, resetting manual overrides at a width-class change", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const table = "| App | Status |\n| --- | --- |\n| VLC | Keep |";
  try {
    act(() =>
      root.render(
        <SelectableMarkdownText
          chatTables
          markdown={table}
          textStyle={
            { linkColor: "#abc", fontSize: 14 } as Parameters<
              typeof SelectableMarkdownText
            >[0]["textStyle"]
          }
        />,
      ),
    );
    const toggle = () =>
      [...container.querySelectorAll("button")].find((button) =>
        /View grid|View stacked rows/.test(button.textContent ?? ""),
      )!;
    const width = (value: number) =>
      act(() => {
        for (const handler of layoutHandlers)
          handler({ nativeEvent: { layout: { width: value } } });
      });
    expect(defaultChatTableGrid(466)).toBe(false);
    expect(defaultChatTableGrid(519)).toBe(false);
    expect(defaultChatTableGrid(520)).toBe(true);
    expect(defaultChatTableGrid(740)).toBe(true);
    expect(toggle().textContent).toBe("View grid");
    width(720);
    expect(toggle().textContent).toBe("View stacked rows");
    act(() => toggle().click());
    expect(toggle().textContent).toBe("View grid");
    width(680);
    expect(toggle().textContent).toBe("View grid");
    width(390);
    expect(toggle().textContent).toBe("View grid");
    act(() => toggle().click());
    expect(toggle().textContent).toBe("View stacked rows");
    width(720);
    expect(toggle().textContent).toBe("View stacked rows");
    width(400);
    expect(toggle().textContent).toBe("View grid");
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});

it("settles streamed responsive tables without replacing preceding prose or losing the final table", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const prose = "The summary is ready.\n\n";
  const header = "| App | Status |\n| --- | --- |";
  const table = header + "\n| VLC | Keep |";
  const render = (markdown: string, streaming: boolean) =>
    act(() =>
      root.render(
        <SelectableMarkdownText
          chatTables
          streaming={streaming}
          markdown={markdown}
          textStyle={
            { linkColor: "#abc", fontSize: 14 } as Parameters<
              typeof SelectableMarkdownText
            >[0]["textStyle"]
          }
        />,
      ),
    );
  try {
    render(prose, true);
    const first = container.querySelector("pre");
    expect(first?.dataset.streaming).toBe("true");
    render(prose + table, true);
    expect(container.querySelector("pre")).toBe(first);
    expect(first?.dataset.streaming).toBe("false");
    expect(container.querySelectorAll("button")).toHaveLength(0);
    render(prose + table, false);
    expect(container.querySelector("pre")).toBe(first);
    expect(container.textContent).toContain("VLC");
    expect(container.textContent).toContain("Keep");
    expect(container.querySelectorAll("button")).toHaveLength(1);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
