import { useLayoutEffect, useRef } from "react";

/** Resize adjacent panels without rerendering the chats on every pointer move. */
export function SessionResizeHandle(props: {
  readonly label: string;
  readonly minBefore: number;
  readonly minAfter: number;
  readonly horizontal?: boolean;
  readonly storageKey?: string | undefined;
}) {
  const handleRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; before: number; after: number } | null>(null);
  const resize = (handle: HTMLElement, beforeWidth: number, afterWidth: number, delta: number) => {
    const before = handle.previousElementSibling as HTMLElement | null;
    const after = handle.nextElementSibling as HTMLElement | null;
    if (!before || !after) return;
    const change = Math.max(
      props.minBefore - beforeWidth,
      Math.min(afterWidth - props.minAfter, delta),
    );
    if (props.horizontal) before.style.maxHeight = "none";
    before.style.flex = `0 0 ${beforeWidth + change}px`;
    after.style.flex = `1 1 ${afterWidth - change}px`;
  };
  const remember = (handle: HTMLElement) => {
    const before = handle.previousElementSibling as HTMLElement | null;
    if (props.storageKey === undefined || before === null) return;
    const size = props.horizontal ? before.offsetHeight : before.offsetWidth;
    try {
      window.localStorage.setItem(props.storageKey, String(size));
    } catch {
      // The resize still works when storage is unavailable.
    }
  };
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- restores the persisted splitter position into measured DOM siblings
  useLayoutEffect(() => {
    const handle = handleRef.current;
    const before = handle?.previousElementSibling as HTMLElement | null;
    const after = handle?.nextElementSibling as HTMLElement | null;
    if (!handle || !before || !after || props.storageKey === undefined) return;
    let stored: number;
    try {
      stored = Number(window.localStorage.getItem(props.storageKey));
    } catch {
      return;
    }
    if (stored <= 0 || !Number.isFinite(stored)) return;
    const beforeSize = props.horizontal ? before.offsetHeight : before.offsetWidth;
    const afterSize = props.horizontal ? after.offsetHeight : after.offsetWidth;
    if (beforeSize + afterSize < props.minBefore + props.minAfter) return;
    const size = Math.max(
      props.minBefore,
      Math.min(stored, beforeSize + afterSize - props.minAfter),
    );
    if (props.horizontal) before.style.maxHeight = "none";
    before.style.flex = `0 0 ${size}px`;
    after.style.flex = `1 1 ${beforeSize + afterSize - size}px`;
    return () => {
      before.style.flex = "";
      before.style.maxHeight = "";
      after.style.flex = "";
    };
  }, [props.horizontal, props.minAfter, props.minBefore, props.storageKey]);
  return (
    <div
      ref={handleRef}
      role="separator"
      aria-label={props.label}
      aria-orientation={props.horizontal ? "horizontal" : "vertical"}
      tabIndex={0}
      className={`relative z-10 shrink-0 touch-none bg-border/50 hover:bg-primary/60 focus-visible:bg-primary focus-visible:outline-none ${props.horizontal ? "h-1 cursor-row-resize" : "w-1 cursor-col-resize"}`}
      onPointerDown={(event) => {
        const before = event.currentTarget.previousElementSibling as HTMLElement | null;
        const after = event.currentTarget.nextElementSibling as HTMLElement | null;
        if (!before || !after || event.button !== 0) return;
        drag.current = {
          x: props.horizontal ? event.clientY : event.clientX,
          before: props.horizontal ? before.offsetHeight : before.offsetWidth,
          after: props.horizontal ? after.offsetHeight : after.offsetWidth,
        };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={(event) => {
        if (drag.current)
          resize(
            event.currentTarget,
            drag.current.before,
            drag.current.after,
            (props.horizontal ? event.clientY : event.clientX) - drag.current.x,
          );
      }}
      onPointerUp={(event) => {
        if (drag.current) remember(event.currentTarget);
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
      onDoubleClick={
        props.horizontal
          ? (event) => {
              const before = event.currentTarget.previousElementSibling as HTMLElement | null;
              const after = event.currentTarget.nextElementSibling as HTMLElement | null;
              if (!before || !after) return;
              before.style.flex = "";
              before.style.maxHeight = "";
              after.style.flex = "";
              if (props.storageKey === undefined) return;
              try {
                window.localStorage.removeItem(props.storageKey);
              } catch {
                // The current layout still resets when storage is unavailable.
              }
            }
          : undefined
      }
      onKeyDown={(event) => {
        const negative = props.horizontal ? "ArrowUp" : "ArrowLeft";
        const positive = props.horizontal ? "ArrowDown" : "ArrowRight";
        if (event.key !== negative && event.key !== positive) return;
        const before = event.currentTarget.previousElementSibling as HTMLElement | null;
        const after = event.currentTarget.nextElementSibling as HTMLElement | null;
        if (!before || !after) return;
        event.preventDefault();
        resize(
          event.currentTarget,
          props.horizontal ? before.offsetHeight : before.offsetWidth,
          props.horizontal ? after.offsetHeight : after.offsetWidth,
          event.key === negative ? -20 : 20,
        );
        remember(event.currentTarget);
      }}
    />
  );
}
