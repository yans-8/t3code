import { settlePromise } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { resolveMobileMarkdownMediaSource } from "../../lib/markdownMediaSource";
import { getBrowseDirectoryPath } from "@t3tools/client-runtime/state/projects";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import { useGT } from "gt-react-native";
import {
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentPropsWithRef,
} from "react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { Alert, Pressable, ScrollView, View } from "react-native";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import {
  LARGE_MARKDOWN_CHUNK_MAX_CHARS,
  splitMarkdown,
  markdownFileHeadings,
  withMarkdownDefinitions,
} from "@t3tools/shared/markdownChunks";
import { useContentBottomInset, useContentTopInset } from "../../components/ui/useBarInset";
import Animated, { useAnimatedRef, useScrollOffset, useSharedValue } from "react-native-reanimated";
import { ChatTableStickyContext, type ChatTableStickyFeed } from "../../native/chatTableSticky";
import { NativeScrollViewMarker } from "../../native/NativeScrollViewMarker";
import { RefreshControl } from "../../components/ui/RefreshControl";

import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { resolveNativeMarkdownTypography } from "../../lib/appearancePreferences";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import {
  ThreadMarkdownImage,
  ThreadMarkdownImageView,
  ThreadMarkdownImageUnavailable,
} from "../threads/ThreadMarkdownImage";
import { ThreadMarkdownVideo } from "../threads/ThreadMarkdownVideo";
import { markdownFileEmbedLabel, resolveMarkdownMediaPreview } from "../../lib/markdownMedia";
import {
  normalizeNativeMarkdownUrl,
  resolveMarkdownLinkPresentation,
} from "../../lib/markdownLinks";
import { AppText as Text } from "../../components/ui/AppText";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { useMarkdownImageSource } from "../../native/useMarkdownImageSource";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  SelectableMarkdownText,
  type MarkdownImageRenderer,
  type NativeMarkdownTextStyle,
} from "../../native/SelectableMarkdownText";
import {
  fileRoutePathSegments,
  resolveMarkdownFileLinkPath,
  resolveWorkspaceFilePath,
} from "./filePath";
import { AsyncResult } from "effect/reactivity";
import { setMarkdownTaskChecked } from "@t3tools/shared/markdownTaskEdits";
import { useAtomCommand } from "../../state/use-atom-command";
import { useAtomQueryRunner } from "../../state/use-atom-query-runner";
import { projectEnvironment } from "../../state/projects";
import { SourceFileSurface } from "./SourceFileSurface";

interface MarkdownPreviewStyles {
  readonly nativeTextStyle: NativeMarkdownTextStyle;
}

export function useMarkdownPreviewStyles(): MarkdownPreviewStyles {
  const { appearance, fontFamilies, monoFontFamily } = useAppearancePreferences();
  const nativeMarkdownTypography = resolveNativeMarkdownTypography(appearance.baseFontSize);
  const theme = useUniwindTheme();
  const body = theme["--color-md-body"];
  const strong = theme["--color-md-strong"];
  const link = theme["--color-md-link"];
  const blockquoteBorder = theme["--color-md-blockquote-border"];
  const codeBackground = theme["--color-md-code-bg"];
  const codeText = theme["--color-md-code-text"];
  const horizontalRule = theme["--color-md-hr"];
  const regularFontFamily = fontFamilies.regular;
  const boldFontFamily = fontFamilies.bold;

  return {
    nativeTextStyle: {
      color: body,
      strongColor: strong,
      mutedColor: body,
      linkColor: link,
      inlineCodeColor: codeText,
      codeColor: codeText,
      codeBackgroundColor: codeBackground,
      codeBlockBackgroundColor: codeBackground,
      fileTextColor: codeText,
      quoteMarkerColor: blockquoteBorder,
      dividerColor: horizontalRule,
      fontSize: nativeMarkdownTypography.fontSize,
      lineHeight: nativeMarkdownTypography.lineHeight,
      headingFontSizes: nativeMarkdownTypography.headingFontSizes,
      fontFamily: regularFontFamily,
      headingFontFamily: boldFontFamily,
      boldFontFamily,
      monoFontFamily,
    },
  };
}

