/**
 * ReadHead content script entry (FE-02).
 *
 * Declared in the manifest for http(s) pages with `all_frames` + `document_idle`.
 * Still injects no UI — FE-07 (floating menu) and FE-33 (toast renderer) mount the
 * closed shadow roots. What FE-02 guarantees:
 *  - the Shadow-DOM stylesheet is compiled into the content bundle as a string,
 *    ready to be dropped into a <style> inside a closed shadow root;
 *  - injection ships isolated design tokens (see shared/styles/shadow-dom.css):
 *    the closed boundary + `:host { all: initial }` cut host-page CSS influence.
 */

import shadowStyles from "@shared/styles/shadow-dom.css?inline";

/** Compiled Shadow-DOM CSS (tokens + Tailwind utilities used by in-page UI). */
export const SHADOW_DOM_STYLES: string = shadowStyles;

function main(): void {
  console.debug("[ReadHead] content script loaded (shadow styles ready)", {
    styleBytes: SHADOW_DOM_STYLES.length,
  });
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", main, { once: true });
} else {
  main();
}
