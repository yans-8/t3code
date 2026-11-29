import { replaceComposerContextReferences } from "@t3tools/shared/composerContextReferences";
import { T, useGT } from "gt-react";
import {
  CopyIcon,
  PinIcon,
  PinOffIcon,
  ReplyIcon,
  SquareIcon,
  StarIcon,
  TableRowsSplitIcon,
  TextSelectIcon,
  Volume2Icon,
} from "lucide-react";
import { use, type ReactNode } from "react";

import { useComposerHandleContext } from "../../composerHandleContext";
import { useCopyToClipboard } from "../../hooks/useCopyToClipboard";
import { selectPinnedSurface, useRightPanelStore } from "../../rightPanelStore";
import { readingKeyForReply, toggleReadingReply, useIsReading } from "../../speech/readAloud";
import { canSpeakReplies, replyProse } from "../../speech/voiceConversation";
import { cn } from "~/lib/utils";
import { Sheet, SheetHeader, SheetPopup, SheetTitle } from "../ui/sheet";
import { toastManager } from "../ui/toast";
import { resolveMessageActions, type MessageAction } from "./messageActionSheet.logic";
import {
  messageFavoritesKey,
  toggleMessageFavorite,
  useIsMessageFavorite,
} from "./messageFavorites";
import { formatSelectionQuote, insertQuoteReply } from "./quoteReply";
import { replyToAssistantMessage } from "./TimelineAssistantRows";
import { TimelineRowCtx, type TimelineRow } from "./timelineRowContext";

export type MessageActionRow = Extract<
  TimelineRow,
  { kind: "message" } | { kind: "assistant-meta" }
>;

function SheetAction(props: {
  readonly icon: ReactNode;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left text-base active:bg-accent"
      onClick={props.onClick}
    >
      <span className="flex size-5 shrink-0 items-center justify-center text-muted-foreground">
        {props.icon}
      </span>
      <span className="min-w-0 flex-1 truncate">{props.children}</span>
    </button>
  );
}

/** Selects a message's text, so the system's selection handles and edit menu take over. */
function selectMessageText(messageId: string) {
  const row = [...document.querySelectorAll<HTMLElement>("[data-message-id]")].find(
    (element) =>
      element.dataset.messageId === messageId && element.dataset.timelineRowKind === "message",
  );
  const content =
    row?.querySelector("[data-thread-find-text]") ??
    row?.querySelector("[data-user-message-bubble]") ??
    row;
  const selection = window.getSelection();
  if (!content || !selection) return;
  const range = document.createRange();
  range.selectNodeContents(content);
  selection.removeAllRanges();
  selection.addRange(range);
}

/**
 * Touch's long-press on a message: the actions its hover row offers on the Mac, as a bottom
 * sheet. Nothing here sends; Reply only fills the composer.
 */
