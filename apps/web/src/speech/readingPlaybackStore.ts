import { create } from "zustand";

/** The person stopped the reading, or another reading took its place. */
type ReadingStopReason = "stopped" | "replaced";

interface Reading {
  readonly key: string;
  readonly setPaused?: ((paused: boolean) => void) | undefined;
  readonly paused?: boolean;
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
): () => void {
  const previous = useReadingStore.getState().reading;
  const reading: Reading = { key, stop: (reason) => stop(reason), setPaused };
  useReadingStore.setState({ reading });
  previous?.stop("replaced");
  return () => {
    if (useReadingStore.getState().reading?.stop === reading.stop)
      useReadingStore.setState({ reading: null });
  };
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
