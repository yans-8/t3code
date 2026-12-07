import * as Context from "effect/Context";

// Upstream callers and tests retain the checkpoint contract; Yan's desktop host opts out.
// Existing checkpoints remain readable and restorable.
export const GitCheckpointsEnabled = Context.Reference<boolean>(
  "t3/orchestration-v2/GitCheckpointsEnabled",
  { defaultValue: () => true },
);
