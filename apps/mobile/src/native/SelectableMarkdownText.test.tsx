import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";
import { SelectableMarkdownText } from "./SelectableMarkdownText";

vi.mock("react-native", () => ({
  Platform: { OS: "ios", isPad: false },
  StyleSheet: { hairlineWidth: 1 },
  Pressable: ({ children, onPress }: { children: ReactNode; onPress: () => void }) => (
    <button type="button" onClick={onPress}>
      {children}
    </button>
  ),
  Text: ({ children, style }: { children: ReactNode; style: { color?: string } }) => (
    <span data-color={style.color}>{children}</span>
  ),
  View: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock("gt-react-native", () => ({ useGT: () => (text: string) => text }));
vi.mock("../features/settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({ themeAppearance: "dark" }),
}));
vi.mock("../components/AssistantCitationSheet", () => ({ AssistantCitationSheet: () => null }));
vi.mock("../lib/copyTextWithHaptic", () => ({ copyTextWithHaptic: vi.fn() }));
vi.mock("../lib/mobileTheme", () => ({ themeColorWithAlpha: () => "#abc" }));
vi.mock("../lib/useUniwindTheme", () => ({ useUniwindTheme: () => ({}) }));
vi.mock("./EnrichedMarkdownText", () => ({
  MobileEnrichedMarkdownText: ({ markdown }: { markdown: string }) => <pre>{markdown}</pre>,
}));

it("toggles only the selected iPhone chat table and keeps links in both views", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const root = createRoot(container);
  const first = "| Category | Why |\n| --- | --- |\n| Playback | [IINA][player] |";
  const second = "| App | Size |\n| --- | --- |\n| VLC | 141 MB |";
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
    expect(container.textContent).toContain("#### Playback");
    expect(container.textContent).toContain("[IINA][player]");
    const labels = [...container.querySelectorAll("span[data-color]")];
    expect(
      labels.find((label) => label.textContent === "Category")?.getAttribute("data-color"),
    ).toBe("#93baff");
    expect(labels.find((label) => label.textContent === "Why")?.getAttribute("data-color")).toBe(
      "#78dcb0",
    );
    expect(container.textContent).toContain(definition);

    act(() => buttons()[0]!.click());
    expect(buttons().map((button) => button.textContent)).toEqual([
      "View stacked rows",
      "View grid",
    ]);
    expect(container.textContent).toContain(first);
    expect(container.textContent).not.toContain(second);
    expect(container.textContent).toContain("Between");

    act(() => buttons()[0]!.click());
    expect(container.textContent).toContain("#### Playback");
    expect(container.textContent).not.toContain(first);
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
});
