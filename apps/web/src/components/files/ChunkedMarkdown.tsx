import type { ScopedThreadRef } from "@t3tools/contracts";
import { classifyMarkdownImageSource } from "@t3tools/client-runtime/markdown-images";
import { LegendList, type LegendListRef } from "@legendapp/list/react";
import type { Nodes } from "hast";
import { useEffectEvent, useLayoutEffect, useRef, type MouseEvent as ReactMouseEvent } from "react";
import { useGT } from "gt-react";

import { normalizeMarkdownFragmentId } from "~/components/chat/markdownFragments";
import { Spinner } from "~/components/ui/spinner";
import { useClientSettings } from "~/hooks/useSettings";
import { type MarkdownExtensions, wordsHast } from "~/markdown/wordsHast";
import {
  type MarkdownFileLinkMeta,
  normalizeMarkdownLinkHrefKey,
  resolveInlineCodeFileLinkMeta,
  resolveMarkdownFileLinkMeta,
} from "~/markdown-links";
import { FileMarkdownPreview, fileMarkdownBaseDir } from "./FileMarkdownPreview";
import { RenderedMarkdownFind } from "./RenderedMarkdownFind";
import { selectRenderedContentOnSelectAll } from "./fileSurfaceChrome";
import { createPositionMemory, previewPositionKey } from "./previewPosition";
import { buildFileLinkParentSuffixByPath, fileLinkLabel } from "@t3tools/shared/fileLinks";
import { maskMarkdownFrontmatter } from "@t3tools/shared/markdownFrontmatter";
import { chatMarkdownImageSource } from "@t3tools/shared/markdownHast";
import {
  isMarkdownFileLinkLabel,
  shouldRenderMarkdownImageAsFileLink,
} from "@t3tools/shared/markdownLinks";
import { mediaKindFromPath } from "@t3tools/shared/mediaPreview";
import { THREAD_FIND_BLOCK_TAGS } from "@t3tools/shared/threadFindBlockTags";
import {
  buildMarkdownFootnotesSection,
  findFootnoteRefChunkIndex,
  joinMarkdownChunks,
  LARGE_MARKDOWN_CHUNK_MAX_CHARS,
  markdownFileHeadings,
  type MarkdownFileHeading,
  type MarkdownChunk,
  type MarkdownFootnotes,
  type MarkdownFootnotesSection,
  prepareMarkdownChunk,
} from "@t3tools/shared/markdownChunks";

const ESTIMATED_LINE_PX = 24;
const HEADING_SELECTOR = "h1,h2,h3,h4,h5,h6";
const outlineCache = new WeakMap<readonly MarkdownChunk[], readonly MarkdownFileHeading[]>();

function fileOutline(chunks: readonly MarkdownChunk[]) {
  const cached = outlineCache.get(chunks);
  if (cached) return cached;
  const headings = markdownFileHeadings(chunks);
  outlineCache.set(chunks, headings);
  return headings;
}

function chunkElement(container: HTMLElement, index: number): HTMLElement | null {
  return container.querySelector<HTMLElement>(`[data-file-markdown-chunk="${index}"]`);
}

function headingElement(container: HTMLElement, heading: MarkdownFileHeading) {
  return chunkElement(container, heading.chunk)?.querySelectorAll<HTMLElement>(HEADING_SELECTOR)[
    heading.ordinal
  ];
}

export function visibleMarkdownSourceLine(
  root: HTMLElement | null,
  chunks: readonly MarkdownChunk[],
): number {
  const viewport = root?.querySelector<HTMLElement>(
    "[data-file-markdown-reader] .scrollbar-gutter-both",
  );
  if (!viewport) return 1;
  const top = viewport.getBoundingClientRect().top;
  const outline = fileOutline(chunks);
  let lastAbove: number | undefined;
  for (const heading of outline) {
    const element = headingElement(viewport, heading);
    if (element && element.getBoundingClientRect().top <= top + 8) lastAbove = heading.line;
  }
  if (lastAbove !== undefined) return lastAbove;
  let line = 1;
  for (const [index, chunk] of chunks.entries()) {
    const element = chunkElement(viewport, index);
    if (element && element.getBoundingClientRect().bottom > top) return line;
    line += chunk.lines;
  }
  return 1;
}

