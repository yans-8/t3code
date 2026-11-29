import { T } from "gt-react";
import { ArchiveIcon } from "lucide-react";
import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";

import { cn } from "~/lib/utils";
import {
  resolveSwipeAxis,
  resolveSwipeOffset,
  resolveSwipeRelease,
  restingSwipeOffset,
  SWIPE_ACTION_WIDTH_PX,
  type GesturePoint,
  type SwipeAxis,
  type SwipeBounds,
} from "../../touch/touchGestures.logic";
import { useLongPress, type LongPress } from "../../touch/useLongPress";

const FULL_SWIPE_SETTLE_MS = 160;

interface Drag {
  readonly pointerId: number;
  readonly start: GesturePoint;
  readonly from: number;
  axis: SwipeAxis | null;
  /** The live offset; state lags a commit behind quick pointer events. */
  offset: number;
}

/** A trailing action revealed by a left swipe. */
export function ThreadRowSwipeAction(props: {
  readonly className?: string;
  readonly children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "flex h-full flex-col items-center justify-center gap-0.5 text-2xs font-medium",
        props.className,
      )}
      style={{ width: SWIPE_ACTION_WIDTH_PX }}
    >
      {props.children}
    </span>
  );
}

/**
 * Touch gestures for a sidebar thread row: a long-press opens its menu, a right swipe
 * reveals Archive (a full swipe archives), a left swipe reveals `trailing`. Vertical drags
 * stay with the browser's scroll. Without `enabled` the row takes no gestures.
 */
export function ThreadRowSwipe(props: {
  readonly enabled: boolean;
  readonly onLongPress: (press: LongPress) => void;
  /** Null when the thread cannot be archived now. */
  readonly onArchive: (() => void) | null;
  /** The left swipe's buttons, each `SWIPE_ACTION_WIDTH_PX` wide; `close` slides the row back. */
  readonly renderTrailing: (close: () => void) => ReactNode;
  readonly trailingCount: number;
  readonly children: ReactNode;
}) {
  const { enabled, onArchive, trailingCount } = props;
  const rootRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<Drag | null>(null);
  const [offset, setOffset] = useState(0);
  const [dragging, setDragging] = useState(false);
  const longPress = useLongPress({
    enabled,
    onLongPress: (press) => {
      setOffset(0);
      props.onLongPress(press);
    },
    // The revealed buttons take their own taps.
    shouldStart: (event) => !isInSwipeTray(event.target),
  });
  const bounds = (): SwipeBounds => ({
    leadingWidth: onArchive === null ? 0 : SWIPE_ACTION_WIDTH_PX,
    trailingWidth: trailingCount * SWIPE_ACTION_WIDTH_PX,
    rowWidth: rootRef.current?.getBoundingClientRect().width ?? 0,
  });

  const open = offset !== 0 && !dragging;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an open row closes when a press lands anywhere else
  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      const root = rootRef.current;
      if (root && event.target instanceof Node && root.contains(event.target)) return;
      // A snooze menu opened from the tray lives in a portal; let it take its tap.
      if (event.target instanceof Element && event.target.closest("[data-slot=menu-popup]")) {
        return;
      }
      setOffset(0);
    };
    document.addEventListener("pointerdown", closeOutside, true);
    return () => document.removeEventListener("pointerdown", closeOutside, true);
  }, [open]);

  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears a pending full-swipe archive on unmount
  useEffect(
    () => () => {
      if (settleTimerRef.current !== null) clearTimeout(settleTimerRef.current);
    },
    [],
  );

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    longPress.handlers.onPointerDown(event);
    if (!event.isPrimary || event.button !== 0 || isInSwipeTray(event.target)) return;
    dragRef.current = {
      pointerId: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      from: offset,
      axis: null,
      offset,
    };
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    longPress.handlers.onPointerMove(event);
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    const point = { x: event.clientX, y: event.clientY };
    if (drag.axis === null) {
      drag.axis = resolveSwipeAxis(drag.start, point);
      if (drag.axis === null) return;
      if (drag.axis === "vertical") {
        // The browser scrolls (touch-action: pan-y) and will cancel this pointer.
        dragRef.current = null;
        return;
      }
      longPress.cancel();
      setDragging(true);
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Synthetic pointers have nothing to capture; moves still bubble here.
      }
    }
    drag.offset = resolveSwipeOffset(drag.from + point.x - drag.start.x, bounds());
    setOffset(drag.offset);
  };
  const finishDrag = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== event.pointerId) return;
    dragRef.current = null;
    if (drag.axis !== "horizontal") {
      // A tap on an open row closes it instead of opening the thread.
      if (!cancelled && drag.from !== 0) {
        longPress.swallowNextClick();
        setOffset(0);
      }
      return;
    }
    setDragging(false);
    longPress.swallowNextClick();
    if (cancelled) {
      setOffset(drag.from);
      return;
    }
    const currentBounds = bounds();
    const release = resolveSwipeRelease(drag.offset, currentBounds);
    setOffset(restingSwipeOffset(release, currentBounds));
    if (release === "full" && onArchive !== null) {
      // Let the row finish sliding out before the list drops it.
      settleTimerRef.current = setTimeout(() => {
        settleTimerRef.current = null;
        setOffset(0);
        onArchive();
      }, FULL_SWIPE_SETTLE_MS);
    }
  };

  const transform = offset === 0 ? undefined : `translateX(${offset}px)`;
  return (
    <div
      ref={rootRef}
      data-thread-row-swipe={offset > 0 ? "leading" : offset < 0 ? "trailing" : "closed"}
      className="relative touch-pan-y overflow-hidden rounded-md select-none [-webkit-touch-callout:none]"
      // Off while renaming, so the title field keeps its own presses; the wrapper stays mounted.
      {...(enabled
        ? {
            onPointerDown,
            onPointerMove,
            onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => {
              longPress.handlers.onPointerUp(event);
              finishDrag(event, false);
            },
            onPointerCancel: (event: ReactPointerEvent<HTMLDivElement>) => {
              longPress.handlers.onPointerCancel(event);
              finishDrag(event, true);
            },
            onClickCapture: longPress.handlers.onClickCapture,
            onContextMenuCapture: longPress.handlers.onContextMenuCapture,
          }
        : {})}
    >
      {offset > 0 && onArchive !== null ? (
        <div
          data-swipe-tray=""
          className="absolute inset-y-0 left-0 flex"
          style={{ width: offset }}
        >
          <button
            type="button"
            className="flex h-full w-full items-center justify-start gap-1.5 bg-destructive/85 ps-4 text-xs font-medium text-white"
            onClick={(event) => {
              event.stopPropagation();
              setOffset(0);
              onArchive();
            }}
          >
            <ArchiveIcon aria-hidden className="size-4 shrink-0" />
            <T>Archive</T>
          </button>
        </div>
      ) : null}
      {offset < 0 ? (
        <div
          data-swipe-tray=""
          className="absolute inset-y-0 right-0 flex justify-end overflow-hidden"
          style={{ width: -offset }}
        >
          <div className="flex h-full shrink-0">{props.renderTrailing(() => setOffset(0))}</div>
        </div>
      ) : null}
      <div
        className={cn(
          "relative",
          !dragging && "transition-transform duration-150 ease-out motion-reduce:transition-none",
        )}
        style={transform === undefined ? undefined : { transform }}
      >
        {props.children}
      </div>
    </div>
  );
}

function isInSwipeTray(target: EventTarget | null) {
  return target instanceof Element && target.closest("[data-swipe-tray]") !== null;
}
