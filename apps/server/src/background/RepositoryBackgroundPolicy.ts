import * as Context from "effect/Context";

// Yan's host uses Git and forge operations on demand, not as background chat housekeeping.
export const AutomaticRepositoryWorkEnabled = Context.Reference<boolean>(
  "t3/background/AutomaticRepositoryWorkEnabled",
  { defaultValue: () => true },
);
