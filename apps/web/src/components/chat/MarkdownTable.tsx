import { T, useGT } from "gt-react";
import { CheckIcon, CopyIcon, ReplyIcon } from "lucide-react";
import { use, useEffect, useRef, useState, type ComponentProps, type PointerEvent } from "react";

import { useComposerHandleContext } from "../../composerHandleContext";
import { observeResize } from "../../lib/observeResize";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import {
  serializeTableElementForChat,
  serializeTableElementToCsv,
  serializeTableElementToHtml,
  serializeTableElementToMarkdown,
} from "../../markdown-clipboard";
import { Button } from "../ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../ui/menu";
import { ScrollArea } from "../ui/scroll-area";
import { reportMarkdownActionFailure, type TableCopyFormat } from "./markdownActionFailure";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { insertQuoteReply, QuoteReplySourceContext, tableRowQuote } from "./quoteReply";

type TableTextFormat = Exclude<TableCopyFormat, "png" | "chat">;

const TABLE_COPY_SERIALIZERS: Record<TableTextFormat, (table: Element) => string> = {
  markdown: serializeTableElementToMarkdown,
  csv: serializeTableElementToCsv,
  html: serializeTableElementToHtml,
};

// Loaded on first use; the clipboard write still starts inside the click.
const renderTablePng = (table: HTMLTableElement) =>
  import("./tablePng").then((module) => module.renderTablePng(table));

function findScrollableAncestor(element: HTMLElement): HTMLElement | Window {
  const timeline = element.closest<HTMLElement>(".messages-timeline-scroll");
  if (timeline) return timeline;
  let current = element.parentElement;
  while (current) {
    const overflowY = getComputedStyle(current).overflowY;
    if (overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay") {
      return current;
    }
    current = current.parentElement;
  }
  return window;
}

