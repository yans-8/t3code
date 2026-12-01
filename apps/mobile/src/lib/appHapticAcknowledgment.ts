let acknowledge: (() => void) | undefined;

export function installHapticAcknowledgment(handler: () => void): () => void {
  acknowledge = handler;
  return () => {
    if (acknowledge === handler) acknowledge = undefined;
  };
}

export function acknowledgeHaptic(): void {
  acknowledge?.();
}
