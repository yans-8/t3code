import { useGT } from "gt-react";
import { useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

import { cn } from "~/lib/utils";
import { resolveTimelineMinimapPreview, type TimelineMinimapItem } from "./timelineMinimapItems";
import {
  nearestScrubberIndex,
  SCRUBBER_DRAG_THRESHOLD_PX,
  SCRUBBER_MIN_MESSAGES,
  scrubberFractionalIndex,
  scrubberTickTopPercent,
} from "./touchMessageScrubber.logic";

interface Scrub {
  readonly pointerId: number;
  readonly startY: number;
  dragging: boolean;
}

/**
 * Touch's message scrubber: a rail on the conversation's right edge with a tick per message
 * you sent. Dragging flies through the thread and lands on the nearest message; a tap jumps
 * to the message under the finger. The touch version of the held jump shortcut.
 */
export function TouchMessageScrubber(props: {
  readonly items: ReadonlyArray<TimelineMinimapItem>;
  readonly currentIndex: number | null;
  /** Space the composer covers at the bottom of the conversation. */
  readonly bottomInset: number;
  /** While dragging: scroll to this fractional position between the messages. */
  readonly onScrub: (fractionalIndex: number) => void;
  /** On release: land on this row. */
  readonly onLand: (rowIndex: number, options: { readonly instant: boolean }) => void;
}) {
  const gt = useGT();
  const trackRef = useRef<HTMLDivElement>(null);
  const scrubRef = useRef<Scrub | null>(null);
  const [active, setActive] = useState<{ index: number; dragging: boolean } | null>(null);
  const { items } = props;
  if (items.length < SCRUBBER_MIN_MESSAGES) return null;

  const fractionAt = (clientY: number) => {
    const rect = trackRef.current?.getBoundingClientRect();
    return scrubberFractionalIndex({
      pointerY: clientY,
      railTop: rect?.top ?? 0,
      railHeight: rect?.height ?? 0,
      count: items.length,
    });
  };
  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!event.isPrimary || event.button !== 0) return;
    event.preventDefault();
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // Synthetic pointers have nothing to capture; moves still reach the rail.
    }
    scrubRef.current = { pointerId: event.pointerId, startY: event.clientY, dragging: false };
    setActive({
      index: nearestScrubberIndex(fractionAt(event.clientY), items.length),
      dragging: false,
    });
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const scrub = scrubRef.current;
    if (!scrub || scrub.pointerId !== event.pointerId) return;
    if (!scrub.dragging && Math.abs(event.clientY - scrub.startY) <= SCRUBBER_DRAG_THRESHOLD_PX) {
      return;
    }
    scrub.dragging = true;
    const fractional = fractionAt(event.clientY);
    props.onScrub(fractional);
    setActive({ index: nearestScrubberIndex(fractional, items.length), dragging: true });
  };
  const finish = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const scrub = scrubRef.current;
    if (!scrub || scrub.pointerId !== event.pointerId) return;
    scrubRef.current = null;
    setActive(null);
    if (cancelled) return;
    const item = items[nearestScrubberIndex(fractionAt(event.clientY), items.length)];
    // A drag is already beside its landing spot; a tap travels there.
    if (item) props.onLand(item.rowIndex, { instant: scrub.dragging });
  };

  const activeItem =
    active === null ? null : resolveTimelineMinimapPreview(items[active.index] ?? null);
  const highlighted = active?.index ?? props.currentIndex;
  return (
    <div
      data-testid="touch-message-scrubber"
      role="group"
      aria-label={gt("Message scrubber")}
      className="absolute top-2 right-0 z-40 w-5 touch-none select-none [-webkit-touch-callout:none]"
      style={{ bottom: props.bottomInset + 8 }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={(event) => finish(event, false)}
      onPointerCancel={(event) => finish(event, true)}
    >
      <div ref={trackRef} className="absolute inset-x-0 top-3 bottom-3">
        <span
          aria-hidden
          className={cn(
            "absolute inset-y-0 right-1 w-0.5 rounded-full bg-border transition-opacity",
            active === null ? "opacity-60" : "opacity-100",
          )}
        />
        {items.map((item, index) => (
          <span
            key={item.id}
            aria-hidden
            data-scrubber-tick={index}
            className={cn(
              "absolute right-0.5 h-0.5 -translate-y-1/2 rounded-full",
              index === highlighted ? "w-3 bg-foreground" : "w-2 bg-muted-foreground/60",
            )}
            style={{ top: `${scrubberTickTopPercent(index, items.length)}%` }}
          />
        ))}
        {active !== null && activeItem?.userText ? (
          <span
            aria-hidden
            className="pointer-events-none absolute right-7 w-56 -translate-y-1/2 rounded-lg border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md line-clamp-2"
            style={{ top: `${scrubberTickTopPercent(active.index, items.length)}%` }}
          >
            {activeItem.userText}
          </span>
        ) : null}
      </div>
    </div>
  );
}
