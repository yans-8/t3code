import { describe, expect, it, vi } from "vite-plus/test";

import { connectionFloatingStatus } from "./floating-working-status";

const input = {
  environmentLabel: "Laptop",
  connectionError: null,
  onReconnect: vi.fn(),
};

describe("connection status after Stop", () => {
  it("keeps the request visible offline and preserves the reconnect action", () => {
    const status = connectionFloatingStatus({
      ...input,
      connectionState: "offline",
      lastStop: "stopping",
    });
    expect(status).toEqual({
      kind: "connection",
      label: "Stop requested · You are offline",
      onPress: input.onReconnect,
    });
  });

  it("keeps a timed-out stop visible through retry without offering force stop", () => {
    expect(
      connectionFloatingStatus({
        ...input,
        connectionState: "reconnecting",
        lastStop: "unresponsive",
      }),
    ).toEqual({
      kind: "stop",
      unresponsive: true,
      label: "Stop unanswered · Reconnecting…",
      action: null,
    });
  });

  it("returns control to the live run after reconnect and stays quiet on an ordinary retry", () => {
    expect(
      connectionFloatingStatus({
        ...input,
        connectionState: "connected",
        lastStop: "unresponsive",
      }),
    ).toBeNull();
    expect(connectionFloatingStatus({ ...input, connectionState: "reconnecting" })).toBeNull();
  });
});
