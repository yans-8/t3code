import { EnvironmentId } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";

const mocks = vi.hoisted(() => ({
  command: vi.fn(),
  get: vi.fn(),
  subscribe: vi.fn(() => () => {}),
  connected: {},
  configs: {},
  environments: {},
  getHost: {},
  save: {},
}));

vi.mock("@t3tools/client-runtime/state/runtime", () => ({ runAtomCommand: mocks.command }));
vi.mock("react-native", () => ({ AppState: { addEventListener: () => ({ remove() {} }) } }));
vi.mock("../../state/atom-registry", () => ({
  appAtomRegistry: { get: mocks.get, subscribe: mocks.subscribe },
}));
vi.mock("../../state/preferences", () => ({
  mobilePreferencesAtom: {},
  saveMobilePreferences: mocks.save,
}));
vi.mock("../../state/presentation", () => ({ connectedEnvironmentIdsAtom: mocks.connected }));
vi.mock("../../state/server", () => ({
  environmentServerConfigsAtom: mocks.configs,
  serverEnvironment: { getHostClientSettings: mocks.getHost },
}));
vi.mock("../../state/workspace", () => ({
  workspaceConnections: { environmentsAtom: mocks.environments },
}));

import { copyDesktopClientSettings, installHostClientSettingsImport } from "./host-client-settings";

const first = EnvironmentId.make("first");
const second = EnvironmentId.make("second");
const desktopSettings = {
  ...DEFAULT_CLIENT_SETTINGS,
  dayStartHour: 8,
  threadMenuLayout: { order: ["archive"], hidden: [] },
};
const capability = { environment: { capabilities: { hostClientSettings: true } } };

function setup() {
  mocks.command.mockReset();
  mocks.get.mockReset().mockImplementation((atom) => {
    if (atom === mocks.connected) return [first, second];
    if (atom === mocks.configs)
      return new Map([
        [first, capability],
        [second, capability],
      ]);
    if (atom === mocks.environments)
      return [{ environmentId: second, environmentLabel: "Second Mac" }];
    throw Error("Unknown atom");
  });
}

describe("desktop settings sync", () => {
  it("settles the manual copy only after one atomic preference write", async () => {
    setup();
    mocks.command
      .mockResolvedValueOnce(AsyncResult.success(desktopSettings))
      .mockResolvedValueOnce(AsyncResult.fail(new Error("disk full")));
    expect(await copyDesktopClientSettings()).toBe("write-failed");
    expect(mocks.command).toHaveBeenCalledTimes(2);
    expect(mocks.command.mock.calls[1]?.slice(1, 3)).toEqual([
      mocks.save,
      expect.objectContaining({
        dayStartHour: desktopSettings.dayStartHour,
        threadMenuLayout: desktopSettings.threadMenuLayout,
        hostClientSettings: expect.objectContaining({ dayStartHour: desktopSettings.dayStartHour }),
      }),
    ]);
  });

  it("tries the next Mac after the first automatic read fails and leaves phone overrides alone", async () => {
    setup();
    const saved = Promise.withResolvers<unknown>();
    mocks.command
      .mockResolvedValueOnce(AsyncResult.fail(new Error("disconnected")))
      .mockResolvedValueOnce(AsyncResult.success(desktopSettings))
      .mockImplementationOnce((_registry, _method, patch) => {
        saved.resolve(patch);
        return Promise.resolve(AsyncResult.success(patch));
      });
    const dispose = installHostClientSettingsImport();
    try {
      const patch = await saved.promise;
      expect(mocks.command.mock.calls.slice(0, 2).map((call) => call[2].environmentId)).toEqual([
        first,
        second,
      ]);
      expect(patch).toMatchObject({ hostClientSettingsCopiedFrom: "Second Mac" });
      expect(patch).not.toHaveProperty("threadMenuLayout");
      expect(patch).not.toHaveProperty("dayStartHour");
    } finally {
      dispose();
    }
  });
});
