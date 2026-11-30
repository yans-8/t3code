import { EnvironmentId, ProviderInstanceId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

const { command, alert, registry, updateSettings } = vi.hoisted(() => ({
  command: vi.fn(),
  alert: vi.fn(),
  registry: {},
  updateSettings: {},
}));

vi.mock("@t3tools/client-runtime/state/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/state/runtime")>()),
  runAtomCommand: command,
}));
vi.mock("gt-react-native", () => ({ msg: (message: string) => message }));
vi.mock("../../../components/ui/Dialog", () => ({ alert }));
vi.mock("../../../i18n/messages", () => ({ m: (message: string) => message }));
vi.mock("../../../state/atom-registry", () => ({ appAtomRegistry: registry }));
vi.mock("../../../state/server", () => ({ serverEnvironment: { updateSettings } }));

import { renameModelPreset } from "./renameModelPreset";

describe("model preset rename", () => {
  const environmentId = EnvironmentId.make("preset-host");
  const preset = {
    id: "original",
    name: "Quick",
    modelSelection: { instanceId: ProviderInstanceId.make("codex_work"), model: "fixture-model" },
  };
  const addedFromMac = { ...preset, id: "concurrent", name: "Deep" };

  it("sends only the preset ID and name", async () => {
    command
      .mockReset()
      .mockResolvedValue(
        AsyncResult.success({ modelPresets: [addedFromMac, { ...preset, name: "Quick review" }] }),
      );
    alert.mockClear();
    await renameModelPreset(environmentId, preset.id, "Quick review");
    expect(command).toHaveBeenCalledExactlyOnceWith(
      registry,
      updateSettings,
      {
        environmentId,
        input: { patch: { renameModelPreset: { id: preset.id, name: "Quick review" } } },
      },
      { reportFailure: false },
    );
    expect(alert).not.toHaveBeenCalled();
  });

  it("reports an older host's unchanged result without replacing its list", async () => {
    command
      .mockReset()
      .mockResolvedValue(AsyncResult.success({ modelPresets: [addedFromMac, preset] }));
    alert.mockClear();
    await renameModelPreset(environmentId, preset.id, "Quick review");
    expect(command).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledExactlyOnceWith(
      "Could not save settings",
      "Update the host to rename model presets.",
    );
  });

  it("reports a concurrently removed preset without recreating it", async () => {
    command.mockReset().mockResolvedValue(AsyncResult.success({ modelPresets: [addedFromMac] }));
    alert.mockClear();
    await renameModelPreset(environmentId, preset.id, "Quick review");
    expect(command).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledExactlyOnceWith(
      "Could not save settings",
      "This preset is not available right now.",
    );
  });
});
