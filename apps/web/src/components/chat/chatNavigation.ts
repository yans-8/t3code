import type {
  TimelineJumpDirection,
  TimelineJumpOptions,
  TimelineJumpTarget,
} from "./MessagesTimeline.logic";

export type ChatNavigationAction =
  | { readonly type: "toggleScrollLock" }
  | {
      readonly type: "jump";
      readonly target: TimelineJumpTarget;
      readonly direction: TimelineJumpDirection;
      readonly options?: TimelineJumpOptions;
    };

let activeRunner: ((action: ChatNavigationAction) => void) | null = null;

/** The main chat registers while it shows a thread, so the command palette can act on it. */
export function registerChatNavigation(run: (action: ChatNavigationAction) => void): () => void {
  activeRunner = run;
  return () => {
    if (activeRunner === run) activeRunner = null;
  };
}

export function runChatNavigation(action: ChatNavigationAction): void {
  activeRunner?.(action);
}
