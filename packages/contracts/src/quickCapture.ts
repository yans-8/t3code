import * as Schema from "effect/Schema";

import type { KeybindingShortcut } from "./keybindings.ts";
import { EnvironmentId, ThreadId } from "./baseSchemas.ts";

export const QuickCaptureThreadRef = Schema.Struct({
  environmentId: EnvironmentId,
  threadId: ThreadId,
});
export type QuickCaptureThreadRef = typeof QuickCaptureThreadRef.Type;

/** The route the desktop quick capture window loads; it also works as a plain web page. */
export const QUICK_CAPTURE_PATH = "/capture";

export const DesktopQuickCaptureFailure = Schema.Literals(["invalid", "unavailable"]);
export type DesktopQuickCaptureFailure = typeof DesktopQuickCaptureFailure.Type;

export const QuickCaptureShortcutState = Schema.Struct({
  accelerator: Schema.String,
  registered: Schema.Boolean,
  failure: Schema.NullOr(DesktopQuickCaptureFailure),
});
export type QuickCaptureShortcutState = typeof QuickCaptureShortcutState.Type;
export const DesktopQuickCaptureState = Schema.Struct({
  ...QuickCaptureShortcutState.fields,
  voice: Schema.optional(QuickCaptureShortcutState),
});
export type DesktopQuickCaptureState = typeof DesktopQuickCaptureState.Type;

type Modifier = "metaKey" | "ctrlKey" | "shiftKey" | "altKey" | "modKey";

const ACCELERATOR_MODIFIERS: Readonly<Record<string, Modifier>> = {
  command: "metaKey",
  cmd: "metaKey",
  super: "metaKey",
  meta: "metaKey",
  control: "ctrlKey",
  ctrl: "ctrlKey",
  commandorcontrol: "modKey",
  cmdorctrl: "modKey",
  alt: "altKey",
  option: "altKey",
  shift: "shiftKey",
};

const ACCELERATOR_KEYS: Readonly<Record<string, string>> = {
  space: " ",
  tab: "tab",
  backspace: "backspace",
  delete: "delete",
  insert: "insert",
  return: "enter",
  enter: "enter",
  up: "arrowup",
  down: "arrowdown",
  left: "arrowleft",
  right: "arrowright",
  home: "home",
  end: "end",
  pageup: "pageup",
  pagedown: "pagedown",
  escape: "escape",
  esc: "escape",
  plus: "+",
  printscreen: "printscreen",
};

const ELECTRON_KEY_NAMES: Readonly<Record<string, string>> = {
  " ": "Space",
  tab: "Tab",
  backspace: "Backspace",
  delete: "Delete",
  insert: "Insert",
  enter: "Return",
  arrowup: "Up",
  arrowdown: "Down",
  arrowleft: "Left",
  arrowright: "Right",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  escape: "Esc",
  "+": "Plus",
  printscreen: "PrintScreen",
};

const FUNCTION_KEY = /^f(?:[1-9]|1\d|2[0-4])$/;
const PRINTABLE_KEY = /^[a-z0-9`~!@#$%^&*()\-_=[\]{}\\|;:'",.<>/?]$/;

/**
 * Reads an Electron accelerator ("CommandOrControl+Shift+Space") as a key chord, or null when
 * Electron would reject it or it has no modifier: a bare global key would leave every other app.
 */
export function parseQuickCaptureAccelerator(accelerator: string): KeybindingShortcut | null {
  const tokens = accelerator.trim().toLowerCase().split("+");
  if (tokens.length < 2 || tokens.some((token) => token.length === 0)) return null;
  const flags: Record<Modifier, boolean> = {
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    modKey: false,
  };
  for (const token of tokens.slice(0, -1)) {
    const modifier = ACCELERATOR_MODIFIERS[token];
    if (modifier === undefined || flags[modifier]) return null;
    flags[modifier] = true;
  }
  const last = tokens[tokens.length - 1]!;
  const key =
    ACCELERATOR_KEYS[last] ?? (FUNCTION_KEY.test(last) || PRINTABLE_KEY.test(last) ? last : null);
  if (key === null) return null;
  return { key, ...flags };
}

/** The accelerator Electron registers for a recorded key chord. */
export function quickCaptureAccelerator(shortcut: KeybindingShortcut): string {
  const parts: string[] = [];
  if (shortcut.modKey) parts.push("CommandOrControl");
  if (shortcut.metaKey) parts.push("Super");
  if (shortcut.ctrlKey) parts.push("Control");
  if (shortcut.altKey) parts.push("Alt");
  if (shortcut.shiftKey) parts.push("Shift");
  const key = shortcut.key.toLowerCase();
  parts.push(ELECTRON_KEY_NAMES[key] ?? key.toUpperCase());
  return parts.join("+");
}

/** Window bounds in the top third of a display's work area, centered horizontally. */
export function quickCaptureWindowBounds(
  workArea: {
    readonly x: number;
    readonly y: number;
    readonly width: number;
    readonly height: number;
  },
  size: { readonly width: number; readonly height: number },
) {
  const width = Math.min(size.width, workArea.width);
  const height = Math.min(size.height, workArea.height);
  return {
    x: Math.round(workArea.x + (workArea.width - width) / 2),
    y: Math.round(workArea.y + Math.max(0, workArea.height / 3 - height / 2)),
    width,
    height,
  };
}
