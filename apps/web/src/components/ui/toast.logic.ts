import type { ScopedThreadRef, ThreadId } from "@t3tools/contracts";

/** Base UI updates omit undefined; clear actions with defined actionProps and empty children, treated as
 * invisible. */
export function hasVisibleToastAction(actionProps: unknown): boolean {
  if (actionProps == null || typeof actionProps !== "object") {
    return false;
  }
  if (!("children" in actionProps)) {
    return false;
  }
  const children = actionProps.children;
  return children != null && children !== false && children !== "";
}

export function shouldHideCollapsedToastContent(
  visibleToastIndex: number,
  visibleToastCount: number,
): boolean {
  if (visibleToastCount <= 1) return false;
  return visibleToastIndex > 0;
}

type ToastWithHeight = {
  height?: number | null | undefined;
};

type ToastWithTransitionStatus = {
  transitionStatus?: "starting" | "ending" | undefined;
};

type ToastWithLayoutProps = ToastWithHeight & ToastWithTransitionStatus;

type VisibleToastLayoutItem<TToast extends object> = {
  toast: TToast;
  visibleIndex: number;
  offsetY: number;
};

export function buildVisibleToastLayout<TToast extends object>(
  visibleToasts: readonly (TToast & ToastWithLayoutProps)[],
): {
  frontmostHeight: number;
  items: VisibleToastLayoutItem<TToast & ToastWithLayoutProps>[];
} {
  let fullIndex = 0;
  let fullOffsetY = 0;
  let liveIndex = 0;
  let liveOffsetY = 0;

  const items: VisibleToastLayoutItem<TToast & ToastWithLayoutProps>[] = visibleToasts.map(
    (toast) => {
      const height = normalizeToastHeight(toast.height);

      if (toast.transitionStatus === "ending") {
        const item = {
          toast,
          visibleIndex: fullIndex,
          offsetY: fullOffsetY,
        };
        fullOffsetY += height;
        fullIndex += 1;
        return item;
      }

      const item = {
        toast,
        visibleIndex: liveIndex,
        offsetY: liveOffsetY,
      };

      fullOffsetY += height;
      fullIndex += 1;
      liveOffsetY += height;
      liveIndex += 1;
      return item;
    },
  );

  const frontmostLiveToast = visibleToasts.find((toast) => toast.transitionStatus !== "ending");

  return {
    frontmostHeight: normalizeToastHeight(frontmostLiveToast?.height),
    items,
  };
}

function normalizeToastHeight(height: number | null | undefined): number {
  return typeof height === "number" && Number.isFinite(height) && height > 0 ? height : 0;
}

export function shouldRenderThreadScopedToast(
  data:
    | {
        threadRef?: ScopedThreadRef | null;
        threadId?: ThreadId | null;
      }
    | undefined,
  activeThreadRef: ScopedThreadRef | null,
): boolean {
  if (data?.threadRef) {
    return (
      activeThreadRef !== null &&
      data.threadRef.environmentId === activeThreadRef.environmentId &&
      data.threadRef.threadId === activeThreadRef.threadId
    );
  }

  const toastThreadId = data?.threadId;
  if (!toastThreadId) {
    return true;
  }

  return activeThreadRef?.threadId === toastThreadId;
}

// Horizontal wheel travel, in CSS pixels, that dismisses the toast under the pointer.
const TOAST_SWIPE_DISMISS_DISTANCE = 60;
// Travel before the gesture picks an axis; the first trackpad events are often diagonal.
const TOAST_SWIPE_AXIS_LOCK_DISTANCE = 8;
// A pause this long between wheel events ends the gesture, momentum included.
const TOAST_SWIPE_GESTURE_GAP_MS = 200;
const WHEEL_LINE_HEIGHT_PX = 16;
// WheelEvent.DOM_DELTA_PIXEL, spelled out so this runs outside a browser.
const DOM_DELTA_PIXEL = 0;

export type ToastSwipeGesture = {
  readonly lastAt: number;
  readonly sumX: number;
  readonly sumY: number;
  /** Vertical, modified, or already dismissed a toast: the rest of the gesture does nothing. */
  readonly done: boolean;
};

type ToastSwipeWheelEvent = Pick<
  WheelEvent,
  "timeStamp" | "deltaX" | "deltaY" | "deltaMode" | "ctrlKey" | "shiftKey"
>;

/**
 * A two-finger horizontal swipe over a toast dismisses it, in either direction because the
 * scroll direction setting flips the sign. One gesture dismisses at most one toast, so its
 * momentum cannot also clear the toast that slides in underneath.
 */
export function advanceToastSwipeGesture(
  previous: ToastSwipeGesture | null,
  event: ToastSwipeWheelEvent,
): { gesture: ToastSwipeGesture; dismiss: boolean } {
  const continues =
    previous !== null && event.timeStamp - previous.lastAt <= TOAST_SWIPE_GESTURE_GAP_MS;
  const scale = event.deltaMode === DOM_DELTA_PIXEL ? 1 : WHEEL_LINE_HEIGHT_PX;
  const sumX = (continues ? previous.sumX : 0) + event.deltaX * scale;
  const sumY = (continues ? previous.sumY : 0) + event.deltaY * scale;
  const travelX = Math.abs(sumX);
  const travelY = Math.abs(sumY);
  const vertical = travelX + travelY >= TOAST_SWIPE_AXIS_LOCK_DISTANCE && travelX <= 2 * travelY;
  const done = (continues && previous.done) || event.ctrlKey || event.shiftKey || vertical;
  const dismiss = !done && travelX >= TOAST_SWIPE_DISMISS_DISTANCE;
  return {
    gesture: { lastAt: event.timeStamp, sumX, sumY, done: done || dismiss },
    dismiss,
  };
}