export function MarkdownTable({ children, ...props }: ComponentProps<"table">) {
  const gt = useGT();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stickyRef = useRef<HTMLDivElement | null>(null);
  const [copyMenuOpen, setCopyMenuOpen] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronize a visual DOM copy with the table and its scrolling.
  useEffect(() => {
    const container = containerRef.current;
    const sticky = stickyRef.current;
    const viewport = container?.querySelector<HTMLElement>('[data-slot="scroll-area-viewport"]');
    const table = viewport?.querySelector<HTMLTableElement>("table");
    const head = table?.tHead;
    if (!container || !sticky || !viewport || !table || !head) return;

    const scrollParent = findScrollableAncestor(container);
    const copy = document.createElement("div");
    copy.style.display = "block";
    copy.style.fontSize = "0.875rem";
    let headCopy = head.cloneNode(true) as HTMLTableSectionElement;
    copy.append(headCopy);
    sticky.replaceChildren(copy);

    let isVisible = true;
    let rafId: number | null = null;
    let cachedTableWidth = 0;
    let cachedColumnWidths: number[] = [];
    let lastScrollLeft = Number.NaN;
    let lastStickyVisible = false;

    const applyColumnMetrics = () => {
      headCopy.style.display = "block";
      headCopy.querySelectorAll("tr").forEach((row) => {
        row.style.display = "flex";
      });
      copy.style.width = `${cachedTableWidth}px`;
      const copyCells = headCopy.querySelectorAll("th");
      copyCells.forEach((target, index) => {
        const width = cachedColumnWidths[index];
        if (width !== undefined) {
          target.style.boxSizing = "border-box";
          target.style.flex = `0 0 ${width}px`;
        }
      });
    };

    const syncStickyPosition = () => {
      if (!isVisible) {
        if (lastStickyVisible) {
          sticky.style.visibility = "hidden";
          lastStickyVisible = false;
        }
        return;
      }
      // Strictly batch all DOM reads before any style writes.
      const scrollLeft = viewport.scrollLeft;
      const top = sticky.getBoundingClientRect().top;
      const header = head.getBoundingClientRect();
      const bottom = table.getBoundingClientRect().bottom;
      const shouldShow = header.top < top - 1 && bottom > top + header.height;

      if (scrollLeft !== lastScrollLeft) {
        copy.style.transform = `translateX(${-scrollLeft}px)`;
        lastScrollLeft = scrollLeft;
      }
      if (shouldShow !== lastStickyVisible) {
        sticky.style.visibility = shouldShow ? "visible" : "hidden";
        lastStickyVisible = shouldShow;
      }
    };

    const measureAndSync = () => {
      // Read phase: measure table and header cells once per resize/mutation.
      const sourceCells = head.querySelectorAll("th");
      const tableWidth = table.getBoundingClientRect().width;
      const columnWidths = Array.from(sourceCells, (cell) => cell.getBoundingClientRect().width);
      // Write phase: update cached header clone metrics, then sync scroll state.
      cachedTableWidth = tableWidth;
      cachedColumnWidths = columnWidths;
      applyColumnMetrics();
      syncStickyPosition();
    };

    const scheduleScrollSync = () => {
      if (!isVisible) return;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        syncStickyPosition();
      });
    };

    const stopObserving = observeResize([table, container], measureAndSync);
    const changes = new MutationObserver(() => {
      headCopy = head.cloneNode(true) as HTMLTableSectionElement;
      copy.replaceChildren(headCopy);
      measureAndSync();
    });
    changes.observe(head, { childList: true, subtree: true, characterData: true });

    let visibilityObserver: IntersectionObserver | null = null;
    if (typeof IntersectionObserver !== "undefined") {
      visibilityObserver = new IntersectionObserver(
        (entries) => {
          const entry = entries[entries.length - 1];
          if (!entry) return;
          isVisible = entry.isIntersecting;
          if (!isVisible) {
            if (rafId !== null) {
              cancelAnimationFrame(rafId);
              rafId = null;
            }
            if (lastStickyVisible) {
              sticky.style.visibility = "hidden";
              lastStickyVisible = false;
            }
          } else {
            scheduleScrollSync();
          }
        },
        {
          root: scrollParent instanceof HTMLElement ? scrollParent : null,
          rootMargin: "120px 0px",
        },
      );
      visibilityObserver.observe(container);
    }

    scrollParent.addEventListener("scroll", scheduleScrollSync, { passive: true });
    viewport.addEventListener("scroll", scheduleScrollSync, { passive: true });
    window.addEventListener("resize", measureAndSync, { passive: true });
    measureAndSync();
    return () => {
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      stopObserving();
      changes.disconnect();
      visibilityObserver?.disconnect();
      scrollParent.removeEventListener("scroll", scheduleScrollSync);
      viewport.removeEventListener("scroll", scheduleScrollSync);
      window.removeEventListener("resize", measureAndSync);
      sticky.replaceChildren();
    };
  }, []);
  const {
    copyToClipboard,
    copyPngToClipboard,
    isCopied: copied,
  } = useCopyToClipboard<TableCopyFormat>({
    timeout: 1200,
    onError: (cause, format) =>
      reportMarkdownActionFailure({ operation: "copy-table", format }, cause),
  });
  const copyLabel = copied ? gt`Copied` : gt`Copy table`;
  // Insecure origins (plain http over a LAN or tailnet) have no async clipboard for images.
  const canCopyPng =
    typeof ClipboardItem !== "undefined" && typeof navigator.clipboard?.write === "function";

  const handleCopy = (format: TableTextFormat) => {
    const table = containerRef.current?.querySelector<HTMLTableElement>(
      '[data-slot="scroll-area-viewport"] table',
    );
    if (!table) return;
    const text = TABLE_COPY_SERIALIZERS[format](table);
    // Plain-text targets get the markup; rich targets (mail, docs, wikis) paste a real table.
    copyToClipboard(
      text,
      format,
      format === "html" ? { "text/html": `<meta charset="utf-8">${text}` } : undefined,
      { requireHtml: format === "html" },
    );
  };

  const handleCopyForChat = () => {
    const table = containerRef.current?.querySelector<HTMLTableElement>(
      '[data-slot="scroll-area-viewport"] table',
    );
    if (!table) return;
    const { text, html } = serializeTableElementForChat(table);
    copyToClipboard(text, "chat", { "text/html": html });
  };

  const composerRef = useComposerHandleContext();
  const rowReplyEnabled = use(QuoteReplySourceContext) && composerRef !== null;
  const [hoveredRow, setHoveredRow] = useState<{
    row: HTMLTableRowElement;
    top: number;
    height: number;
  } | null>(null);
  const trackRow = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse" || !composerRef?.current) return;
    const row = (event.target as Element).closest?.("tbody tr");
    const container = containerRef.current;
    if (!(row instanceof HTMLTableRowElement) || !container?.contains(row)) return;
    const rowRect = row.getBoundingClientRect();
    const top = rowRect.top - container.getBoundingClientRect().top;
    if (hoveredRow?.row === row && hoveredRow.top === top) return;
    setHoveredRow({ row, top, height: rowRect.height });
  };
  const replyToRow = () => {
    const quote = hoveredRow ? tableRowQuote(hoveredRow.row) : null;
    if (quote !== null) insertQuoteReply(composerRef, quote);
  };

  const handleCopyPng = () => {
    const table = containerRef.current?.querySelector<HTMLTableElement>(
      '[data-slot="scroll-area-viewport"] table',
    );
    if (!table) return;
    copyPngToClipboard(() => renderTablePng(table), "png");
  };

  return (
    <div
      ref={containerRef}
      className="chat-markdown-table-container group/table relative"
      {...(rowReplyEnabled
        ? { onPointerOver: trackRow, onPointerLeave: () => setHoveredRow(null) }
        : {})}
    >
      <div className="sticky top-0 z-10 h-0 pointer-events-none" aria-hidden="true" inert>
        <div ref={stickyRef} className="invisible overflow-hidden bg-background" />
      </div>
      <div
        data-open={copyMenuOpen || copied ? "true" : undefined}
        className="pointer-events-none absolute top-1.5 end-1.5 z-20 select-none opacity-0 transition-opacity group-hover/table:pointer-events-auto group-hover/table:opacity-100 group-focus-within/table:pointer-events-auto group-focus-within/table:opacity-100 data-[open=true]:pointer-events-auto data-[open=true]:opacity-100"
      >
        <Menu open={copyMenuOpen} onOpenChange={setCopyMenuOpen}>
          <SharedTooltipTrigger
            render={
              <MenuTrigger
                render={
                  <Button type="button" variant="glass" size="icon-xs" aria-label={copyLabel} />
                }
              />
            }
            label={copyLabel}
          >
            {copied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
          </SharedTooltipTrigger>
          <MenuPopup align="end">
            <MenuItem onClick={() => handleCopy("markdown")}>
              <T>Copy as Markdown</T>
            </MenuItem>
            <MenuItem onClick={() => handleCopy("csv")}>
              <T>Copy as CSV</T>
            </MenuItem>
            <MenuItem onClick={() => handleCopy("html")}>
              <T>Copy as HTML</T>
            </MenuItem>
            <MenuItem onClick={handleCopyForChat}>
              <T>Copy for chat apps</T>
            </MenuItem>
            {canCopyPng ? (
              <MenuItem onClick={handleCopyPng}>
                <T>Copy as PNG</T>
              </MenuItem>
            ) : null}
          </MenuPopup>
        </Menu>
      </div>
      <ScrollArea radius="none" chainVerticalScroll scrollFade className="w-full max-w-full">
        <table {...props}>{children}</table>
      </ScrollArea>
      {rowReplyEnabled && hoveredRow !== null ? (
        <div
          className="absolute end-0 flex items-center pe-1 select-none"
          style={{ top: hoveredRow.top, height: hoveredRow.height }}
        >
          <SharedTooltipTrigger
            render={
              <Button
                type="button"
                variant="glass"
                size="icon-xs"
                aria-label={gt`Reply quoting this row`}
                onClick={replyToRow}
              />
            }
            label={gt`Reply quoting this row`}
          >
            <ReplyIcon className="size-3" />
          </SharedTooltipTrigger>
        </div>
      ) : null}
    </div>
  );
}
