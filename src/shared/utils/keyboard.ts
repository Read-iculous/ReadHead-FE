/**
 * Keyboard helpers shared by text inputs.
 *
 * IME composition (bug G2): composition-based input methods — the built-in
 * Vietnamese Telex/VNI of macOS and Windows, CJK IMEs — use Enter to COMMIT
 * the word being composed. A keydown handler that submits on Enter without
 * checking composition sends the half-typed last word (wrong or missing
 * diacritics). `keyCode === 229` covers browsers that report the composing
 * key as "Process" without setting `isComposing` (older Chromium/Safari).
 */
export interface ComposingKeyEvent {
  nativeEvent?: { isComposing?: boolean };
  isComposing?: boolean;
  keyCode?: number;
}

/** True while an IME is composing — Enter must not trigger an action then. */
export function isImeComposing(event: ComposingKeyEvent): boolean {
  return (
    event.nativeEvent?.isComposing === true ||
    event.isComposing === true ||
    event.keyCode === 229
  );
}
