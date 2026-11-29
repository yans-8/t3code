const JUMP_HOLD_STEPS: ReadonlyArray<{ readonly fromMs: number; readonly step: number }> = [
  { fromMs: 2000, step: 8 },
  { fromMs: 1000, step: 4 },
  { fromMs: 400, step: 2 },
];

/** How many messages one key-repeat event moves after the key has been held for `heldMs`. */
export function jumpStepForHold(heldMs: number): number {
  for (const { fromMs, step } of JUMP_HOLD_STEPS) {
    if (heldMs >= fromMs) return step;
  }
  return 1;
}

export interface JumpHoldStep {
  readonly steps: number;
  /** Repeats continue from the row the hold last landed on, not the lagging scroll position. */
  readonly continueHold: boolean;
  readonly instant: boolean;
}

export interface JumpHoldTracker {
  readonly press: (input: {
    readonly id: string;
    readonly code: string;
    readonly repeat: boolean;
    readonly now: number;
  }) => JumpHoldStep;
  /** Any key other than the held one, or a modifier, ends the hold. */
  readonly noteKeyDown: (code: string) => void;
  readonly reset: () => void;
}

const MODIFIER_CODES: ReadonlySet<string> = new Set([
  "MetaLeft",
  "MetaRight",
  "AltLeft",
  "AltRight",
  "ShiftLeft",
  "ShiftRight",
  "ControlLeft",
  "ControlRight",
]);

export function createJumpHoldTracker(): JumpHoldTracker {
  let hold: { id: string; code: string; startedAt: number } | null = null;
  return {
    press: ({ id, code, repeat, now }) => {
      if (!repeat || hold === null || hold.id !== id) {
        hold = { id, code, startedAt: now };
        return { steps: 1, continueHold: false, instant: false };
      }
      const steps = jumpStepForHold(now - hold.startedAt);
      return { steps, continueHold: true, instant: steps > 1 };
    },
    noteKeyDown: (code) => {
      if (hold !== null && code !== hold.code && !MODIFIER_CODES.has(code)) hold = null;
    },
    reset: () => {
      hold = null;
    },
  };
}
