import { Platform } from "react-native";

/**
 * Yan's personal shell on iOS: five tabs (Needs you, Threads, Session, Today, Usage) and none of the
 * source-control chrome he never uses. Every gate below reads this one flag, so turning it off
 * restores the upstream app; the upstream code stays in place, only its entry points hide.
 */
export const PERSONAL_SHELL = Platform.OS === "ios";

/** Entry points the personal shell hides. */
export type HiddenEntryPoint = "terminal" | "git" | "files" | "pullRequests" | "issues";

const HIDDEN_ENTRY_POINTS: ReadonlySet<HiddenEntryPoint> = new Set([
  "terminal",
  "git",
  "files",
  "pullRequests",
  "issues",
]);

/** Whether the personal shell hides this entry point (terminal, git, files, PRs, issues). */
export function hidesEntryPoint(entryPoint: HiddenEntryPoint): boolean {
  return PERSONAL_SHELL && HIDDEN_ENTRY_POINTS.has(entryPoint);
}
