import {
  useEffect,
  useRef,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";

import { useStableCallback } from "../hooks/useStableCallback";
import {
  LONG_PRESS_MOVE_TOLERANCE_PX,
  LONG_PRESS_MS,
  movedBeyond,
  type GesturePoint,
} from "./touchGestures.logic";

export interface LongPress extends GesturePoint {
  /** Where the press started, for finding what was pressed. */
  readonly target: EventTarget | null;
}

interface PendingPress {
  readonly pointerId: number;
  readonly start: GesturePoint;
  readonly target: EventTarget | null;
  timer: ReturnType<typeof setTimeout> | null;
  fired: boolean;
}

/**
 * A still press held for 450ms. The click that ends a long-press is swallowed, so it neither
 * navigates nor activates what sat under the finger, and so is a `contextmenu` the browser
 * raises for the same press. Moving more than 10px is a scroll and cancels it.
 */
export function useLongPress(options: {
  readonly enabled: boolean;
  readonly onLongPress: (press: LongPress) => void;
  /** Checked on pointerdown; false leaves the press to the browser. */
  readonly shouldStart?: (event: ReactPointerEvent) => boolean;
}) {
  const pressRef = useRef<PendingPress | null>(null);
  const swallowClickRef = useRef(false);
  const fireLongPress = useStableCallback(options.onLongPress);

  const clearTimer = () => {
    const press = pressRef.current;
    if (press?.timer != null) clearTimeout(press.timer);
    if (press) press.timer = null;
  };
  const cancel = () => {
    clearTimer();
    pressRef.current = null;
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- clears a pending long-press timer on unmount
  useEffect(
    () => () => {
      const press = pressRef.current;
      if (press?.timer != null) clearTimeout(press.timer);
      pressRef.current = null;
    },
    [],
  );

  const onPointerDown = (event: ReactPointerEvent) => {
    // A fresh press always starts clean, even when an earlier long-press never got its click.
    swallowClickRef.current = false;
    cancel();
    if (!options.enabled || !event.isPrimary || event.button !== 0) return;
    if (options.shouldStart && !options.shouldStart(event)) return;
    const press: PendingPress = {
      pointerId: event.pointerId,
      start: { x: event.clientX, y: event.clientY },
      target: event.target,
      timer: null,
      fired: false,
    };
    press.timer = setTimeout(() => {
      if (pressRef.current !== press) return;
      press.timer = null;
      press.fired = true;
      swallowClickRef.current = true;
      fireLongPress({ ...press.start, target: press.target });
    }, LONG_PRESS_MS);
    pressRef.current = press;
  };
  const onPointerMove = (event: ReactPointerEvent) => {
    const press = pressRef.current;
    if (!press || press.fired || event.pointerId !== press.pointerId) return;
    if (
      movedBeyond(press.start, { x: event.clientX, y: event.clientY }, LONG_PRESS_MOVE_TOLERANCE_PX)
    ) {
      cancel();
    }
  };
  const onPointerEnd = (event: ReactPointerEvent) => {
    const press = pressRef.current;
    if (!press || event.pointerId !== press.pointerId) return;
    cancel();
  };
  const onClickCapture = (event: ReactMouseEvent) => {
    if (!swallowClickRef.current) return;
    swallowClickRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  };
  const onContextMenuCapture = (event: ReactMouseEvent) => {
    if (!options.enabled) return;
    const press = pressRef.current;
    if (press?.fired || swallowClickRef.current) {
      // The long-press already opened its menu; this is the browser's own for the same press.
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    // The browser's menu came first: let it open, and keep the timer from opening a second.
    if (press) {
      cancel();
      swallowClickRef.current = true;
    }
  };

  return {
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp: onPointerEnd,
      onPointerCancel: onPointerEnd,
      onClickCapture,
      onContextMenuCapture,
    },
    /** Drops a pending press, e.g. once a swipe takes over. */
    cancel,
    /** Swallows the click that ends the current press (a swipe's release, say). */
    swallowNextClick: () => {
      swallowClickRef.current = true;
    },
  };
}
