import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import { useGT, useMessages } from "gt-react";
import { lazy, Suspense, useEffect, useState } from "react";

import {
  useQuietThreadShell,
  useThreadVisibleTurnItems,
  useThreadProjection,
} from "../state/entities";
import { resolveNeedsYouReason } from "./Sidebar.logic";
import { listenForThreadReview, type ThreadReviewRequest } from "./threadReview";
import { threadReviewSummary } from "./threadReviewSummary";
import { Dialog, DialogClose, DialogHeader, DialogPopup, DialogTitle } from "./ui/dialog";
import { useOpenThreadPage } from "./workflows/WorkflowThreadPane";
import { Button } from "./ui/button";

const ReviewConversation = lazy(() =>
  import("./sessionMode/SessionLane").then((module) => ({ default: module.EmbeddedSessionChat })),
);

function recordFocus(element: Element | null = document.activeElement) {
  const selection = window.getSelection();
  const anchor = selection?.anchorNode;
  const focus = selection?.focusNode;
  const anchorOffset = selection?.anchorOffset ?? 0;
  const focusOffset = selection?.focusOffset ?? 0;
  const input =
    element instanceof HTMLTextAreaElement || element instanceof HTMLInputElement ? element : null;
  const start = input?.selectionStart;
  const end = input?.selectionEnd;
  const direction = input?.selectionDirection ?? undefined;
  return () => {
    if (!(element instanceof HTMLElement) || !element.isConnected) return false;
    element.focus({ preventScroll: true });
    if (input && start != null && end != null) input.setSelectionRange(start, end, direction);
    else if (
      element.isContentEditable &&
      anchor?.isConnected &&
      focus?.isConnected &&
      element.contains(anchor) &&
      element.contains(focus)
    ) {
      window
        .getSelection()
        ?.setBaseAndExtent(
          anchor,
          Math.min(
            anchorOffset,
            anchor.nodeType === 3 ? (anchor.textContent?.length ?? 0) : anchor.childNodes.length,
          ),
          focus,
          Math.min(
            focusOffset,
            focus.nodeType === 3 ? (focus.textContent?.length ?? 0) : focus.childNodes.length,
          ),
        );
    }
    return true;
  };
}

type OpenReview = ThreadReviewRequest & { restore: ReturnType<typeof recordFocus> };

export function ThreadReviewOverlay() {
  const gt = useGT();
  const openPage = useOpenThreadPage();
  const messages = useMessages();
  const [open, setOpen] = useState<OpenReview | null>(null);
  const shell = useQuietThreadShell(open?.ref ?? null);
  const peekRef = open?.mode === "peek" ? open.ref : null;
  const rows = useThreadVisibleTurnItems(peekRef);
  const projection = useThreadProjection(peekRef);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- public row and notification actions open this overlay without navigating away from the current editor
  useEffect(() => {
    let editorReturn: ReturnType<typeof recordFocus> | null = null;
    const navigation =
      '[data-thread-review-trigger],[data-sidebar-row],[data-slot="toast-viewport"]';
    const captureEditor = (event: FocusEvent) => {
      if (
        event.target instanceof HTMLElement &&
        event.target.closest("[data-chat-composer-form]") &&
        event.relatedTarget instanceof Element &&
        event.relatedTarget.closest(navigation)
      )
        editorReturn = recordFocus(event.target);
    };
    const forgetEditor = (event: FocusEvent) => {
      if (
        event.target instanceof Element &&
        !event.target.closest(navigation) &&
        !event.target.closest("[data-thread-review]")
      )
        editorReturn = null;
    };
    let beforePointer: ReturnType<typeof recordFocus> | null = null;
    const remember = (event: PointerEvent) => {
      beforePointer =
        event.target instanceof Element &&
        event.target.closest('[data-thread-review-trigger],[data-slot="toast-viewport"]')
          ? recordFocus()
          : null;
    };
    let peeking = false;
    const clearPointer = (event: KeyboardEvent) => {
      if (peeking && event.key === "Enter") {
        event.preventDefault();
        event.stopImmediatePropagation();
        peeking = false;
        setOpen((previous) => previous && { ...previous, mode: "review" });
      }
      beforePointer = null;
    };
    const stop = listenForThreadReview((request) => {
      peeking = request.mode === "peek";
      const restore = editorReturn ?? beforePointer ?? recordFocus();
      beforePointer = null;
      setOpen({ ...request, restore });
    });
    const release = (event: KeyboardEvent) => {
      if (event.key === " " || event.key === "Escape") blur();
    };
    const blur = () => {
      peeking = false;
      setOpen((previous) => (previous?.mode === "peek" ? null : previous));
    };
    window.addEventListener("focusout", captureEditor, true);
    window.addEventListener("focusin", forgetEditor, true);
    window.addEventListener("pointerdown", remember, true);
    window.addEventListener("keydown", clearPointer, true);
    window.addEventListener("keyup", release, true);
    window.addEventListener("blur", blur);
    return () => {
      stop();
      window.removeEventListener("focusout", captureEditor, true);
      window.removeEventListener("focusin", forgetEditor, true);
      window.removeEventListener("pointerdown", remember, true);
      window.removeEventListener("keydown", clearPointer, true);
      window.removeEventListener("keyup", release, true);
      window.removeEventListener("blur", blur);
    };
  }, []);
  if (!open) return null;
  const title = shell?.title ?? gt("Thread");
  if (open.mode === "peek") {
    const reason = shell ? resolveNeedsYouReason(shell) : null;
    const summary = threadReviewSummary(rows, shell?.source.pendingRuntimeRequest?.id);
    return (
      <aside
        role="status"
        data-thread-peek
        className="pointer-events-none fixed inset-x-4 top-1/3 z-50 mx-auto max-w-sm rounded-xl border bg-popover p-4 text-popover-foreground shadow-lg"
      >
        <h2 className="text-sm font-semibold">{title}</h2>
        {reason ? <p className="mt-1 text-xs text-warning-foreground">{messages(reason)}</p> : null}
        <p className="mt-2 line-clamp-4 text-sm">
          {summary || (projection ? gt("No recent message.") : gt("Loading the thread…"))}
        </p>
        <p className="mt-3 text-xs text-muted-foreground">
          {gt("Release Space to return. Enter opens review.")}
        </p>
      </aside>
    );
  }
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) {
          setOpen(null);
          requestAnimationFrame(open.restore);
        }
      }}
    >
      <DialogPopup
        data-thread-review
        className="flex h-[min(82dvh,48rem)] w-[min(52rem,100%)] max-w-none flex-col overflow-hidden"
        finalFocus={false}
      >
        <DialogHeader>
          <div className="flex items-center gap-3 pe-8">
            <div className="min-w-0 flex-1 truncate">
              <DialogTitle>{title}</DialogTitle>
            </div>
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => {
                setOpen(null);
                if (open.openThread) open.openThread();
                else openPage(open.ref);
              }}
            >
              {gt("Open thread")}
            </Button>
            <DialogClose render={<Button size="xs" variant="ghost-muted" />}>
              {gt("Return")}
            </DialogClose>
          </div>
        </DialogHeader>
        <div data-side-chat-pane={open.ref.threadId} className="flex min-h-0 flex-1 flex-col">
          <Suspense fallback={<p className="p-4 text-sm">{gt("Loading the thread…")}</p>}>
            <ReviewConversation
              key={scopedThreadKey(open.ref)}
              threadRef={open.ref}
              reviewTarget={open.target}
            />
          </Suspense>
        </div>
      </DialogPopup>
    </Dialog>
  );
}
