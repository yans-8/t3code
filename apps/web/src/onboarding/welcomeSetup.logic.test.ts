import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { setUpInstance, welcomeSetupStep } from "./welcomeSetup.logic";

const CAN_SET_UP = { canInstall: true, canAuthenticate: true } as const;

function codex(overrides: Partial<ServerProvider> = {}): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make("codex"),
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    installed: true,
    version: "1.0.0",
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-12-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...overrides,
  };
}

const notInstalled = { installed: false, status: "error", auth: { status: "unknown" } } as const;
const signedOut = { auth: { status: "unauthenticated" }, status: "error" } as const;

function settingsWith(
  config: unknown,
): Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides"> {
  return {
    providerInstances: {
      [ProviderInstanceId.make("codex")]: { driver: ProviderDriverKind.make("codex"), config },
    },
    projectSettingsOverrides: {},
  };
}

describe("welcomeSetupStep", () => {
  const step = (overrides: Partial<ServerProvider>, settings?: unknown, locked = false) =>
    welcomeSetupStep(
      codex(overrides),
      settings === undefined ? undefined : settingsWith(settings),
      locked,
    );

  it("installs and signs in in the app when the agent can, and in a terminal when it cannot", () => {
    expect(step({ ...notInstalled, setup: CAN_SET_UP })).toBe("install");
    expect(step({ ...signedOut, setup: CAN_SET_UP })).toBe("signIn");
    // An older server does not report the capabilities.
    expect(step(notInstalled)).toBe("terminalInstall");
    expect(step(signedOut)).toBe("terminalSignIn");
    // A custom binary path the server cannot install is fixed in Settings, not by the default CLI.
    expect(step({ ...notInstalled, setup: { canInstall: false, canAuthenticate: true } })).toBe(
      "done",
    );
    // Claude Code and Codex report a missing sign-in. A failed check may be a working API key, so
    // it keeps its message; Antigravity verifies credentials only on first use.
    const unverified = {
      status: "warning",
      auth: { status: "unknown" },
      setup: CAN_SET_UP,
    } as const;
    expect(step(unverified)).toBe("done");
    expect(step({ ...unverified, driver: ProviderDriverKind.make("claudeAgent") })).toBe("done");
    expect(step({ ...unverified, driver: ProviderDriverKind.make("antigravity") })).toBe("signIn");
    // Signed in from its home files with the binary gone: the installer.
    expect(step({ installed: false, status: "error", setup: CAN_SET_UP })).toBe("install");
  });

  it("turns the agent on first, and waits while it is checked", () => {
    expect(step({ enabled: false, status: "disabled" })).toBe("turnOn");
    expect(step({ installed: false, status: "warning", auth: { status: "unknown" } })).toBe("wait");
  });

  it("leaves nothing to do for a ready agent, a broken version, or one signed in but unwell", () => {
    expect(step({})).toBe("done");
    expect(step({ status: "warning" })).toBe("done");
    expect(
      step({
        ...signedOut,
        compatibilityAdvisory: {
          status: "broken",
          message: "Update Codex.",
          recommendedVersion: null,
          recommendedRange: null,
        },
      }),
    ).toBe("done");
  });

  it("moves a signed-out ChatGPT account instance to the CLI unless policy holds its mode", () => {
    const managed = { setupMode: "managed" };
    expect(step({ ...signedOut, setup: CAN_SET_UP }, managed)).toBe("turnOn");
    // Policy holds the mode: Settings signs in the ChatGPT account, never Welcome.
    expect(step({ ...signedOut, setup: CAN_SET_UP }, managed, true)).toBe("done");
    // A ChatGPT account that is signed in stays as it is, even when its check failed.
    expect(step({}, managed)).toBe("done");
    expect(step({ status: "warning", setup: CAN_SET_UP }, managed)).toBe("done");
    // One that could not load says nothing about its account.
    expect(
      step({ status: "error", auth: { status: "unknown" }, availability: "unavailable" }, managed),
    ).toBe("done");
    // Still being checked: it can turn out signed in, so nothing moves it yet.
    expect(
      step({ installed: false, status: "warning", auth: { status: "unknown" } }, managed),
    ).toBe("wait");
    expect(step({ enabled: false, status: "disabled" }, { ...managed, enabled: false })).toBe(
      "turnOn",
    );
  });
});

describe("setUpInstance", () => {
  it("turns the agent on and out of ChatGPT account mode unless policy holds the mode", () => {
    const driver = ProviderDriverKind.make("codex");
    const managed = { driver, enabled: false, config: { setupMode: "managed", homePath: "~/x" } };
    expect(setUpInstance(managed, false)).toEqual({
      driver,
      enabled: true,
      config: { setupMode: "existing", homePath: "~/x" },
    });
    expect(setUpInstance(managed, true).config).toEqual(managed.config);
  });
});
