import type { ScopedThreadRef } from "@t3tools/contracts";
import { useGT } from "gt-react";
import {
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type UIEvent,
  useEffect,
  useRef,
  useState,
} from "react";

import { cn } from "~/lib/utils";
import { useQuietThreadShell } from "../../state/entities";
import { Sheet, SheetPopup, SheetTitle } from "../ui/sheet";
import { SessionLane } from "./SessionLane";
import {
  isPageMounted,
  type LanePagerPosition,
  pageIndexFromScroll,
  pullCommits,
  resolvePagerIndex,
} from "./sessionMode.logic";

/** Movement before a pull takes the pointer from the buttons under it. */
const PULL_SLOP_PX = 8;
/** More dots than this stop fitting a phone's width; the label still counts. */
const MAX_PAGER_DOTS = 9;

export interface PagedLane {
  readonly key: string;
  readonly ref: ScopedThreadRef;
}

type PullHandlers = Pick<
  React.HTMLAttributes<HTMLElement>,
  "onPointerDown" | "onPointerMove" | "onPointerUp" | "onPointerCancel" | "onClickCapture"
>;

/**
 * A vertical pull on an element: past the threshold in `direction` on release, `onCommit` runs.
 * With `follow`, `offset` tracks the finger in that direction, for a sheet that moves with it.
 * A pull that moved swallows the click that ends it, so the buttons under it don't fire.
 */
export function useVerticalPull(direction: "down" | "up", follow: boolean, onCommit: () => void) {
  const start = useRef<{ readonly y: number; moved: boolean } | null>(null);
  const suppressClick = useRef(false);
  const [offset, setOffset] = useState(0);
  const end = (event: ReactPointerEvent<HTMLElement>, cancelled: boolean) => {
    const pull = start.current;
    start.current = null;
    if (pull === null) return;
    suppressClick.current = pull.moved;
    const deltaY = event.clientY - pull.y;
    if (!cancelled && pullCommits(deltaY, direction)) {
      onCommit();
      return;
    }
    if (follow) setOffset(0);
  };
  const handlers: PullHandlers = {
    onPointerDown: (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      start.current = { y: event.clientY, moved: false };
      suppressClick.current = false;
    },
    onPointerMove: (event) => {
      const pull = start.current;
      if (pull === null) return;
      const deltaY = event.clientY - pull.y;
      const toward = direction === "down" ? deltaY : -deltaY;
      if (!pull.moved && Math.abs(deltaY) >= PULL_SLOP_PX) {
        pull.moved = true;
        event.currentTarget.setPointerCapture(event.pointerId);
      }
      if (follow && pull.moved) setOffset(toward > 0 ? deltaY : 0);
    },
    onPointerUp: (event) => end(event, false),
    onPointerCancel: (event) => end(event, true),
    onClickCapture: (event) => {
      if (!suppressClick.current) return;
      suppressClick.current = false;
      event.preventDefault();
      event.stopPropagation();
    },
  };
  return { offset, resetOffset: () => setOffset(0), handlers };
}

/**
 * The phone's lanes: one per screen, paged with native scroll snapping. Only the lane shown and
 * its neighbors render their chat. When the shown lane closes, the pager lands on its neighbor.
 */
