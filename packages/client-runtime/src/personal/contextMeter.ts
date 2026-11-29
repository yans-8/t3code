/** The context ring beside send, and when a finished thread suggests continuing in a new one. */
/** Whole percent of the context window in use, or null when the provider reports no limit. */
export function contextUsedPercent(
  usage: { readonly usedTokens: number; readonly maxTokens: number | null } | null,
): number | null {
  if (usage === null || usage.maxTokens === null || usage.maxTokens <= 0) return null;
  if (!Number.isFinite(usage.usedTokens)) return null;
  return Math.round(Math.max(0, Math.min(100, (usage.usedTokens / usage.maxTokens) * 100)));
}

export type ContextMeterTone = "warning" | "error" | null;

/** Matches the thread details context row. */
export function contextMeterTone(usedPercent: number): ContextMeterTone {
  if (usedPercent >= 90) return "error";
  if (usedPercent >= 80) return "warning";
  return null;
}

const DISMISS_STEP = 10;

/**
 * The suggestion shows at a natural stopping point once usage reaches the threshold. A dismissal
 * holds until usage climbs into the next ten-point step, so it stays quiet without vanishing.
 */
export function shouldSuggestContinue(input: {
  readonly usedPercent: number | null;
  /** 0 turns the suggestion off. */
  readonly thresholdPercent: number;
  readonly atStoppingPoint: boolean;
  readonly dismissedAtPercent: number | null;
}): boolean {
  const { usedPercent, thresholdPercent } = input;
  if (usedPercent === null || thresholdPercent <= 0 || !input.atStoppingPoint) return false;
  if (usedPercent < thresholdPercent) return false;
  if (input.dismissedAtPercent === null) return true;
  return (
    Math.floor(usedPercent / DISMISS_STEP) > Math.floor(input.dismissedAtPercent / DISMISS_STEP)
  );
}
