/**
 * ReadHead content script entry (FE-01 scaffold).
 *
 * Declared in the manifest for http(s) pages with `all_frames` + `document_idle`.
 * FE-01 only proves injection and extension-context availability; the floating
 * action menu / selection watcher is FE-07, article extraction is FE-08.
 */

function main(): void {
  // No UI, no DOM mutation, no messaging in the scaffold — fail-safe by design.
  console.debug("[ReadHead] content script scaffold loaded");
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", main, { once: true });
} else {
  main();
}

export {};