export function SessionLanePager(props: {
  readonly lanes: ReadonlyArray<PagedLane>;
  readonly initialLaneKey?: string | undefined;
  readonly onDone: (ref: ScopedThreadRef) => void;
  readonly empty: ReactNode;
  /** The pager strip is part of the pull-down zone that opens the plate. */
  readonly pullHandlers: PullHandlers;
}) {
  const { lanes } = props;
  const gt = useGT();
  const [position, setPosition] = useState<LanePagerPosition>({
    key: props.initialLaneKey ?? null,
    index: 0,
  });
  const keys = lanes.map((lane) => lane.key);
  const current = resolvePagerIndex(keys, position);
  const currentLane = lanes[current] ?? null;
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null);

  const onScroll = (event: UIEvent<HTMLDivElement>) => {
    const node = event.currentTarget;
    const index = pageIndexFromScroll(node.scrollLeft, node.clientWidth, keys.length);
    const key = keys[index] ?? null;
    if (key !== position.key || index !== position.index) setPosition({ key, index });
  };

  const showPage = (index: number, behavior: ScrollBehavior) => {
    scroller?.children[index]?.scrollIntoView({ behavior, block: "nearest", inline: "start" });
  };

  // The shown lane closed and a neighbor took its place: follow the neighbor from now on.
  const shownKey = keys[current] ?? null;
  if (position.key !== null && shownKey !== null && !keys.includes(position.key)) {
    setPosition({ key: shownKey, index: current });
  }
  const laneCount = keys.length;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- lanes open and close under the pager; the scroll position, which lives in the DOM, follows the shown lane to its new place
  useEffect(() => {
    if (scroller === null) return;
    const shown = pageIndexFromScroll(scroller.scrollLeft, scroller.clientWidth, laneCount);
    if (shown !== current) {
      scroller.children[current]?.scrollIntoView({ block: "nearest", inline: "start" });
    }
  }, [scroller, current, laneCount]);

  if (lanes.length === 0) return props.empty;
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        {...props.pullHandlers}
        className="flex h-11 shrink-0 touch-none items-center gap-2 border-b ps-1 pe-3"
      >
        {lanes.length > 1 && lanes.length <= MAX_PAGER_DOTS ? (
          <div className="flex shrink-0 items-center">
            {lanes.map((lane, index) => (
              <button
                key={lane.key}
                type="button"
                aria-label={gt("Lane {number}", { number: index + 1 })}
                aria-current={index === current ? "true" : undefined}
                onClick={() => showPage(index, "smooth")}
                className="flex h-11 w-6 items-center justify-center focus-visible:outline-2 focus-visible:outline-ring"
              >
                <span
                  aria-hidden
                  className={cn(
                    "size-1.5 rounded-full",
                    index === current ? "bg-foreground" : "bg-muted-foreground/40",
                  )}
                />
              </button>
            ))}
          </div>
        ) : null}
        {currentLane ? (
          <PagerLabel
            threadRef={currentLane.ref}
            number={current + 1}
            count={lanes.length}
            className={lanes.length > 1 && lanes.length <= MAX_PAGER_DOTS ? undefined : "ps-2"}
          />
        ) : null}
      </div>
      <div
        ref={setScroller}
        onScroll={onScroll}
        className="flex min-h-0 flex-1 snap-x snap-mandatory overflow-x-auto overflow-y-hidden overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {lanes.map((lane, index) =>
          isPageMounted(index, current) ? (
            <SessionLane
              key={lane.key}
              threadRef={lane.ref}
              onDone={() => props.onDone(lane.ref)}
              className="h-full w-full shrink-0 snap-start snap-always"
            />
          ) : (
            <LanePlaceholder key={lane.key} threadRef={lane.ref} />
          ),
        )}
      </div>
    </div>
  );
}

function PagerLabel(props: {
  readonly threadRef: ScopedThreadRef;
  readonly number: number;
  readonly count: number;
  readonly className: string | undefined;
}) {
  const gt = useGT();
  const shell = useQuietThreadShell(props.threadRef);
  const title = shell?.title ?? gt("Loading the thread…");
  return (
    <p
      aria-live="polite"
      className={cn("min-w-0 flex-1 truncate text-muted-foreground text-xs", props.className)}
    >
      {gt("Lane {number} of {count} · {title}", {
        number: props.number,
        count: props.count,
        title,
      })}
    </p>
  );
}

/** A lane two or more swipes away: its page holds its place without rendering its chat. */
function LanePlaceholder(props: { readonly threadRef: ScopedThreadRef }) {
  const shell = useQuietThreadShell(props.threadRef);
  return (
    <section
      aria-hidden
      className="flex h-full w-full shrink-0 snap-start snap-always flex-col px-3 py-3"
    >
      <h2 className="truncate text-xs font-medium">{shell?.title}</h2>
    </section>
  );
}

/**
 * The plate on a phone: a sheet that comes down over the lanes. Tap outside, Esc, or pull its
 * handle up to put it away.
 */
export function SessionPlateSheet(props: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly toolbar: ReactNode;
  readonly children: ReactNode;
}) {
  const gt = useGT();
  const pull = useVerticalPull("up", true, () => props.onOpenChange(false));
  // A sheet dismissed by a pull leaves where the finger let go; the next one opens in place.
  const [shownOpen, setShownOpen] = useState(props.open);
  if (shownOpen !== props.open) {
    setShownOpen(props.open);
    if (props.open) pull.resetOffset();
  }
  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetPopup
        side="top"
        showCloseButton={false}
        className="h-[85dvh]"
        style={
          pull.offset === 0 ? undefined : { translate: `0 ${pull.offset}px`, transition: "none" }
        }
      >
        <div className="flex min-h-0 flex-1 flex-col pt-safe">
          <SheetTitle className="sr-only">{gt("Plate")}</SheetTitle>
          {props.toolbar}
          <div className="flex min-h-0 flex-1 flex-col">{props.children}</div>
        </div>
        <button
          type="button"
          aria-label={gt("Close the plate")}
          onClick={() => props.onOpenChange(false)}
          {...pull.handlers}
          className="flex h-8 shrink-0 touch-none items-center justify-center border-t focus-visible:outline-2 focus-visible:outline-ring"
        >
          <span aria-hidden className="h-1 w-10 rounded-full bg-muted-foreground/40" />
        </button>
      </SheetPopup>
    </Sheet>
  );
}
