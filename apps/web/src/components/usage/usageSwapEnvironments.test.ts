import type { EnvironmentId } from "@t3tools/contracts";
import { SONAM_CODEX_ACCOUNT } from "@t3tools/shared/usageLimits";
import { describe, expect, it } from "vite-plus/test";

import { swapAccountEnvironments } from "./usageSwapEnvironments";

const env = (label: string, instanceIds: readonly string[]) => ({
  entry: { target: { label } },
  serverConfig: { providers: instanceIds.map((instanceId) => ({ instanceId })) },
});
const id = (value: string) => value as EnvironmentId;

describe("swapAccountEnvironments", () => {
  it("keeps the plain label when one environment has Sonam's Codex", () => {
    const result = swapAccountEnvironments(
      new Map([
        [id("m4"), env("M4", ["codex", SONAM_CODEX_ACCOUNT])],
        [id("m5"), env("M5", ["codex"])],
      ]),
    );
    expect(result).toEqual([{ environmentId: "m4", label: null }]);
  });

  it("labels each button with its environment when several qualify", () => {
    const result = swapAccountEnvironments(
      new Map([
        [id("m4"), env("M4", ["codex", SONAM_CODEX_ACCOUNT])],
        [id("m5"), env("M5", [SONAM_CODEX_ACCOUNT])],
      ]),
    );
    expect(result).toEqual([
      { environmentId: "m4", label: "M4" },
      { environmentId: "m5", label: "M5" },
    ]);
  });

  it("returns nothing when no environment has Sonam's Codex or config", () => {
    const result = swapAccountEnvironments(
      new Map<
        EnvironmentId,
        Parameters<typeof swapAccountEnvironments>[0] extends ReadonlyMap<EnvironmentId, infer V>
          ? V
          : never
      >([
        [id("m4"), env("M4", ["codex"])],
        [id("m5"), { entry: { target: { label: "M5" } }, serverConfig: null }],
      ]),
    );
    expect(result).toEqual([]);
  });
});
