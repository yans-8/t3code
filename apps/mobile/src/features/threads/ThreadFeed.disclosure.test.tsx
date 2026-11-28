import { act, createElement, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vite-plus/test";
import {
  EnvironmentId,
  MessageId,
  RunId,
  ThreadId,
  TurnItemId,
  type OrchestrationV2ProjectedTurnItem,
  type OrchestrationV2TurnItem,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

import { ThreadFeed } from "./ThreadFeed";
import { buildThreadFeed, type ThreadFeedEntry } from "../../lib/threadActivity";

type ListProps = {
  data: ReadonlyArray<{ id: string }>;
  renderItem(info: { item: { id: string }; index: number }): ReactNode;
  onItemSizeChanged(): void;
};

const list = vi.hoisted(() => {
  const holder = { props: null as ListProps | null };
  const data = () => holder.props?.data ?? [];
  const ref = {
    cancelScroll: () => {},
    anchorVisibleContent: () => undefined,
    clearCaches: () => {},
    reportContentInset: () => {},
    scrollToIndex: () => undefined,
    // Every row is 100 tall, so a row's position is its index times 100.
    getState: () => ({
      data: data(),
      isFollowingEnd: false,
      isAtEnd: false,
      startBuffered: 0,
      endBuffered: data().length - 1,
      indexByKey: (key: string) => {
        const index = data().findIndex((item) => item.id === key);
        return index === -1 ? undefined : index;
      },
      positionAtIndex: (index: number) => (index < data().length ? index * 100 : undefined),
      sizeAtIndex: () => 100,
      elementAtIndex: () => undefined,
      listenToPosition: () => () => {},
      listen: () => () => {},
    }),
  };
  return { holder, ref };
});

vi.mock("@legendapp/list/keyboard", () => ({
  KeyboardAwareLegendList: (props: ListProps) => {
    list.holder.props = props;
    return props.data.map((item, index) =>
      createElement(
        "div",
        { key: item.id, "data-row": item.id },
        props.renderItem({ item, index }),
      ),
    );
  },
}));
vi.mock("@legendapp/list/react-native", () => ({
  useSyncLayout: () => () => {},
  useViewabilityAmount: () => {},
}));
vi.mock("react-native-reanimated", () => {
  const transition = { delay: () => transition, duration: () => transition };
  return {
    default: {
      View: (props: { children?: ReactNode; style?: object; className?: string }) =>
        createElement(
          "div",
          {
            "data-animated": props.className ?? "",
            "data-style": JSON.stringify(props.style ?? null),
          },
          props.children,
        ),
    },
    FadeIn: transition,
    FadeInDown: transition,
    FadeInUp: transition,
  };
});
vi.mock("react-native", () => ({
  Platform: { OS: "android", select: (values: { android?: unknown }) => values.android },
  StyleSheet: { create: (styles: unknown) => styles, absoluteFill: {} },
  useWindowDimensions: () => ({ width: 390, height: 844, fontScale: 1 }),
  Text: ({ children }: { children?: ReactNode }) => createElement("span", null, children),
  AppState: { currentState: "active", addEventListener: () => ({ remove() {} }) },
  AccessibilityInfo: {
    isReduceMotionEnabled: async () => false,
    addEventListener: () => ({ remove() {} }),
  },
  View: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  ScrollView: ({ children }: { children?: ReactNode }) => createElement("div", null, children),
  Pressable: (props: { children?: ReactNode; onPress: () => void }) =>
    createElement("button", { onClick: props.onPress }, props.children),
}));
vi.mock("./thread-work-log", () => ({
  collapsedWorkLogHeight: () => 40,
  ShimmeringWorkContent: () => null,
  ThreadDisclosureChevron: () => null,
  THREAD_DISCLOSURE_TRANSITION_MS: 100,
  ThreadWorkGroupToggle: () => null,
  ThreadThinkingRow: () => null,
  ThreadWorkLog: () => null,
  WORK_GROUP_TOGGLE_HEIGHT: 40,
}));
// Deferred history never arrives, so an open fold keeps its loading bars.
vi.mock("../../state/use-atom-command", () => ({
  useAtomCommand: () => () => new Promise(() => {}),
}));
vi.mock("expo-audio", () => ({}));
vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => true,
  useNavigation: () => ({ navigate: () => {} }),
  useRoute: () => ({ name: "Thread", params: {} }),
  useFocusEffect: () => {},
}));
vi.mock("../../components/PierreEntryIcon", () => ({ PierreEntryIcon: () => null }));
vi.mock("../../components/ui/AppText", () => ({
  AppText: ({ children }: { children?: ReactNode }) => createElement("span", null, children),
}));
vi.mock("../../components/ui/AppSymbol", () => ({ SymbolView: () => null }));
vi.mock("../../components/ui/Button", () => ({ Button: () => null }));
vi.mock("expo", () => ({ requireNativeModule: () => ({ is24HourFormat: () => true }) }));
vi.mock("expo-video", () => ({}));
vi.mock("../../components/VideoThumbnailImage", () => ({ VideoThumbnailImage: () => null }));
vi.mock("../../components/ui/AppActivityIndicator", () => ({ AppActivityIndicator: () => null }));
vi.mock("../../components/MediaActionsMenu", () => ({}));
vi.mock("../../state/mediaActions", () => ({}));
vi.mock("../../lib/videoAudioSession", () => ({}));
vi.mock("../../state/assets", () => ({ assetEnvironment: {} }));
vi.mock("../../state/projects", () => ({ projectEnvironment: {} }));
vi.mock("../../state/server", () => ({ serverEnvironment: {} }));
vi.mock("../../state/session", () => ({ readEnvironmentScope: () => true }));
vi.mock("../../state/atom-registry", () => ({ appAtomRegistry: {} }));
vi.mock("../../state/threads", () => ({ environmentThreadShells: {}, threadEnvironment: {} }));
vi.mock("../../state/entities", () => ({
  useLiveThreadLinkLabels: (text: string) => text,
  useThreadChipIcons: () => new Map(),
  useEnvironmentPreviewTunnelOff: () => false,
}));
vi.mock("../../state/peerLinks", () => ({ useLinkedEnvironments: () => new Map() }));
vi.mock("./useOpenThreadLink", () => ({ useOpenThreadLink: () => () => {} }));
vi.mock("../../state/use-thread-selection", () => ({
  useThreadSelection: () => ({ selectedThread: null }),
}));
vi.mock("../../state/presentation", () => ({
  useEnvironmentPresentation: () => ({ isReady: true, presentation: null }),
}));
vi.mock("../../state/use-atom-query-runner", () => ({ useAtomQueryRunner: () => () => {} }));
vi.mock("../../state/v2-item-support", () => ({ useV2ItemSupport: () => ({}) }));
vi.mock("../../native/SelectableMarkdownText", () => ({
  SelectableMarkdownText: (props: { markdown: string }) =>
    createElement("div", null, props.markdown),
}));
vi.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
vi.mock("expo-haptics", () => ({}));
vi.mock("expo-image", () => ({ Image: () => null }));
vi.mock("expo/fetch", () => ({}));
vi.mock("react-native-svg", () => ({}));
vi.mock("uniwind", () => ({}));
vi.mock("../../components/ui/Dialog", () => ({}));
vi.mock("../../components/ui/Sheet", () => ({}));
vi.mock("../../components/ui/ListActionRow", () => ({}));
vi.mock("../../components/ui/NativePresentation", () => ({
  PresentationSource: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("../../components/ui/Menu", () => ({
  Menu: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("../../components/ui/FilePreviewModal", () => ({ FilePreviewModal: () => null }));
vi.mock("../../components/ui/VideoPreviewModal", () => ({ VideoPreviewModal: () => null }));
vi.mock("../../components/ComposerContextSheet", () => ({}));
vi.mock("../../native/useOpenPullRequest", () => ({ useOpenPullRequest: () => () => {} }));
vi.mock("../../native/useMarkdownImageSource", () => ({ useMarkdownImageSource: () => () => {} }));
vi.mock("../../native/useEnrichedLinkVariants", () => ({
  enrichedThreadLinkCustomization: () => undefined,
  enrichedContextLinkCustomization: () => undefined,
  withChipIcon: (value: unknown) => value,
}));
vi.mock("../../native/NativeScrollViewMarker", () => ({
  NativeScrollViewMarker: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("../../native/NativeWorkspaceColumns", () => ({
  useNativeWorkspaceColumnsSupported: () => false,
}));
vi.mock("../../native/native-layout-metrics", () => ({
  useDeviceType: () => "phone",
  useNativeColumnLayoutMetrics: () => null,
}));
vi.mock("../layout/workspace-content-width", () => ({
  useWorkspaceSettledContentWidth: () => null,
}));
vi.mock("../settings/appearance/AppearancePreferencesProvider", () => ({
  useAppearancePreferences: () => ({
    appearance: { baseFontSize: 14 },
    themeAppearance: "dark",
    fontFamilies: { regular: "System", medium: "System", bold: "System" },
    monoFontFamily: "ui-monospace",
  }),
}));
vi.mock("../../lib/useUniwindTheme", () => ({
  useUniwindTheme: () => new Proxy({}, { get: () => "#000000" }),
}));
vi.mock("../../lib/composerContextClipboard", () => ({}));
vi.mock("../../lib/copyTextWithHaptic", () => ({}));
vi.mock("../../lib/openExternalUrl", () => ({}));
vi.mock("../../lib/attachmentDownload", () => ({}));
vi.mock("../../lib/uuid", () => ({}));
vi.mock("./thread-context-divider", () => ({}));
vi.mock("./thread-handoff-row", () => ({ ThreadModelSwitchDivider: () => null }));
vi.mock("./ThreadGuestShareBar", () => ({ useThreadGuestShare: () => null }));
vi.mock("./SecretRequestCard", () => ({}));
vi.mock("./LinkRequestCard", () => ({}));
vi.mock("./worktree-setup-card", () => ({}));
vi.mock("./CopyTextButton", () => ({ CopyTextButton: () => null }));
vi.mock("./CollapsibleUserMessageBody", () => ({
  CollapsibleUserMessageBody: (props: { children: ReactNode }) => props.children,
}));
vi.mock("./HtmlRenderWebView", () => ({}));
vi.mock("./McpAppWebView", () => ({}));
vi.mock("../layout/AdaptiveWorkspaceLayout", () => ({
  useWorkspacePaneState: () => ({ fileInspector: { supported: false } }),
}));
vi.mock("./thread-workflow-opening", () => ({ useWorkflowOpening: () => null }));
vi.mock("./useFileChipShare", () => ({ useFileChipShare: () => () => {} }));
vi.mock("./ZoomableImagePressable", () => ({}));
vi.mock("../layout/workspace/useSelectWorkspaceDetail", () => ({
  useSelectWorkspaceDetail: () => () => {},
}));
vi.mock("../review/ReviewCommentCard", () => ({ useReviewCommentColors: () => ({}) }));
vi.mock("../prompt-links/prompt-link-actions", () => ({}));
vi.mock("@react-navigation/elements", async () => {
  const { createContext } = await import("react");
  return { HeaderHeightContext: createContext(0) };
});

const environmentId = EnvironmentId.make("environment-1");
const threadId = ThreadId.make("thread-1");

function item(runId: string, id: string, ordinal: number, at: string) {
  const timestamp = DateTime.makeUnsafe(at);
  return {
    id: TurnItemId.make(`${runId}-${id}`),
    threadId,
    runId: RunId.make(runId),
    nodeId: null,
    providerThreadId: null,
    providerTurnId: null,
    nativeItemRef: null,
    parentItemId: null,
    ordinal,
    status: "completed" as const,
    title: null,
    startedAt: timestamp,
    completedAt: timestamp,
    updatedAt: timestamp,
  };
}

/** A finished run: prompt, one command the fold hides, then the answer. */
function run(runId: string, minute: number, options: { deferredWork?: boolean } = {}) {
  const at = (second: number) => `2026-06-20T00:0${minute}:0${second}.000Z`;
  const items: OrchestrationV2TurnItem[] = [
    {
      ...item(runId, "user", 0, at(1)),
      type: "user_message",
      messageId: MessageId.make(`${runId}-user`),
      createdBy: "user",
      creationSource: "mobile",
      inputIntent: "turn_start",
      text: `Prompt ${runId}`,
      attachments: [],
    },
    {
      ...item(runId, "command", 1, at(2)),
      type: "command_execution",
      input: "vp check",
      output: "ok",
      exitCode: 0,
      ...(options.deferredWork
        ? { deferredWork: { cursor: "old-work", itemCount: 100, lastOrdinal: 100 } }
        : {}),
    },
    {
      ...item(runId, "assistant", 2, at(3)),
      type: "assistant_message",
      messageId: MessageId.make(`${runId}-assistant`),
      text: `Answer ${runId}`,
      streaming: false,
    },
  ];
  return items;
}

function feedOf(...runs: OrchestrationV2TurnItem[][]): ReadonlyArray<ThreadFeedEntry> {
  return buildThreadFeed(
    runs.flat().map((turnItem, position): OrchestrationV2ProjectedTurnItem => ({
      position,
      visibility: "local",
      sourceThreadId: threadId,
      sourceItemId: turnItem.id,
      item: turnItem,
    })),
  );
}

function renderFeed(feed: ReadonlyArray<ThreadFeedEntry>) {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = (activeWorkStartedAt: string | null) =>
    act(async () =>
      root.render(
        createElement(ThreadFeed, {
          environmentId,
          threadId,
          detailRef: null,
          threadTitle: "disclosure",
          workspaceRoot: "/repo",
          feed,
          queuedMessages: [],
          dispatchingMessageId: null,
          onEditPendingMessage: null,
          contentPresentation: { kind: "ready" },
          latestRun: null,
          activeWorkStartedAt,
          listRef: { current: list.ref } as unknown as Parameters<typeof ThreadFeed>[0]["listRef"],
          freeze: { value: false } as Parameters<typeof ThreadFeed>[0]["freeze"],
          contentInsetEndAdjustment: { value: 0, get: () => 0 } as unknown as Parameters<
            typeof ThreadFeed
          >[0]["contentInsetEndAdjustment"],
          anchorMessageId: null,
          keyboardOffset: 0,
        }),
      ),
    );
  return {
    container,
    render,
    unmount: () => act(async () => root.unmount()),
    toggleFold: (runId: string) =>
      act(async () =>
        container.querySelector<HTMLElement>(`[data-row="run-fold:${runId}"] button`)!.click(),
      ),
    rowStyles: () =>
      Array.from(container.querySelectorAll<HTMLElement>("[data-row] > [data-animated]")).map(
        (row) => row.dataset.style,
      ),
    /** Rows a disclosure hold pins at their old spot or keeps hidden until it plays. */
    heldRows: () =>
      Array.from(container.querySelectorAll<HTMLElement>("[data-row]")).flatMap((row) => {
        const style = JSON.parse(
          row.querySelector<HTMLElement>(":scope > [data-animated]")!.dataset.style!,
        ) as { opacity?: number; transform?: [{ translateY: number }] } | null;
        return style && (style.opacity === 0 || style.transform?.[0]?.translateY !== 0)
          ? [row.dataset.row]
          : [];
      }),
    loadingBarsOpacity: () => {
      const bars = container.querySelector<HTMLElement>('[data-animated="gap-2 px-1 pb-2"]');
      return bars ? (JSON.parse(bars.dataset.style!) as { opacity: number }).opacity : null;
    },
  };
}

const advanceFrames = (frames: number, options: { resizeRows: boolean }) =>
  act(async () => {
    for (let frame = 0; frame < frames; frame++) {
      if (options.resizeRows) list.holder.props!.onItemSizeChanged();
      vi.advanceTimersByTime(16);
    }
  });

const useFakeFrames = () =>
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"],
  });

describe("ThreadFeed disclosure hold", () => {
  afterEach(() => {
    vi.useRealTimers();
    list.holder.props = null;
  });

  it("never holds rows while a turn works, however often rows resize", async () => {
    const feed = renderFeed(feedOf(run("run-1", 1)));
    await feed.render("2026-06-20T00:02:00.000Z");
    useFakeFrames();

    await feed.toggleFold("run-1");
    expect(feed.container.querySelector('[data-row="run-1-assistant"]')).not.toBeNull();
    expect(feed.heldRows()).toEqual([]);
    for (let frame = 0; frame < 10; frame++) {
      await advanceFrames(1, { resizeRows: true });
      expect(feed.heldRows()).toEqual([]);
    }
    await feed.unmount();
  });

  it("plays an idle hold after 100 ms even while rows keep resizing", async () => {
    const feed = renderFeed(feedOf(run("run-1", 1)));
    await feed.render(null);
    useFakeFrames();

    await feed.toggleFold("run-1");
    expect(feed.heldRows()).toContain("run-1-assistant");
    await advanceFrames(5, { resizeRows: true });
    expect(feed.heldRows()).toContain("run-1-assistant");
    await advanceFrames(2, { resizeRows: true });
    expect(feed.heldRows()).toEqual([]);
    await advanceFrames(15, { resizeRows: true });
    expect(feed.rowStyles().every((style) => style === "null")).toBe(true);
    await feed.unmount();
  });

  it("releases an idle hold when work starts", async () => {
    const feed = renderFeed(feedOf(run("run-1", 1)));
    await feed.render(null);
    useFakeFrames();

    await feed.toggleFold("run-1");
    expect(feed.heldRows()).toContain("run-1-assistant");
    await feed.render("2026-06-20T00:02:00.000Z");
    expect(feed.heldRows()).toEqual([]);
    await feed.unmount();
  });

  it("reveals fold loading bars after the disclosure and keeps them through later ones", async () => {
    const feed = renderFeed(feedOf(run("run-1", 1), run("run-2", 2, { deferredWork: true })));
    await feed.render(null);
    useFakeFrames();

    await feed.toggleFold("run-2");
    expect(feed.loadingBarsOpacity()).toBe(0);
    await advanceFrames(25, { resizeRows: false });
    expect(feed.rowStyles().every((style) => style === "null")).toBe(true);
    expect(feed.loadingBarsOpacity()).toBe(1);

    await feed.toggleFold("run-1");
    expect(feed.heldRows()).not.toEqual([]);
    expect(feed.loadingBarsOpacity()).toBe(1);
    await feed.unmount();
  });
});
