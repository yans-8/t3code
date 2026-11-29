import { useRef } from "react";

/** Resize adjacent panels without rerendering the chats on every pointer move. */
export function SessionResizeHandle(props: {
  readonly label: string;
  readonly minBefore: number;
  readonly minAfter: number;
  readonly horizontal?: boolean;
}) {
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
  return (
    <div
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
      onPointerUp={() => {
        drag.current = null;
      }}
      onPointerCancel={() => {
        drag.current = null;
      }}
      onLostPointerCapture={() => {
        drag.current = null;
      }}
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
      }}
    />
  );
}
