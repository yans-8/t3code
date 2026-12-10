import { EnvironmentId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { resolveThreadsTitleSubtitle } from "./threads-title-subtitle";

const m4 = {
  environmentId: EnvironmentId.make("m4"),
  label: "Yan's M4",
  connectionState: "connected",
};
const m5 = {
  environmentId: EnvironmentId.make("m5"),
  label: "Yan's M5",
  connectionState: "disconnected",
};

describe("resolveThreadsTitleSubtitle", () => {
  it("names the connected environment and the running count", () => {
    expect(
      resolveThreadsTitleSubtitle({
        environments: [m4, m5],
        selectedEnvironmentId: null,
        runningCount: 3,
        connectionStatusLabel: null,
      }),
    ).toEqual({ connected: true, text: "Yan's M4 · 3 running" });
  });

  it("drops the count when nothing runs", () => {
    expect(
      resolveThreadsTitleSubtitle({
        environments: [m4],
        selectedEnvironmentId: null,
        runningCount: 0,
        connectionStatusLabel: null,
      }),
    ).toEqual({ connected: true, text: "Yan's M4" });
  });

  it("shows the connection problem instead of a name, without the green dot", () => {
    expect(
      resolveThreadsTitleSubtitle({
        environments: [m4],
        selectedEnvironmentId: null,
        runningCount: 1,
        connectionStatusLabel: "Reconnecting",
      }),
    ).toEqual({ connected: false, text: "Reconnecting · 1 running" });
  });

  it("follows the environment filter", () => {
    expect(
      resolveThreadsTitleSubtitle({
        environments: [m4, m5],
        selectedEnvironmentId: m5.environmentId,
        runningCount: 0,
        connectionStatusLabel: null,
      }),
    ).toBeNull();
  });
});
