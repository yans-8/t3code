import type { MenuAction } from "@react-native-menu/menu";

// The personal phone shell has fixed entry points, independent of the desktop menu layout.
// A screen-reader menu may expose the same retained actions without requiring swipe or drag.
const MORE_IDS = [
  "regenerate-title",
  "open-session-mode",
  "copy-thread",
  "move-workspace",
] as const;
const HELD_IDS = ["pin", "unpin", "rename", ...MORE_IDS] as const;
const ACCESSIBLE_IDS = [
  "mark-unread",
  "archive",
  "snooze",
  "unsnooze",
  "move-to-folder",
  ...HELD_IDS,
] as const;

export function personalThreadActions(
  actions: readonly MenuAction[],
  surface: "more" | "hold" | "accessibility",
): MenuAction[] {
  const ids = surface === "more" ? MORE_IDS : surface === "hold" ? HELD_IDS : ACCESSIBLE_IDS;
  // Unwrap only the generic overflow wrapper; purposeful choices (e.g. snooze times)
  // remain grouped when accessibility needs the complete action list.
  const flat = actions.flatMap((action) =>
    action.id === "more" ? (action.subactions ?? []) : [action],
  );
  return ids.flatMap((id) => {
    const action = flat.find((candidate) => candidate.id === id && !candidate.attributes?.hidden);
    return action ? [action] : [];
  });
}
