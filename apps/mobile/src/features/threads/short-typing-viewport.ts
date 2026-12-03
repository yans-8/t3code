/**
 * Below this much height above the keyboard, typing keeps only the title, the conversation and the
 * composer. The folded iPhone Duo (678pt with a 303pt keyboard) and landscape phones fall under it;
 * portrait iPhones keep their extra rows.
 */
export const SHORT_TYPING_VIEWPORT_HEIGHT = 420;

export function isShortTypingViewport(input: {
  readonly keyboardVisible: boolean;
  readonly keyboardHeight: number;
  readonly windowHeight: number;
}) {
  return (
    input.keyboardVisible &&
    input.keyboardHeight > 0 &&
    input.windowHeight - input.keyboardHeight < SHORT_TYPING_VIEWPORT_HEIGHT
  );
}
