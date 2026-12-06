import { ORCHESTRATION_V2_WS_METHODS, WS_METHODS } from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

import {
  acknowledgeRpcRequest,
  subscribeSlowRpcAckRequests,
  trackRpcRequestSent,
} from "./requestLatencyState";

it("only warns about the ordinary request while a continuation saves", () => {
  vi.useFakeTimers();
  const listener = vi.fn();
  const unsubscribe = subscribeSlowRpcAckRequests(listener);
  try {
    trackRpcRequestSent("continue", ORCHESTRATION_V2_WS_METHODS.continueThread);
    trackRpcRequestSent("other", WS_METHODS.assetsCreateUrl);
    vi.advanceTimersByTime(15_000);
    expect(listener).toHaveBeenCalledExactlyOnceWith([
      expect.objectContaining({ requestId: "other", thresholdMs: 15_000 }),
    ]);
    acknowledgeRpcRequest("other");
    expect(listener).toHaveBeenLastCalledWith([]);
  } finally {
    unsubscribe();
    acknowledgeRpcRequest("other");
    acknowledgeRpcRequest("continue");
    vi.useRealTimers();
  }
});