const FOOTNOTE_TARGET_ID = /^fn-\d+$/;
const FOOTNOTE_REF_ID = /^fnref-(\d+)(?:-(\d+))?$/;

const CHUNK_FOOTNOTES_OMIT: MarkdownExtensions = { footnotes: "omit" };
const CHUNK_FOOTNOTES_OMIT_SEEDED: MarkdownExtensions = { footnotes: "omit-seeded" };
const CHUNK_FOOTNOTES_ONLY: MarkdownExtensions = { footnotes: "only" };

const NO_EXTENSIONS: MarkdownExtensions = {};

interface LinkBase {
  readonly cwd: string;
  readonly dir: string;
}

function plainText(node: Nodes): string {
  if (node.type === "text") return node.value;
  if (node.type !== "element" && node.type !== "root") return "";
  return node.children.map(plainText).join("");
}

/** The file a link, image or inline code span links to, as ChatMarkdown renders it as a chip. */
function fileChipMeta(node: Nodes, base: LinkBase): MarkdownFileLinkMeta | null {
  if (node.type !== "element") return null;
  if (node.tagName === "a" && typeof node.properties.href === "string") {
    const href = normalizeMarkdownLinkHrefKey(node.properties.href);
    return href ? resolveMarkdownFileLinkMeta(href, base.cwd, base.dir) : null;
  }
  if (node.tagName === "code" && node.properties.dataInlineCode != null) {
    return resolveInlineCodeFileLinkMeta(plainText(node), base.cwd, base.dir);
  }
  if (node.tagName === "img") {
    const source = chatMarkdownImageSource(node.properties);
    if (!source) return null;
    const image = classifyMarkdownImageSource(source.classifiedSrc, base.dir);
    return shouldRenderMarkdownImageAsFileLink(image, mediaKindFromPath(source.classifiedSrc))
      ? resolveMarkdownFileLinkMeta(source.authoredSrc, base.cwd, base.dir)
      : null;
  }
  return null;
}

/**
 * The text ChatMarkdown shows for `markdown`, as find reads it from the DOM. Blocks are joined by
 * "\0", not whitespace, so query spaces never match across blocks. File chips are included; other
 * labels components add are missing, and a mounted piece's own count corrects that.
 */
export function renderedMarkdownText(
  markdown: string,
  math: boolean,
  base: LinkBase,
  extensions = NO_EXTENSIONS,
): string {
  const root = wordsHast(markdown, {
    math,
    breaks: false,
    escapeHtml: false,
    insights: false,
    extensions,
  });
  const chips = new Map<Nodes, MarkdownFileLinkMeta>();
  const collect = (node: Nodes) => {
    const meta = fileChipMeta(node, base);
    if (meta) chips.set(node, meta);
    if (node.type === "element" || node.type === "root") node.children.forEach(collect);
  };
  collect(root);
  const parentSuffixByPath = buildFileLinkParentSuffixByPath(
    [...chips.values()].map((meta) => meta.filePath),
  );
  const chipLabel = (meta: MarkdownFileLinkMeta) =>
    fileLinkLabel(
      {
        path: meta.filePath,
        ...(meta.line !== undefined ? { line: meta.line } : {}),
        ...(meta.column !== undefined ? { column: meta.column } : {}),
        ...(meta.endLine !== undefined ? { endLine: meta.endLine } : {}),
      },
      parentSuffixByPath,
    );

  const blocks: string[] = [];
  let text = "";
  const flush = () => {
    if (text) blocks.push(text);
    text = "";
  };
  const visit = (node: Nodes, inPre: boolean) => {
    if (node.type === "text") {
      if (inPre) text += node.value;
      else {
        const value = node.value.replace(/[ \t\n\r\f]+/g, " ");
        text += text.endsWith(" ") && value.startsWith(" ") ? value.slice(1) : value;
      }
      return;
    }
    if (node.type !== "element" && node.type !== "root") return;
    const tag = node.type === "element" ? node.tagName : "";
    if (tag === "svg") return;
    const meta = chips.get(node);
    if (meta) {
      const chip = chipLabel(meta);
      if (tag === "code" || tag === "img") {
        text += chip;
        return;
      }
      const href = node.type === "element" ? String(node.properties.href) : "";
      // A link labelled with its own path shows only the chip; any other label precedes it.
      if (!isMarkdownFileLinkLabel(plainText(node), normalizeMarkdownLinkHrefKey(href))) {
        for (const child of node.children) visit(child, inPre);
        text += " ";
      }
      text += chip;
      return;
    }
    const block = THREAD_FIND_BLOCK_TAGS.has(tag);
    if (block) flush();
    for (const child of node.children) visit(child, inPre || tag === "pre");
    if (block) flush();
  };
  visit(root, false);
  flush();
  return blocks.join("\0");
}