export function MessageActionSheet(props: {
  /** Null keeps the sheet closed. */
  readonly row: MessageActionRow | null;
  /** The pressed table row as a quote, when the press landed on one. */
  readonly tableRowQuote: string | null;
  readonly onClose: () => void;
}) {
  const ctx = use(TimelineRowCtx);
  const gt = useGT();
  const composerRef = useComposerHandleContext();
  const { row } = props;
  const message = row?.message ?? null;
  const threadRef = ctx.threadRef;
  const favoritesKey = messageFavoritesKey(threadRef);
  const starred = useIsMessageFavorite(favoritesKey, message?.id ?? "");
  const assistantItemId =
    message?.role === "assistant" && row?.projectedItem?.item.type === "assistant_message"
      ? row.projectedItem.item.id
      : null;
  const reading = useIsReading(
    threadRef && assistantItemId !== null ? readingKeyForReply(threadRef, assistantItemId) : null,
  );
  const pinned = useRightPanelStore((state) => {
    if (!threadRef || assistantItemId === null) return false;
    const pin = selectPinnedSurface(state.byThreadKey, threadRef);
    return pin !== null && pin.threadId === threadRef.threadId && pin.itemId === assistantItemId;
  });
  const { copyToClipboard } = useCopyToClipboard<void>({
    onCopy: () => toastManager.add({ type: "success", title: gt("Copied") }),
    onError: (error) =>
      toastManager.add({ type: "error", title: gt("Failed to copy"), description: error.message }),
  });

  const role = message?.role === "assistant" ? "assistant" : "user";
  const text =
    message === null
      ? ""
      : role === "user"
        ? replaceComposerContextReferences(message.text, (reference) => reference.label)
        : message.text;
  const actions =
    message === null || message.role === "system"
      ? []
      : resolveMessageActions({
          role,
          streaming: message.streaming === true,
          hasText: text.trim().length > 0,
          canReplyToResponse: threadRef !== null && ctx.onReplyToResponse !== undefined,
          assistantMessageItem: assistantItemId !== null,
          canSpeak: threadRef !== null && canSpeakReplies(),
          canStar: favoritesKey !== null,
          onTableRow: props.tableRowQuote !== null && composerRef !== null,
        });

  const run = (action: MessageAction) => {
    props.onClose();
    if (message === null) return;
    switch (action) {
      case "copy":
        copyToClipboard(text);
        return;
      case "reply": {
        const onReplyToResponse = ctx.onReplyToResponse;
        const itemId = row?.projectedItem?.sourceItemId;
        if (
          role === "assistant" &&
          threadRef &&
          onReplyToResponse &&
          itemId !== undefined &&
          replyToAssistantMessage({ threadRef, onReplyToResponse, message, itemId })
        ) {
          return;
        }
        const quote = formatSelectionQuote(text);
        if (quote !== null) insertQuoteReply(composerRef, quote);
        return;
      }
      case "reply-row":
        if (props.tableRowQuote !== null) insertQuoteReply(composerRef, props.tableRowQuote);
        return;
      case "pin": {
        if (!threadRef || assistantItemId === null) return;
        const panels = useRightPanelStore.getState();
        if (pinned) panels.closeSurface(threadRef, "pinned");
        else
          panels.pinMessage(threadRef, { threadId: threadRef.threadId, itemId: assistantItemId });
        return;
      }
      case "read-aloud":
        if (threadRef && assistantItemId !== null) {
          toggleReadingReply(threadRef, assistantItemId, replyProse(message.text));
        }
        return;
      case "star":
        toggleMessageFavorite(favoritesKey, message.id);
        return;
      case "select":
        // After the sheet's own focus handling, or closing it would drop the selection.
        requestAnimationFrame(() => selectMessageText(message.id));
        return;
    }
  };

  const label: Record<MessageAction, ReactNode> = {
    copy: <T>Copy</T>,
    reply: <T>Reply</T>,
    "reply-row": <T>Reply quoting this row</T>,
    pin: pinned ? <T>Unpin from side</T> : <T>Pin to side</T>,
    "read-aloud": reading ? <T>Stop reading</T> : <T>Read aloud</T>,
    star: starred ? <T>Unstar</T> : <T>Star</T>,
    select: <T>Select text</T>,
  };
  const icon: Record<MessageAction, ReactNode> = {
    copy: <CopyIcon aria-hidden className="size-4" />,
    reply: <ReplyIcon aria-hidden className="size-4" />,
    "reply-row": <TableRowsSplitIcon aria-hidden className="size-4" />,
    pin: pinned ? (
      <PinOffIcon aria-hidden className="size-4" />
    ) : (
      <PinIcon aria-hidden className="size-4" />
    ),
    "read-aloud": reading ? (
      <SquareIcon aria-hidden className="size-4" />
    ) : (
      <Volume2Icon aria-hidden className="size-4" />
    ),
    star: <StarIcon aria-hidden className={cn("size-4", starred && "fill-current text-warning")} />,
    select: <TextSelectIcon aria-hidden className="size-4" />,
  };

  return (
    <Sheet
      open={row !== null && actions.length > 0}
      onOpenChange={(open) => {
        if (!open) props.onClose();
      }}
    >
      <SheetPopup side="bottom" showCloseButton={false} data-testid="message-action-sheet">
        <SheetHeader className="sr-only">
          <SheetTitle>
            <T>Message actions</T>
          </SheetTitle>
        </SheetHeader>
        <div className="pb-safe">
          <p className="line-clamp-2 px-6 pt-4 pb-2 text-muted-foreground text-sm">
            {text.trim() === "" ? <T>Message</T> : text.trim().slice(0, 160)}
          </p>
          <div role="menu" className="flex flex-col px-3 pb-4">
            {actions.map((action) => (
              <SheetAction key={action} icon={icon[action]} onClick={() => run(action)}>
                {label[action]}
              </SheetAction>
            ))}
          </div>
        </div>
      </SheetPopup>
    </Sheet>
  );
}
