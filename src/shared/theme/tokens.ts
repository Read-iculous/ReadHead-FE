export type RhTheme = "light" | "dark";
export type RhContrast = "normal" | "high";

export const THEME_STORAGE_KEY = "rh.theme";
export const CONTRAST_STORAGE_KEY = "rh.contrast";

/**
 * Bind theme/contrast onto any element that hosts the token stylesheets:
 * `<html>` for standard surfaces, the shadow host element for closed roots.
 * Re-binding the attributes swaps the `--rh-*` variable values instantly —
 * no component tree re-render needed (FE-02 acceptance criterion).
 */
export function applyTheme(
  target: HTMLElement,
  theme: RhTheme,
  contrast: RhContrast,
): void {
  target.setAttribute("data-theme", theme);
  target.setAttribute("data-contrast", contrast);
}
