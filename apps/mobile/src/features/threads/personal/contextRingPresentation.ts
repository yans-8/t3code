import {
  contextMeterTone,
  shouldSuggestContinue,
} from "@t3tools/client-runtime/personal/context-meter";

export function contextRingPresentation(input: {
  readonly used: number;
  readonly continuing: boolean;
  readonly supported: boolean;
  readonly canReview: boolean;
  readonly stoppingPoint: boolean;
  readonly suggestionThresholdPercent: number;
}) {
  const suggest =
    input.supported &&
    input.canReview &&
    shouldSuggestContinue({
      usedPercent: input.used,
      thresholdPercent: input.suggestionThresholdPercent,
      atStoppingPoint: input.stoppingPoint,
      dismissedAtPercent: null,
    });
  return {
    visible: input.used >= 70 || input.continuing || suggest,
    suggest,
    tone: contextMeterTone(input.used) ?? (suggest ? "warning" : null),
  } as const;
}
