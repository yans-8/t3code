import { useEffect, useState, useSyncExternalStore } from "react";
import { useMediaQuery } from "./useMediaQuery";

const REVEAL_INTERVAL_MS = 32;
const MAX_BUFFER_FRAMES = 5;

/** Reveal at word boundaries; large bursts use a larger budget so fast models stay fast. */
export function nextStreamingText(shown: string, target: string, framesLeft: number): string {
  if (!target.startsWith(shown)) return target;
  const pending = target.slice(shown.length);
  const budget = Math.max(8, Math.ceil(pending.length / Math.max(1, framesLeft)));
  if (pending.length <= budget) return target;
  const boundary = /\s+/.exec(pending.slice(budget));
  if (!boundary || boundary.index > 16) {
    // Long unbroken strings (URLs, code, CJK) must not wait for whitespace.
    const end = budget + (/[\uD800-\uDBFF]/.test(pending[budget - 1] ?? "") ? 1 : 0);
    return shown + pending.slice(0, end);
  }
  return shown + pending.slice(0, budget + boundary.index + boundary[0].length);
}

export function createStreamingDisplay(initial: string) {
  let shown = initial;
  let target = initial;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();
  let framesLeft = MAX_BUFFER_FRAMES;
  function publish(next: string) {
    if (shown === next) return;
    shown = next;
    for (const listener of listeners) listener();
  }
  function cancel() {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
    framesLeft = MAX_BUFFER_FRAMES;
  }
  function schedule() {
    if (timer !== undefined || shown === target || listeners.size === 0) return;
    timer = setTimeout(() => {
      timer = undefined;
      publish(nextStreamingText(shown, target, framesLeft--));
      if (shown === target) framesLeft = MAX_BUFFER_FRAMES;
      schedule();
    }, REVEAL_INTERVAL_MS);
  }
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      schedule();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) cancel();
      };
    },
    getSnapshot: () => shown,
    update(text: string, streaming: boolean) {
      target = text;
      if (!streaming || !target.startsWith(shown)) {
        cancel();
        publish(target);
      } else {
        if (shown.length === 0) publish(nextStreamingText(shown, target, framesLeft--));
        if (shown === target) framesLeft = MAX_BUFFER_FRAMES;
        schedule();
      }
    },
  };
}

/** Presentation only. On completion or correction show the authoritative text synchronously. */
export function useStreamingDisplayText(text: string, streaming: boolean): string {
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const smooth = streaming && !reducedMotion;
  const [store] = useState(() => createStreamingDisplay(text));
  const shown = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Synchronizes the display-only clock with the authoritative stream. The clock sleeps when caught up.
  useEffect(() => store.update(text, smooth), [store, text, smooth]);
  return smooth && text.startsWith(shown) ? shown : text;
}
