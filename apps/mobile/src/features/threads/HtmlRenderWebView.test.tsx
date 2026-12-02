import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vite-plus/test";

const harness = vi.hoisted(() => ({
  openedLinks: [] as string[],
  openWindow: null as ((event: { nativeEvent: { targetUrl: string } }) => void) | null,
  message: null as ((event: { nativeEvent: { data: string } }) => void) | null,
  injectedJavaScript: "",
  preview: null as unknown,
  asset: { _tag: "Initial" } as { _tag: string; url?: string },
}));

type Children = { children?: ReactNode };

vi.mock("react-native", () => ({
  Platform: { OS: "ios" },
  View: ({ children, style }: Children & { style?: Record<string, unknown> }) => (
    <div style={style as React.CSSProperties}>{children}</div>
  ),
  Pressable: ({
    children,
    onPress,
    accessibilityState,
  }: Children & {
    onPress: () => void;
    accessibilityState?: { expanded?: boolean };
  }) => (
    <button type="button" aria-expanded={accessibilityState?.expanded} onClick={onPress}>
      {children}
    </button>
  ),
}));
vi.mock("react-native-webview", () => ({
  WebView: (props: {
    onOpenWindow: typeof harness.openWindow;
    onMessage: typeof harness.message;
    injectedJavaScript: string;
  }) => {
    harness.openWindow = props.onOpenWindow;
    harness.message = props.onMessage;
    harness.injectedJavaScript = props.injectedJavaScript;
    return <div data-webview />;
  },
}));
vi.mock("../../components/ui/FilePreviewModal", () => ({
  FilePreviewModal: (props: { source: unknown }) => {
    harness.preview = props.source;
    return null;
  },
}));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: Children) => <span>{children}</span>,
}));
vi.mock("../../lib/htmlRenderTheme", () => ({
  mobileHtmlRenderTheme: () => ({ variables: {} }),
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({}),
}));
vi.mock("../../state/assets", () => ({
  useAssetUrlState: () => harness.asset,
  useRefreshAssetUrl: () => async () => null,
}));
vi.mock("../../native/useOpenPullRequest", () => ({
  useOpenPullRequest: () => async (url: string) => {
    harness.openedLinks.push(url);
    return true;
  },
}));
vi.mock("@react-navigation/native", () => ({ useNavigation: () => ({}) }));

import { HtmlRenderWebView, ThreadHtmlRender } from "./HtmlRenderWebView";

it("opens a render's issue link the way the thread's own links open", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(<HtmlRenderWebView uri="https://assets.test/render.html" title="Links" nested />),
  );

  const issueUrl = "https://github.com/pingdotgg/t3code/issues/41939";
  await act(async () => harness.openWindow?.({ nativeEvent: { targetUrl: issueUrl } }));

  expect(harness.openedLinks).toEqual([issueUrl]);
  await act(async () => root.unmount());
});

it("opens a tapped render image in the image viewer with the page's other images", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <HtmlRenderWebView uri="https://assets.test/render.html" title="Gallery" nested={false} />,
    ),
  );

  expect(harness.injectedJavaScript).toContain("t3/notifications/open-image");
  const images = [
    { src: "data:image/png;base64,AAAA", name: "settings.png" },
    { src: "https://assets.test/profile.png", name: "profile.png" },
  ];
  await act(async () =>
    harness.message?.({
      nativeEvent: {
        data: JSON.stringify({
          jsonrpc: "2.0",
          method: "t3/notifications/open-image",
          params: { src: images[1]!.src, name: images[1]!.name, images, index: 1 },
        }),
      },
    }),
  );

  const gallery = images.map((image) => ({ kind: "image", uri: image.src, name: image.name }));
  expect(harness.preview).toEqual({ ...gallery[1], gallery });
  await act(async () => root.unmount());
});

it("keeps the web view mounted when a thread preview is collapsed and reopened", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  harness.asset = { _tag: "Success", url: "https://assets.test/render.html" };
  try {
    await act(async () =>
      root.render(
        <ThreadHtmlRender
          environmentId={EnvironmentId.make("env")}
          threadId={ThreadId.make("thread")}
          render={{ attachmentId: "html", title: "Links", height: 320 }}
          frameWidth={375}
          iconColor="#222222"
        />,
      ),
    );
    const disclosure = container.querySelector<HTMLButtonElement>("button[aria-expanded]")!;
    const webView = container.querySelector("[data-webview]");
    expect(webView).not.toBeNull();
    expect(disclosure.getAttribute("aria-expanded")).toBe("true");
    await act(async () => disclosure.click());
    expect(disclosure.getAttribute("aria-expanded")).toBe("false");
    await act(async () => disclosure.click());
    expect(disclosure.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelector("[data-webview]")).toBe(webView);
  } finally {
    harness.asset = { _tag: "Initial" };
    await act(async () => root.unmount());
  }
});

it("wraps unwrapped tables in a horizontal scroll container without double-wrapping existing scrollers", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.createElement("div"));
  await act(async () =>
    root.render(
      <HtmlRenderWebView uri="https://assets.test/render.html" title="Tracker" nested={false} />,
    ),
  );

  const stage = document.createElement("div");
  stage.innerHTML =
    '<div class="sec"><table id="raw"><tbody><tr><td>A</td></tr></tbody></table></div>' +
    '<div style="overflow-x:auto"><table id="wrapped"><tbody><tr><td>B</td></tr></tbody></table></div>';
  document.body.appendChild(stage);
  try {
    new Function(harness.injectedJavaScript)();
    expect(document.getElementById("t3-mobile-fit")).not.toBeNull();
    const rawTable = stage.querySelector("#raw")!;
    expect(rawTable.parentElement?.getAttribute("data-t3-table-scroll")).toBe("1");
    const wrappedTable = stage.querySelector("#wrapped")!;
    expect(wrappedTable.parentElement?.getAttribute("data-t3-table-scroll")).toBeNull();
  } finally {
    stage.remove();
    document.getElementById("t3-mobile-fit")?.remove();
    await act(async () => root.unmount());
  }
});

it("resizes ThreadHtmlRender to the live content height reported by the WebView", async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  harness.asset = { _tag: "Success", url: "https://assets.test/render.html" };
  try {
    await act(async () =>
      root.render(
        <ThreadHtmlRender
          environmentId={EnvironmentId.make("env")}
          threadId={ThreadId.make("thread")}
          render={{ attachmentId: "html-tall", title: "Tracker", height: 320 }}
          frameWidth={375}
          iconColor="#222222"
        />,
      ),
    );
    const webView = container.querySelector("[data-webview]")!;
    const frame = webView.parentElement!.parentElement!;
    expect(frame.style.height).toBe("320px");
    await act(async () =>
      harness.message?.({
        nativeEvent: {
          data: JSON.stringify({
            type: "t3-html-render-overflow",
            x: false,
            y: false,
            height: 842,
          }),
        },
      }),
    );
    expect(frame.style.height).toBe("842px");
  } finally {
    harness.asset = { _tag: "Initial" };
    await act(async () => root.unmount());
  }
});
