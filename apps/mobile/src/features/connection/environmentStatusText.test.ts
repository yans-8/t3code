import { describe, expect, it } from "vite-plus/test";

import { formatEnvironmentRowAccessibilityLabel } from "./environmentStatusText";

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
