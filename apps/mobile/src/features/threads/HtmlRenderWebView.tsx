import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { useNavigation } from "@react-navigation/native";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  HTML_RENDER_NATIVE_OPEN_IMAGE_SCRIPT,
  htmlRenderFileName,
  htmlRenderFrameHeight,
  htmlRenderThemeFragment,
  htmlRenderThemeMessage,
  readHtmlRenderImageRequest,
  type HtmlRenderReference,
  type HtmlRenderTheme,
} from "@t3tools/shared/htmlRender";
import { T, useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { Platform, Pressable, View, type ColorValue } from "react-native";
import { WebView, type WebViewMessageEvent } from "react-native-webview";

import { SymbolView } from "../../components/ui/AppSymbol";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { AppText as Text } from "../../components/ui/AppText";
import { mobileHtmlRenderTheme } from "../../lib/htmlRenderTheme";
import { useOpenPullRequest } from "../../native/useOpenPullRequest";
import { useAssetUrlState, useRefreshAssetUrl } from "../../state/assets";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { webViewDecelerationRate } from "../../lib/webViewDecelerationRate";

const ROW_BOTTOM_MARGIN = 8;
const FULL_SCREEN_GUTTER = 16;
const MAX_MEASURED_CONTENT_HEIGHTS = 200;

// The height each render's page last reported, so a remounted frame opens at it before its page loads.
const measuredContentHeights = new Map<string, number>();

function rememberContentHeight(attachmentId: string, height: number) {
  measuredContentHeights.delete(attachmentId);
  measuredContentHeights.set(attachmentId, height);
  if (measuredContentHeights.size > MAX_MEASURED_CONTENT_HEIGHTS) {
    const oldest = measuredContentHeights.keys().next().value;
    if (oldest !== undefined) measuredContentHeights.delete(oldest);
  }
}

function useHtmlRenderTheme() {
  const { themeId, themeAppearance, themeVariables, systemColorsActive } =
    useAppearancePreferences();
  return mobileHtmlRenderTheme({
    themeId,
    appearance: themeAppearance,
    variables: themeVariables,
    systemColors: systemColorsActive,
    platform: Platform.OS,
  });
}

function postTheme(view: WebView<object> | null, theme: HtmlRenderTheme) {
  view?.injectJavaScript(
    `window.postMessage(${JSON.stringify(htmlRenderThemeMessage(theme))}, "*"); true;`,
  );
}

const OVERFLOW_MESSAGE_TYPE = "t3-html-render-overflow";

const MOBILE_FIT_CSS =
  "[data-t3-table-scroll]{display:block;width:100%;max-width:100%;min-width:0;overflow-x:auto;-webkit-overflow-scrolling:touch}" +
  "[data-t3-table-scroll]>table{min-width:100%}" +
  ":where(pre){max-width:100%;overflow-x:auto;-webkit-overflow-scrolling:touch}";

// Keep wide tables scrollable inside their own card on narrow mobile viewports so they do not
// punch through card borders or force the whole page to drift horizontally off-screen.
const MOBILE_FIT_SCRIPT = `(function(){var id="t3-mobile-fit";if(!document.getElementById(id)){var s=document.createElement("style");s.id=id;s.textContent=${JSON.stringify(MOBILE_FIT_CSS)};(document.head||document.documentElement).appendChild(s);}function hasScroller(el){for(var a=el.parentElement;a&&a!==document.body&&a!==document.documentElement;a=a.parentElement){var ox=getComputedStyle(a).overflowX;if(ox==="auto"||ox==="scroll")return true;}return false;}function wrap(){var tables=document.querySelectorAll("table");for(var i=0;i<tables.length;i++){var t=tables[i],p=t.parentElement;if(!p||t.closest("[data-t3-table-scroll]")||p.closest("table")||hasScroller(t))continue;var w=document.createElement("div");w.setAttribute("data-t3-table-scroll","1");p.insertBefore(w,t);w.appendChild(t);}}wrap();if(document.body&&window.MutationObserver){var m=new MutationObserver(wrap);m.observe(document.body,{childList:true,subtree:true});}})();true;`;

const OVERFLOW_SCRIPT = `(function(){var last;function report(){var d=document.documentElement,b=document.body;var hs=getComputedStyle(d);var padY=(parseFloat(hs.paddingTop)||0)+(parseFloat(hs.paddingBottom)||0);var h=b?Math.ceil(Math.max(b.scrollHeight,b.getBoundingClientRect().height)+padY):Math.ceil(d.scrollHeight);var x=Math.max(d.scrollWidth,b?b.scrollWidth:0)>window.innerWidth+1,y=Math.max(d.scrollHeight,b?b.scrollHeight:0)>window.innerHeight+1,o=x+","+y+","+h;if(o===last)return;last=o;window.ReactNativeWebView.postMessage(JSON.stringify({type:${JSON.stringify(OVERFLOW_MESSAGE_TYPE)},x:x,y:y,height:h}));}report();if(window.ResizeObserver){var r=new ResizeObserver(report);r.observe(document.documentElement);if(document.body)r.observe(document.body);}window.addEventListener("resize",report);})();true;`;

type Overflow = { readonly x: boolean; readonly y: boolean; readonly height?: number };

const NO_OVERFLOW: Overflow = { x: false, y: false };

function readOverflowMessage(message: unknown): Overflow | null {
  if (
    typeof message !== "object" ||
    message === null ||
    !("type" in message) ||
    message.type !== OVERFLOW_MESSAGE_TYPE ||
    !("x" in message) ||
    typeof message.x !== "boolean" ||
    !("y" in message) ||
    typeof message.y !== "boolean"
  ) {
    return null;
  }
  const height =
    "height" in message &&
    typeof message.height === "number" &&
    Number.isFinite(message.height) &&
    message.height > 0
      ? message.height
      : undefined;
  return height === undefined
    ? { x: message.x, y: message.y }
    : { x: message.x, y: message.y, height };
}

function parseMessage(data: string): unknown {
  try {
    return JSON.parse(data);
  } catch {
    return null;
  }
}

function imagePreviewSource(message: unknown): FilePreviewSource | null {
  const request = readHtmlRenderImageRequest(message);
  if (request === undefined) return null;
  const gallery = request.images.map((image) => ({
    kind: "image" as const,
    uri: image.src,
    name: image.name,
  }));
  const selected = gallery[request.index];
  return selected ? { ...selected, gallery } : null;
}

const withoutFragment = (url: string) => url.split("#", 1)[0];

export function HtmlRenderWebView(props: {
  readonly uri: string;
  readonly title: string;
  readonly nested: boolean;
  readonly onContentHeight?: (height: number) => void;
  readonly onLoadError?: () => void;
}) {
  const theme = useHtmlRenderTheme();
  const openLink = useOpenPullRequest();
  const [initialTheme] = useState(theme);
  const [generation, setGeneration] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [overflow, setOverflow] = useState(NO_OVERFLOW);
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const webView = useRef<WebView<object>>(null);
  const crashes = useRef(0);
  const shownTheme = useRef<HtmlRenderTheme | null>(null);
  const source = { uri: props.uri + htmlRenderThemeFragment(initialTheme) };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- posts theme changes into the already loaded WebView
  useEffect(() => {
    if (shownTheme.current === null || shownTheme.current === theme) return;
    shownTheme.current = theme;
    postTheme(webView.current, theme);
  }, [theme]);
  const restart = () => {
    crashes.current += 1;
    if (crashes.current > 1) {
      props.onLoadError?.();
      return;
    }
    shownTheme.current = null;
    setLoaded(false);
    setOverflow(NO_OVERFLOW);
    setGeneration((value) => value + 1);
  };
  const scrollable = !props.nested || overflow.x || overflow.y;
  return (
    <View
      style={
        props.nested
          ? { flex: 1 }
          : {
              flex: 1,
              paddingHorizontal: FULL_SCREEN_GUTTER,
              backgroundColor: theme.variables["--background"],
            }
      }
    >
      <WebView<object>
        key={generation}
        ref={webView}
        source={source}
        accessibilityLabel={props.title}
        style={{ flex: 1, backgroundColor: "transparent" }}
        allowsInlineMediaPlayback
        contentInsetAdjustmentBehavior={props.nested ? "never" : "automatic"}
        bounces={!props.nested}
        showsVerticalScrollIndicator={!props.nested}
        showsHorizontalScrollIndicator={!props.nested || overflow.x}
        scrollEnabled={scrollable}
        decelerationRate={webViewDecelerationRate}
        // Android's patched WebView always keeps horizontal drags. Only pages
        // with vertical overflow hold vertical drags until they reach an edge.
        nestedScrollEnabled={props.nested && overflow.y}
        overScrollMode={props.nested ? "never" : "always"}
        onShouldStartLoadWithRequest={(request) =>
          request.isTopFrame === false ||
          withoutFragment(request.url) === withoutFragment(props.uri)
        }
        onOpenWindow={(event) => {
          const url = event.nativeEvent.targetUrl;
          if (/^https?:/i.test(url)) void openLink(url);
        }}
        onLoadEnd={() => {
          setLoaded(true);
          shownTheme.current = theme;
          if (theme !== initialTheme) postTheme(webView.current, theme);
        }}
        onError={props.onLoadError}
        onHttpError={props.onLoadError}
        onContentProcessDidTerminate={restart}
        onRenderProcessGone={restart}
        injectedJavaScript={
          props.nested
            ? MOBILE_FIT_SCRIPT + OVERFLOW_SCRIPT + HTML_RENDER_NATIVE_OPEN_IMAGE_SCRIPT
            : MOBILE_FIT_SCRIPT + HTML_RENDER_NATIVE_OPEN_IMAGE_SCRIPT
        }
        onMessage={(event: WebViewMessageEvent) => {
          const message = parseMessage(event.nativeEvent.data);
          const image = imagePreviewSource(message);
          if (image !== null) {
            setPreview(image);
            return;
          }
          const next = props.nested ? readOverflowMessage(message) : null;
          if (next !== null) {
            setOverflow((current) =>
              current.x === next.x && current.y === next.y ? current : { x: next.x, y: next.y },
            );
            if (next.height !== undefined) props.onContentHeight?.(next.height);
          }
        }}
      />
      <FilePreviewModal source={preview} onRequestClose={() => setPreview(null)} />
      {loaded ? null : (
        <View pointerEvents="none" className="absolute inset-0 items-center justify-center">
          <AppActivityIndicator />
        </View>
      )}
    </View>
  );
}

export function ThreadHtmlRender(props: {
  readonly environmentId: EnvironmentId;
  readonly threadId: ThreadId;
  readonly render: HtmlRenderReference;
  readonly frameWidth: number;
  readonly iconColor: ColorValue;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { attachmentId, title } = props.render;
  const [expanded, setExpanded] = useState(true);
  const [measured, setMeasured] = useState<{
    readonly attachmentId: string;
    readonly height: number;
  } | null>(() => {
    const remembered = measuredContentHeights.get(attachmentId);
    return remembered === undefined ? null : { attachmentId, height: remembered };
  });
  const contentHeight =
    measured?.attachmentId === attachmentId
      ? measured.height
      : measuredContentHeights.get(attachmentId);
  const height = htmlRenderFrameHeight(props.render, props.frameWidth, contentHeight);
  const fileName = htmlRenderFileName(title);
  const resource = {
    _tag: "attachment" as const,
    attachmentId,
    fileName,
    mimeType: "text/html",
    disposition: "inline" as const,
  };
  const asset = useAssetUrlState(props.environmentId, resource);
  const refresh = useRefreshAssetUrl(props.environmentId, resource);
  // Signed URLs are re-minted periodically; following them would reload the page.
  const [uri, setUri] = useState<string | null>(null);
  if (uri === null && asset._tag === "Success") setUri(asset.url);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const retried = useRef(false);
  const handleLoadError = () => {
    if (retried.current) {
      setFailed(true);
      return;
    }
    retried.current = true;
    void refresh().then((next) => {
      if (next === null) setFailed(true);
      else if (next !== uri) setUri(next);
      else setAttempt((value) => value + 1);
    });
  };

  return (
    <View style={{ marginBottom: ROW_BOTTOM_MARGIN }}>
      <View className="min-h-11 flex-row items-center border-b border-border-subtle">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Preview {title}", { title })}
          accessibilityState={{ expanded }}
          className="min-h-11 min-w-0 flex-1 flex-row items-center gap-2 px-3 active:opacity-70"
          onPress={() => setExpanded((value) => !value)}
        >
          <SymbolView
            name={expanded ? "chevron.down" : "chevron.right"}
            size={12}
            tintColor={props.iconColor}
          />
          <Text numberOfLines={2} textRole="footnote" className="min-w-0 flex-1 font-t3-medium">
            {title}
          </Text>
        </Pressable>
        {uri !== null && !failed ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Open {title}", { title })}
            className="size-11 items-center justify-center"
            onPress={() =>
              navigation.navigate("ThreadAttachment", {
                environmentId: String(props.environmentId),
                threadId: String(props.threadId),
                attachmentId,
                name: fileName,
                mimeType: "text/html",
                sizeBytes: "0",
                htmlRender: "1",
              })
            }
          >
            <SymbolView
              name="arrow.up.left.and.arrow.down.right"
              size={12}
              tintColor={props.iconColor}
              type="monochrome"
            />
          </Pressable>
        ) : null}
      </View>
      <View
        style={{ height: expanded ? height : 0, overflow: "hidden" }}
        accessibilityElementsHidden={!expanded}
        importantForAccessibility={expanded ? "auto" : "no-hide-descendants"}
        pointerEvents={expanded ? "auto" : "none"}
      >
        <View style={{ height }}>
          {uri !== null && !failed ? (
            <HtmlRenderWebView
              key={`${uri}:${attempt}`}
              uri={uri}
              title={title}
              nested
              onContentHeight={(next) => {
                rememberContentHeight(attachmentId, next);
                setMeasured({ attachmentId, height: next });
              }}
              onLoadError={handleLoadError}
            />
          ) : failed || asset._tag === "Failure" ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={gt("Reload {title}", { title })}
              className="flex-1 items-center justify-center"
              onPress={() => {
                retried.current = false;
                setFailed(false);
                if (uri === null) void refresh().then((next) => next !== null && setUri(next));
              }}
            >
              <Text className="text-sm text-foreground-muted">
                <T>Page unavailable</T>
              </Text>
            </Pressable>
          ) : (
            <View className="flex-1 items-center justify-center">
              <AppActivityIndicator />
            </View>
          )}
        </View>
      </View>
    </View>
  );
}
