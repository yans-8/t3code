import {
  isProviderAvailable,
  type ProviderInstanceConfig,
  type ServerProvider,
  type ServerSettings,
} from "@t3tools/contracts";

import { readCodexSetupMode } from "../components/settings/CodexSetupSection.logic";
import { isBrokenVersion, turnedOnInstance, welcomeAgentState } from "./welcomePage.logic";

type ComputerSettings = Pick<ServerSettings, "providerInstances" | "projectSettingsOverrides">;

const REPORTS_SIGNED_OUT = new Set<string>(["claudeAgent", "codex"]);

/**
 * The next thing Set up does for an agent. Install and sign-in run in the app when the agent
 * reports it can, and fall back to a terminal on servers that cannot. `wait` means the agent's
 * status is still being checked; `done` means Welcome has nothing left to do, and Settings
 * handles anything that remains.
 */
export type WelcomeSetupStep =
  | "wait"
  | "turnOn"
  | "install"
  | "terminalInstall"
  | "signIn"
  | "terminalSignIn"
  | "done";

export function welcomeSetupStep(
  provider: ServerProvider,
  settings: ComputerSettings | null | undefined,
  setupModeLocked: boolean,
): WelcomeSetupStep {
  const state = welcomeAgentState(provider, settings);
  if (state === "disabled") return "turnOn";
  if (state === "checking") return "wait";
  // A ChatGPT account instance that is not ready and not signed in moves to the CLI unless policy
  // holds its mode. A signed-in one whose check failed, or one that could not load, keeps its
  // mode for Settings to fix.
  const managed =
    state !== "ready" &&
    isProviderAvailable(provider) &&
    provider.auth.status !== "authenticated" &&
    readCodexSetupMode(settings?.providerInstances[provider.instanceId]?.config) === "managed";
  if (managed && !setupModeLocked) return "turnOn";
  if (isBrokenVersion(provider)) return "done";
  if (state === "install") {
    // An older server sends no `setup`. One that cannot install this instance, such as one with a
    // custom binary path, leaves it to Settings: the terminal would install the default CLI.
    if (provider.setup === undefined) return "terminalInstall";
    return provider.setup.canInstall ? "install" : "done";
  }
  // Claude Code and Codex report a missing sign-in, so a failed check there may be an API key or
  // endpoint that works; it shows its message instead. Other agents, such as Antigravity, verify
  // credentials only on first use, so an unverified install still gets a sign-in.
  const needsSignIn =
    state === "signIn" ||
    (state === "attention" &&
      isProviderAvailable(provider) &&
      provider.auth.status !== "authenticated" &&
      !REPORTS_SIGNED_OUT.has(provider.driver));
  // Welcome never offers the ChatGPT account sign-in; Settings has it.
  if (needsSignIn && managed) return "done";
  if (needsSignIn) return provider.setup?.canAuthenticate ? "signIn" : "terminalSignIn";
  return "done";
}

/** The instance Set up saves: turned on, and out of ChatGPT account mode unless policy holds it. */
export function setUpInstance(
  instance: ProviderInstanceConfig,
  setupModeLocked: boolean,
): ProviderInstanceConfig {
  const on = turnedOnInstance(instance);
  if (setupModeLocked || readCodexSetupMode(on.config) !== "managed") return on;
  const config = typeof on.config === "object" && on.config !== null ? on.config : {};
  return { ...on, config: { ...config, setupMode: "existing" } };
}
