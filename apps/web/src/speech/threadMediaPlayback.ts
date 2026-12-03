import type { ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";

const useMediaStore = create<{
  readonly playing: ReadonlyMap<HTMLMediaElement, ScopedThreadRef>;
}>(() => ({ playing: new Map() }));

export function setThreadMediaPlaying(element: HTMLMediaElement, thread: ScopedThreadRef | null) {
  const { playing } = useMediaStore.getState();
  if (thread === null && !playing.has(element)) return;
  const next = new Map(playing);
  if (thread === null) next.delete(element);
  else next.set(element, thread);
  useMediaStore.setState({ playing: next });
}

export function usePlayingMediaThreads() {
  return useMediaStore((state) => state.playing);
}

export function useHasPlayingMediaThread(matches: (thread: ScopedThreadRef) => boolean) {
  return useMediaStore((state) => {
    for (const thread of state.playing.values()) {
      if (matches(thread)) return true;
    }
    return false;
  });
}