// A piece's shown text for find, parsed once. Splitting a file again makes new chunk and
// footnote objects, so entries for old text are dropped with them.
const findTextByPiece = new WeakMap<object, string>();

const savedPositions = createPositionMemory<{
  readonly index: number;
  readonly viewOffset: number;
}>();

type ChunkItem =
  | {
      readonly kind: "chunk";
      readonly index: number;
      readonly start: number;
      readonly chunk: MarkdownChunk;
    }
  | {
      readonly kind: "footnotes";
      readonly index: number;
      readonly section: MarkdownFootnotesSection;
    };

function findScopedFragmentTarget(
  container: HTMLElement,
  normalizedId: string,
): HTMLElement | null {
  for (const element of container.querySelectorAll<HTMLElement>("[id]")) {
    if (normalizeMarkdownFragmentId(element.id) === normalizedId) return element;
  }
  return null;
}

/** Renders Markdown pieces in a virtualized list; task offsets are file offsets. */
export function ChunkedMarkdown(props: {
  readonly chunks: readonly MarkdownChunk[];
  /** Link definitions from the whole file, so references resolve across pieces. */
  readonly definitions: string;
  /** Document-wide footnote metadata so references and definitions resolve across pieces. */
  readonly footnotes?: MarkdownFootnotes | undefined;
  /** Shows a spinner after the last chunk while more of the file streams in. */
  readonly loading?: boolean;
  readonly cwd: string;
  readonly relativePath: string;
  readonly threadRef: ScopedThreadRef;
  readonly workspaceMutationId: string | null;
  readonly reader?: boolean;
  readonly outlineOpen?: boolean;
  readonly sourceLine?: number | undefined;
  readonly onTaskListChange?:
    | ((input: { readonly markerOffset: number; readonly checked: boolean }) => void)
    | undefined;
}) {
  const { chunks, onTaskListChange, sourceLine } = props;
  const gt = useGT();
  const items: ChunkItem[] = [];
  let start = 0;
  let lines = 0;
  for (const [index, chunk] of chunks.entries()) {
    items.push({ kind: "chunk", index, start, chunk });
    lines += chunk.lines;
    start += chunk.text.length + 1;
  }
  const footnotesSection = buildMarkdownFootnotesSection(props.definitions, props.footnotes);
  const footnotesItemIndex = footnotesSection !== null ? items.length : null;
  if (footnotesSection !== null) {
    items.push({ kind: "footnotes", index: items.length, section: footnotesSection });
  }
  const containerRef = useRef<HTMLDivElement | null>(null);
  const listRef = useRef<LegendListRef | null>(null);
  const math = useClientSettings((settings) => settings.mathRenderingEnabled);
  const positionKey = previewPositionKey(
    props.threadRef.environmentId,
    props.threadRef.threadId,
    props.cwd,
    props.relativePath,
  );
  const saved = savedPositions.get(positionKey);
  const outline = props.outlineOpen ? fileOutline(chunks) : null;
  const jumpToHeading = (heading: MarkdownFileHeading) => {
    const list = listRef.current;
    if (!list) return;
    const align = () => {
      const container = containerRef.current;
      if (!container) return;
      const scroller = container.querySelector<HTMLElement>(".scrollbar-gutter-both");
      const target = headingElement(container, heading);
      if (scroller && target) {
        scroller.scrollTop +=
          target.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      }
    };
    const mounted = containerRef.current && headingElement(containerRef.current, heading);
    if (mounted) align();
    else
      void list
        .scrollToIndex({ index: heading.chunk, viewPosition: 0, animated: false })
        .then(align);
  };
  const followSourceLine = useEffectEvent((lineNumber: number) => {
    const list = listRef.current;
    if (!list) return;
    if (lineNumber <= 1) {
      list.scrollToOffset({ offset: 0, animated: false });
      return;
    }
    const heading = fileOutline(chunks).findLast((entry) => entry.line <= lineNumber);
    if (heading) {
      jumpToHeading(heading);
      return;
    }
    let line = lineNumber;
    const chunkIndex = chunks.findIndex((chunk) => {
      if (line <= chunk.lines) return true;
      line -= chunk.lines;
      return false;
    });
    if (chunkIndex > 0)
      void list.scrollToIndex({ index: chunkIndex, viewPosition: 0, animated: false });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Aligns the virtual list's DOM on entry to Read.
  useLayoutEffect(() => {
    if (sourceLine !== undefined) followSourceLine(sourceLine);
  }, [sourceLine]);
  // The list applies its initial index once, so wait for the saved chunk to stream in.
  const awaitingSaved = props.loading && saved !== undefined && saved.index >= items.length;
  const spinner = (
    <div className="flex justify-center py-4">
      <Spinner size="md" tone="muted" />
    </div>
  );
  if (awaitingSaved) return spinner;

  // Mirrors what renderItem shows for the piece; links resolve as FileMarkdownPreview's do.
  const linkBase: LinkBase = {
    cwd: props.cwd,
    dir: fileMarkdownBaseDir(props.cwd, props.relativePath),
  };
  const findText = (row: number) => {
    const item = items[row];
    const piece = item?.kind === "footnotes" ? props.footnotes : item?.chunk;
    if (!item || !piece) return "";
    let text = findTextByPiece.get(piece);
    if (text !== undefined) return text;
    if (item.kind === "footnotes") {
      text = renderedMarkdownText(item.section.text, math, linkBase, CHUNK_FOOTNOTES_ONLY);
    } else if (item.chunk.text.length > LARGE_MARKDOWN_CHUNK_MAX_CHARS) {
      text = item.chunk.text;
    } else {
      const prepared = prepareMarkdownChunk(
        item.chunk.text,
        item.index,
        props.definitions,
        props.footnotes,
      );
      text = renderedMarkdownText(
        maskMarkdownFrontmatter(prepared.text),
        math,
        linkBase,
        prepared.footnotesMode === "omit-seeded"
          ? CHUNK_FOOTNOTES_OMIT_SEEDED
          : prepared.footnotesMode === "omit"
            ? CHUNK_FOOTNOTES_OMIT
            : undefined,
      );
    }
    findTextByPiece.set(piece, text);
    return text;
  };

  const handleFragmentClickCapture = (event: ReactMouseEvent<HTMLDivElement>) => {
    // Without shared footnotes each piece keeps its own section, which ChatMarkdown resolves.
    if (
      !props.footnotes ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest<HTMLAnchorElement>('a[href^="#"]');
    if (!anchor) return;
    const href = anchor.getAttribute("href");
    if (!href) return;
    const container = containerRef.current;
    if (!container) return;

    const normalizedId = normalizeMarkdownFragmentId(href);
    const isFootnoteTarget = FOOTNOTE_TARGET_ID.test(normalizedId);
    const refMatch = isFootnoteTarget ? null : FOOTNOTE_REF_ID.exec(normalizedId);
    if (!isFootnoteTarget && !refMatch) return;

    const local = findScopedFragmentTarget(container, normalizedId);
    if (local) {
      event.preventDefault();
      event.stopPropagation();
      local.scrollIntoView({ block: "start" });
      return;
    }

    let targetIndex: number | null = null;
    if (isFootnoteTarget) {
      targetIndex = footnotesItemIndex;
    } else if (refMatch) {
      const fnNumber = Number(refMatch[1]);
      const occurrence = refMatch[2] ? Number(refMatch[2]) : 1;
      targetIndex = findFootnoteRefChunkIndex(props.footnotes, fnNumber, occurrence);
    }
    if (targetIndex === null || !listRef.current) return;

    event.preventDefault();
    event.stopPropagation();
    void listRef.current
      .scrollToIndex({ index: targetIndex, viewPosition: 0, animated: false })
      .then(() => {
        const mounted = containerRef.current
          ? findScopedFragmentTarget(containerRef.current, normalizedId)
          : null;
        mounted?.scrollIntoView({ block: "start" });
      });
  };

  // Rows re-render only when this changes; a new workspace revision re-mints their images.
  const extraData = `${props.workspaceMutationId ?? ""}\0${
    props.footnotes
      ? `${props.definitions}\0${props.footnotes.stubs}\0${props.footnotes.definitions}\0${props.footnotes.chunkRefs.map((refs) => refs.join(",")).join("|")}`
      : props.definitions
  }`;

  const list = (
    <div
      ref={containerRef}
      // Clicking the text focuses the preview, so Select All stays inside it.
      tabIndex={-1}
      data-file-markdown-reader={props.reader ? "" : undefined}
      className="flex min-h-0 flex-1 flex-col outline-none"
      onClickCapture={handleFragmentClickCapture}
      onKeyDown={selectRenderedContentOnSelectAll}
      onCopy={(event) => {
        // Select All only reaches rendered pieces; copying all of it copies the whole file.
        const list = event.currentTarget.firstElementChild;
        const selection = window.getSelection();
        if (!list || !selection?.rangeCount) return;
        // Chromium's containsNode says false for a list selected through its parent's children.
        const range = selection.getRangeAt(0);
        const listRange = document.createRange();
        listRange.selectNode(list);
        if (
          range.compareBoundaryPoints(Range.START_TO_START, listRange) > 0 ||
          range.compareBoundaryPoints(Range.END_TO_END, listRange) < 0
        ) {
          return;
        }
        event.preventDefault();
        // A rendered piece's own handler already wrote just its part.
        event.clipboardData.clearData();
        event.clipboardData.setData("text/plain", joinMarkdownChunks(chunks));
      }}
    >
      {outline ? (
        <nav
          aria-label={gt`Document outline`}
          className="max-h-52 shrink-0 overflow-y-auto border-b px-3 py-2"
        >
          {outline.length === 0 ? (
            <p className="px-2 text-sm text-muted-foreground">{gt`No headings`}</p>
          ) : (
            outline.map((heading) => (
              <button
                key={heading.line}
                type="button"
                className="block min-h-7 w-full rounded px-2 py-1 text-start text-sm hover:bg-muted focus-visible:outline focus-visible:-outline-offset-1"
                style={{ paddingInlineStart: 8 + (heading.level - 1) * 12 }}
                onClick={() => jumpToHeading(heading)}
              >
                {heading.title || gt`Untitled heading`}
              </button>
            ))
          )}
        </nav>
      ) : null}
      <LegendList<ChunkItem>
        // The panel keeps this mounted across threads; the initial index only applies on mount.
        key={positionKey}
        ref={listRef}
        data={items}
        {...(saved && {
          initialScrollIndex: {
            index: Math.min(saved.index, Math.max(items.length - 1, 0)),
            viewOffset: saved.viewOffset,
          },
        })}
        onScroll={() => {
          const list = listRef.current?.getState();
          if (!list) return;
          savedPositions.set(positionKey, {
            index: list.start,
            viewOffset: list.positionAtIndex(list.start) - list.scroll,
          });
        }}
        extraData={extraData}
        keyExtractor={(item) => (item.kind === "footnotes" ? "footnotes" : String(item.index))}
        estimatedItemSize={(lines / Math.max(items.length, 1)) * ESTIMATED_LINE_PX}
        drawDistance={800}
        recycleItems={false}
        className="h-full scrollbar-gutter-both"
        contentContainerClassName="py-5"
        ListFooterComponent={props.loading ? spinner : null}
        renderItem={({ item }) => {
          if (item.kind === "footnotes") {
            return (
              <div className="pb-5" data-markdown-find-row={item.index}>
                <FileMarkdownPreview
                  text={item.section.text}
                  cwd={props.cwd}
                  relativePath={props.relativePath}
                  threadRef={props.threadRef}
                  workspaceMutationId={props.workspaceMutationId}
                  className="mx-auto max-w-4xl px-6"
                  extensions={CHUNK_FOOTNOTES_ONLY}
                  onTaskListChange={
                    onTaskListChange &&
                    ((input) => {
                      const markerOffset = item.section.fileOffset(input.markerOffset);
                      if (markerOffset !== null) {
                        onTaskListChange({ markerOffset, checked: input.checked });
                      }
                    })
                  }
                />
              </div>
            );
          }
          if (item.chunk.text.length > LARGE_MARKDOWN_CHUNK_MAX_CHARS) {
            return (
              <div
                className="pb-5"
                data-file-markdown-chunk={item.index}
                data-markdown-find-row={item.index}
              >
                {/* One block this long (a huge fence or HTML block) is too slow to parse. */}
                <pre className="mx-auto max-w-4xl overflow-x-auto px-6 font-mono text-xs whitespace-pre">
                  {item.chunk.text}
                </pre>
              </div>
            );
          }
          const prepared = prepareMarkdownChunk(
            item.chunk.text,
            item.index,
            props.definitions,
            props.footnotes,
          );
          const extensions =
            prepared.footnotesMode === "omit-seeded"
              ? CHUNK_FOOTNOTES_OMIT_SEEDED
              : prepared.footnotesMode === "omit"
                ? CHUNK_FOOTNOTES_OMIT
                : undefined;
          return (
            <div
              className="pb-5"
              data-file-markdown-chunk={item.index}
              data-markdown-find-row={item.index}
            >
              <FileMarkdownPreview
                text={prepared.text}
                cwd={props.cwd}
                relativePath={props.relativePath}
                threadRef={props.threadRef}
                workspaceMutationId={props.workspaceMutationId}
                className="mx-auto max-w-4xl px-6"
                extensions={extensions}
                onTaskListChange={
                  onTaskListChange &&
                  ((input) =>
                    onTaskListChange({
                      markerOffset: item.start + input.markerOffset - prepared.offsetShift,
                      checked: input.checked,
                    }))
                }
              />
            </div>
          );
        }}
      />
    </div>
  );

  return (
    <RenderedMarkdownFind
      fileKey={positionKey}
      content={chunks}
      rowCount={items.length}
      rowText={findText}
      loading={props.loading === true}
      showRow={(row) =>
        listRef.current?.scrollToIndex({ index: row, viewPosition: 0, animated: false })
      }
    >
      {list}
    </RenderedMarkdownFind>
  );
}