export function FileMarkdownPreview(props: {
  readonly cwd: string;
  readonly captured?: boolean;
  readonly environmentId: EnvironmentId;
  readonly markdown: string;
  readonly relativePath: string;
  readonly threadId: ThreadId | null;
  readonly onRefresh?: () => Promise<void> | void;
  readonly initialLine?: number | null;
  readonly onVisibleLine?: (line: number) => void;
  readonly outline?: boolean;
  readonly canEditTasks?: boolean;
}) {
  const bottomInset = useContentBottomInset();
  const topInset = useContentTopInset();
  const navigation = useNavigation();
  const gt = useGT();
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  const [taskPending, setTaskPending] = useState(false);
  const [taskRevision, setTaskRevision] = useState(0);
  const taskLock = useRef(false);
  const readFile = useAtomQueryRunner(projectEnvironment.readFile, { refresh: true });
  const writeFile = useAtomCommand(projectEnvironment.writeFile);
  const stickyScrollRef = useAnimatedRef<ScrollView>();
  const stickyScrollY = useSharedValue(0);
  const anchorTopInset = props.outline ? 0 : topInset;
  const stickyTopInset = useSharedValue(anchorTopInset);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mirrors the native header inset for sticky table headers.
  useEffect(() => {
    stickyTopInset.set(anchorTopInset);
  }, [stickyTopInset, anchorTopInset]);
  const [sticky] = useState<ChatTableStickyFeed>(() => ({
    scrollRef: stickyScrollRef,
    scrollY: stickyScrollY,
    topInset: stickyTopInset,
  }));
  const toggleTask = async (markerOffset: number | null, checked: boolean) => {
    if (!props.canEditTasks || taskLock.current) {
      setTaskRevision((value) => value + 1);
      return;
    }
    const next =
      markerOffset === null
        ? props.markdown
        : setMarkdownTaskChecked(props.markdown, markerOffset, checked);
    if (next === props.markdown) {
      setTaskRevision((value) => value + 1);
      Alert.alert(gt`Could not save file. Try again.`);
      return;
    }
    taskLock.current = true;
    setTaskPending(true);
    const target = {
      environmentId: props.environmentId,
      input: { cwd: props.cwd, relativePath: props.relativePath },
    };
    const persist = async () => {
      const before = await readFile(target);
      if (
        !AsyncResult.isSuccess(before) ||
        before.value.exists === false ||
        before.value.truncated ||
        before.value.contents !== props.markdown
      )
        return false;
      const written = await writeFile({ ...target, input: { ...target.input, contents: next } });
      if (!AsyncResult.isSuccess(written)) return false;
      const after = await readFile(target);
      return (
        AsyncResult.isSuccess(after) && !after.value.truncated && after.value.contents === next
      );
    };
    const saved = await persist().catch(() => false);
    taskLock.current = false;
    setTaskPending(false);
    if (!saved) {
      setTaskRevision((value) => value + 1);
      Alert.alert(gt`Could not save file. Try again.`);
    }
  };
  const [expandedFile, setExpandedFile] = useState<FilePreviewSource | null>(null);
  const [expandedVideo, setExpandedVideo] = useState<VideoPreviewSource | null>(null);
  const handlePullToRefresh = async () => {
    if (!props.onRefresh) {
      return;
    }
    setIsPullRefreshing(true);
    // RefreshControl only needs the spinner cleared; the caller surfaces its own errors.
    await settlePromise(async () => props.onRefresh?.());
    setIsPullRefreshing(false);
  };
  const markdownDirectory = getBrowseDirectoryPath(
    resolveWorkspaceFilePath(props.cwd, props.relativePath),
  );
  const renderImage: MarkdownImageRenderer = (image) => {
    const media = resolveMobileMarkdownMediaSource(image.href, {
      threadId: props.threadId ?? undefined,
      workspaceRoot: markdownDirectory,
      imageEmbed: true,
    });
    const preview = resolveMarkdownMediaPreview(image.href, {
      environmentId: props.environmentId,
      threadId: props.threadId ?? undefined,
      workspaceRoot: markdownDirectory,
      captured: props.captured,
      imageEmbed: true,
    });
    const fileLink = resolveMarkdownLinkPresentation(image.href);
    if (
      (preview && preview.kind !== "image" && preview.kind !== "video") ||
      (!props.captured && fileLink.kind === "file" && fileLink.line !== undefined)
    ) {
      const name =
        preview?.source.name ?? (fileLink.kind === "file" ? fileLink.label : gt`Open file`);
      return (
        <Text
          accessibilityRole="link"
          accessibilityLabel={gt`Open ${{ name }}`}
          onPress={() => openMedia(image.href, true)}
          style={{ color: styles.nativeTextStyle.linkColor }}
        >
          {name}
        </Text>
      );
    }
    if (media?.access === "direct") {
      if (media.kind === "video") {
        return (
          <ThreadMarkdownVideo
            source={{
              type: "media",
              name: media.name,
              mimeType: media.mimeType,
              uri: normalizeNativeMarkdownUrl(media.uri),
              actionsSource: preview?.source.actionsSource,
            }}
            thumbnailVisible
          />
        );
      }
      return (
        <ThreadMarkdownImageView
          uri={normalizeNativeMarkdownUrl(media.uri)}
          sourceKey={media.uri}
          unavailable={false}
          alt={image.alt}
          format={media.mimeType === "image/svg+xml" ? "svg" : undefined}
          actionsSource={preview?.source.actionsSource}
          onPressPreview={setExpandedFile}
        />
      );
    }
    if (props.captured || media === null || media.access === "unavailable") {
      return <ThreadMarkdownImageUnavailable alt={image.alt} />;
    }
    if (media.kind === "video") {
      return preview?.kind === "video" ? (
        <ThreadMarkdownVideo source={preview.source} thumbnailVisible />
      ) : (
        <ThreadMarkdownImageUnavailable alt={image.alt} />
      );
    }
    return (
      <ThreadMarkdownImage
        environmentId={props.environmentId}
        resource={media.resource}
        alt={image.alt}
        srcFragment={media.srcFragment}
        actionsSource={preview?.source.actionsSource}
        onPressPreview={setExpandedFile}
      />
    );
  };
  const styles = useMarkdownPreviewStyles();
  const resolveImageSource = useMarkdownImageSource({
    environmentId: props.environmentId,
    threadId: props.threadId,
    workspaceRoot: markdownDirectory,
    captured: props.captured,
  });
  const openMedia = (href: string, imageEmbed = false) => {
    const media = resolveMarkdownMediaPreview(href, {
      environmentId: props.environmentId,
      threadId: props.threadId ?? undefined,
      workspaceRoot: markdownDirectory,
      captured: props.captured,
      imageEmbed,
    });
    if (!media || media.kind === "file") {
      const fileLink = resolveMarkdownLinkPresentation(href);
      if (props.captured || fileLink.kind !== "file") return false;
      const target = resolveMarkdownFileLinkPath(props.cwd, markdownDirectory, fileLink.path);
      if (target === null) return false;
      const params = {
        environmentId: String(props.environmentId),
        path: fileRoutePathSegments(target),
        ...(fileLink.line ? { line: String(fileLink.line) } : {}),
      };
      if (props.threadId) {
        navigation.navigate("ThreadFile", { ...params, threadId: String(props.threadId) });
      } else {
        navigation.dispatch(StackActions.push("NewTaskFile", { ...params, cwd: props.cwd }));
      }
      return true;
    }
    if (media.kind === "video") setExpandedVideo(media.source);
    else setExpandedFile(media.source);
    return true;
  };
  const onImagePress = (href: string) => {
    openMedia(href, true);
  };
  const onLinkPress = (href: string) => {
    if (!openMedia(href)) void tryOpenWebLink(href, "markdown-link");
  };

  const refreshControl = props.onRefresh ? (
    <RefreshControl refreshing={isPullRefreshing} onRefresh={() => void handlePullToRefresh()} />
  ) : undefined;
  const renderMarkdown = (markdown: string, offset: number, prefixLength: number) => (
    <SelectableMarkdownText
      key={taskRevision}
      markdown={markdown}
      chatTables
      onTaskListMarkerPress={
        props.canEditTasks && !taskPending
          ? ({ markerOffset, checked }) => {
              void toggleTask(
                markerOffset !== null && markerOffset >= prefixLength
                  ? offset + markerOffset - prefixLength
                  : null,
                checked,
              );
            }
          : undefined
      }
      fileEmbedLabel={(href) =>
        markdownFileEmbedLabel(
          href,
          {
            environmentId: props.environmentId,
            threadId: props.threadId ?? undefined,
            workspaceRoot: markdownDirectory,
            captured: props.captured,
          },
          false,
        )
      }
      onLinkPress={onLinkPress}
      renderImage={renderImage}
      resolveImageSource={resolveImageSource}
      onImagePress={onImagePress}
      textStyle={styles.nativeTextStyle}
    />
  );
  const modals = (
    <>
      <FilePreviewModal source={expandedFile} onRequestClose={() => setExpandedFile(null)} />
      <VideoPreviewModal source={expandedVideo} onRequestClose={() => setExpandedVideo(null)} />
    </>
  );
  const { chunks, definitions } = useMemo(
    () =>
      splitMarkdown(maskMarkdownFrontmatter(props.markdown), undefined, {
        splitAtHeadings: Boolean(props.outline),
      }),
    [props.markdown, props.outline],
  );
  const headings = useMemo(
    () => (props.outline ? markdownFileHeadings(chunks) : []),
    [chunks, props.outline],
  );
  const offsets = useMemo(() => {
    const result: number[] = [];
    let offset = 0;
    for (const chunk of chunks) {
      result.push(offset);
      offset += chunk.text.length + 1;
    }
    return result;
  }, [chunks]);
  const starts = useMemo(() => {
    const result: number[] = [];
    let line = 1;
    for (const chunk of chunks) {
      result.push(line);
      line += chunk.lines;
    }
    return result;
  }, [chunks]);
  const listRef = useRef<LegendListRef>(null);
  const [outlineOpen, setOutlineOpen] = useState(false);
  const initialIndex = Math.max(
    0,
    starts.findLastIndex((line) => line <= (props.initialLine ?? 1)),
  );

  if (chunks.some((chunk) => chunk.text.length > LARGE_MARKDOWN_CHUNK_MAX_CHARS)) {
    return (
      <SourceFileSurface
        contents={props.markdown}
        path={props.relativePath}
        onRefresh={props.onRefresh}
      />
    );
  }
  return (
    <View className="flex-1 bg-sheet">
      {props.outline && headings.length > 0 ? (
        <View className="border-b border-border bg-sheet px-4">
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: outlineOpen }}
            onPress={() => setOutlineOpen(!outlineOpen)}
            className="min-h-11 justify-center"
          >
            <Text className="text-sm font-t3-medium text-foreground">
              {gt`Outline`} {outlineOpen ? "▴" : "▾"}
            </Text>
          </Pressable>
          {outlineOpen ? (
            <ScrollView style={{ maxHeight: 260 }} keyboardShouldPersistTaps="handled">
              {headings.map((heading) => (
                <Pressable
                  key={heading.line}
                  accessibilityRole="button"
                  onPress={() => {
                    setOutlineOpen(false);
                    props.onVisibleLine?.(heading.line);
                    void listRef.current?.scrollToIndex({
                      index: heading.chunk,
                      animated: false,
                      viewPosition: 0,
                    });
                  }}
                  style={{
                    paddingLeft: (heading.level - 1) * 12,
                    minHeight: 44,
                    justifyContent: "center",
                  }}
                >
                  <Text className="text-sm text-foreground" numberOfLines={2}>
                    {heading.title}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : null}
        </View>
      ) : null}
      {taskPending ? (
        <Text accessibilityLiveRegion="polite" className="px-4 py-1 text-sm text-foreground-muted">
          {gt`Saving…`}
        </Text>
      ) : null}
      <ChatTableStickyContext value={sticky}>
        <LegendList
          ref={listRef}
          initialScrollIndex={initialIndex}
          onViewableItemsChanged={({ viewableItems }) => {
            const first = viewableItems.find((item) => item.isViewable);
            if (first?.index != null) props.onVisibleLine?.(starts[first.index] ?? 1);
          }}
          renderScrollComponent={FileMarkdownScrollView}
          contentInsetAdjustmentBehavior={props.outline ? "never" : "automatic"}
          refreshControl={refreshControl}
          data={chunks}
          extraData={{ taskPending, taskRevision, canEditTasks: props.canEditTasks }}
          keyExtractor={(_chunk, index) => String(index)}
          estimatedItemSize={
            (styles.nativeTextStyle.lineHeight *
              chunks.reduce((lines, chunk) => lines + chunk.lines, 0)) /
            chunks.length
          }
          recycleItems={false}
          contentContainerStyle={{
            paddingHorizontal: 18,
            paddingTop: 18,
            paddingBottom: 18 + (props.outline ? bottomInset : 0),
          }}
          ItemSeparatorComponent={ChunkSeparator}
          renderItem={({ item, index }) => {
            const markdown = withMarkdownDefinitions(item.text, definitions);
            return (
              <View className="mx-auto w-full max-w-[760px]">
                {renderMarkdown(markdown, offsets[index] ?? 0, markdown.length - item.text.length)}
              </View>
            );
          }}
        />
      </ChatTableStickyContext>
      {modals}
    </View>
  );
}

function ChunkSeparator() {
  return <View className="h-5" />;
}

function FileMarkdownScrollView({
  ref,
  ...props
}: ComponentPropsWithRef<typeof Animated.ScrollView>) {
  const sticky = use(ChatTableStickyContext);
  useScrollOffset(sticky?.scrollRef ?? null, sticky?.scrollY);
  const attach = useCallback(
    (node: Animated.ScrollView | null) => {
      sticky?.scrollRef(node);
      if (typeof ref === "function") ref(node);
      else if (ref) ref.current = node;
    },
    [ref, sticky],
  );
  return (
    <NativeScrollViewMarker style={{ flex: 1 }}>
      <Animated.ScrollView {...props} ref={attach} />
    </NativeScrollViewMarker>
  );
}
