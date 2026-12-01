import { describe, expect, it } from "vite-plus/test";

import { distinguishHost, formatEnvironmentRowAccessibilityLabel } from "./environmentStatusText";

describe("formatEnvironmentRowAccessibilityLabel", () => {
  it("speaks the action and connection state for healthy or offline environments", () => {
    expect(
      formatEnvironmentRowAccessibilityLabel({
        toggleLabel: "Manage Yan's M4",
        statusLabel: "Connected",
      }),
    ).toBe("Manage Yan's M4, Connected");

    expect(
      formatEnvironmentRowAccessibilityLabel({
        toggleLabel: "Expand details for Yan's M5",
        statusLabel: "Off",
      }),
    ).toBe("Expand details for Yan's M5, Off");
  });

  it("prefers the diagnosis headline and retry attempt over generic status and appends freeze notices", () => {
    expect(
      formatEnvironmentRowAccessibilityLabel({
        toggleLabel: "Manage Yan's M4",
        diagnosisHeadline: "Host unreachable",
        retryLabel: "Retrying · attempt 2",
        statusLabel: "Reconnecting",
        freezeTitle: "Host stalled",
      }),
    ).toBe("Manage Yan's M4, Host unreachable, Retrying · attempt 2, Host stalled");
  });
});

describe("saved environment names", () => {
  const first = {
    environmentId: "first",
    environmentLabel: "Mac",
    isRelayManaged: false,
    displayUrl: "http://localhost:1001/",
  };
  const second = { ...first, environmentId: "second", displayUrl: "http://localhost:1002/" };

  it("keeps unique names short and distinguishes equal names by endpoint", () => {
    expect(distinguishHost(first, [first])).toBe("Mac");
    expect(distinguishHost(first, [first, second])).toBe("Mac · http://localhost:1001/");
    expect(distinguishHost(second, [first, second])).toBe("Mac · http://localhost:1002/");
  });

  it("distinguishes equal endpoints and relay-only hosts without exposing a hidden route", () => {
    const relay = { ...first, isRelayManaged: true };
    const otherRelay = { ...second, isRelayManaged: true };
    expect(distinguishHost(otherRelay, [relay, otherRelay])).toBe("Mac (2/2)");
    const duplicate = { ...first, environmentId: "third" };
    expect(distinguishHost(first, [first, duplicate])).toBe("Mac (1/2)");
  });
});
