import type { ScopedThreadRef } from "@t3tools/contracts";
import { create } from "zustand";

/** The person stopped the reading, or another reading took its place. */
type ReadingStopReason = "stopped" | "replaced";

interface Reading {
  readonly key: string;
  readonly setPaused?: ((paused: boolean) => void) | undefined;
  readonly paused?: boolean;
  readonly threadRef?: ScopedThreadRef | undefined;
  readonly playing?: boolean;
  readonly stop: (reason: ReadingStopReason) => void;
}

const useReadingStore = create<{ readonly reading: Reading | null }>(() => ({ reading: null }));

/**
 * Makes `key` the one reading that plays, stopping the one before it. Returns a release to call
 * when the reading ends on its own; it does nothing once the reading was stopped or replaced.
 */
export function claimReading(
  key: string,
  stop: (reason: ReadingStopReason) => void,
  setPaused?: (paused: boolean) => void,
  threadRef?: ScopedThreadRef,
) {
  const previous = useReadingStore.getState().reading;
  const reading: Reading = { key, stop: (reason) => stop(reason), setPaused, threadRef };
  useReadingStore.setState({ reading });
  previous?.stop("replaced");
  const release = () => {
    if (useReadingStore.getState().reading?.stop === reading.stop)
      useReadingStore.setState({ reading: null });
  };
  return Object.assign(release, {
    markPlaying: () => {
      const current = useReadingStore.getState().reading;
      if (current?.stop === reading.stop && !current.playing) {
        useReadingStore.setState({ reading: { ...current, playing: true } });
      }
    },
  });
}

/** Stops whatever is being read; false when nothing was. */
export function stopReading(): boolean {
  const { reading } = useReadingStore.getState();
  if (reading === null) return false;
  useReadingStore.setState({ reading: null });
  reading.stop("stopped");
  return true;
}

export function currentReadingKey(): string | null {
  return useReadingStore.getState().reading?.key ?? null;
}

export function usePlayingThread(): ScopedThreadRef | null {
  return useReadingStore(({ reading }) =>
    reading?.playing && !reading.paused ? (reading.threadRef ?? null) : null,
  );
}

export function useHasPlayingReadingThread(matches: (thread: ScopedThreadRef) => boolean) {
  return useReadingStore(({ reading }) =>
    Boolean(reading?.playing && !reading.paused && reading.threadRef && matches(reading.threadRef)),
  );
}

export function useReadingKey(): string | null {
  return useReadingStore((state) => state.reading?.key ?? null);
}

export function useIsReading(key: string | null): boolean {
  return useReadingStore((state) => key !== null && state.reading?.key === key);
}

export function useReadingPause(key: string): boolean | null {
  return useReadingStore(({ reading }) =>
    reading?.key === key && reading.setPaused ? Boolean(reading.paused) : null,
  );
}

export function toggleReadingPause(key: string): void {
  const reading = useReadingStore.getState().reading;
  if (reading?.key !== key || !reading.setPaused) return;
  const paused = !reading.paused;
  useReadingStore.setState({ reading: { ...reading, paused } });
  reading.setPaused(paused);
}
