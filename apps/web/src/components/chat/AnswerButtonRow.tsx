import { cn } from "~/lib/utils";

export interface AnswerButton {
  readonly key: string;
  readonly label: string;
  readonly onPress: () => void;
  readonly accessibilityLabel?: string;
}

/** How many answers number keys reach, so 1 to 3 always mean the first three buttons. */
export const ANSWER_SHORTCUT_COUNT = 3;

/**
 * A wrapping row of pill buttons, as on the iPhone: the first filled in ink, the rest soft gray.
 * Labels never wrap inside a button; the row wraps instead. With `shortcuts`, the first three
 * buttons show the number key that presses them.
 */
export function AnswerButtonRow(props: {
  readonly buttons: ReadonlyArray<AnswerButton>;
  readonly disabled?: boolean;
  /** Whether the first button is the filled one; false keeps every button gray. */
  readonly primaryFirst?: boolean;
  readonly shortcuts?: boolean;
  /** `feed` under a reply in the conversation, `card` on a Needs you card in the sidebar. */
  readonly size?: "feed" | "card";
  readonly className?: string;
}) {
  const primaryFirst = props.primaryFirst ?? true;
  return (
    <div data-answer-buttons className={cn("flex min-w-0 flex-wrap gap-1.5", props.className)}>
      {props.buttons.map((button, index) => {
        const primary = primaryFirst && index === 0;
        const shortcut =
          props.shortcuts === true && index < ANSWER_SHORTCUT_COUNT ? String(index + 1) : null;
        return (
          <button
            key={button.key}
            type="button"
            aria-label={button.accessibilityLabel}
            aria-keyshortcuts={shortcut ?? undefined}
            disabled={props.disabled}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              button.onPress();
            }}
            className={cn(
              "inline-flex max-w-full min-w-0 cursor-pointer items-center gap-1.5 rounded-full font-medium outline-none transition-opacity focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring disabled:cursor-default disabled:opacity-50",
              props.size === "card" ? "h-7 px-2.5 text-xs" : "h-8 px-3.5 text-sm",
              primary
                ? "bg-foreground text-background hover:opacity-85 dark:bg-foreground/15 dark:text-foreground dark:ring-1 dark:ring-inset dark:ring-foreground/20 dark:hover:bg-foreground/22 dark:hover:opacity-100"
                : "bg-foreground/[0.07] text-foreground hover:bg-foreground/[0.11]",
            )}
          >
            {shortcut ? (
              <span
                aria-hidden
                className={cn(
                  "shrink-0 text-xs tabular-nums",
                  primary
                    ? "text-background/60 dark:text-muted-foreground"
                    : "text-muted-foreground",
                )}
              >
                {shortcut}
              </span>
            ) : null}
            <span className="min-w-0 truncate">{button.label}</span>
          </button>
        );
      })}
    </div>
  );
}

/**
 * The digit a key press asks for, 1 to the button count, or null. Only plain presses count:
 * no modifier, no repeat, not mid-composition.
 */
export function answerShortcutIndex(event: KeyboardEvent, count: number): number | null {
  if (event.defaultPrevented || event.repeat || event.isComposing) return null;
  if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return null;
  if (!/^[1-9]$/.test(event.key)) return null;
  const index = Number(event.key) - 1;
  return index < Math.min(count, ANSWER_SHORTCUT_COUNT) ? index : null;
}

const EDITABLE_SELECTOR =
  "input, textarea, select, [contenteditable]:not([contenteditable='false'])";
const POPUP_SELECTOR = "[role='dialog'], [role='alertdialog'], [role='menu'], [role='listbox']";

/** Where a number key was pressed: in a text field, inside a popup, or neither. */
export function answerShortcutTarget(target: EventTarget | null): "editable" | "popup" | "free" {
  if (!(target instanceof Element)) return "free";
  if (target.closest(POPUP_SELECTOR)) return "popup";
  if (target.closest(EDITABLE_SELECTOR)) return "editable";
  return "free";
}
