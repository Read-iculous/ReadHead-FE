/**
 * Closed Shadow DOM overlay host (FE-07 / ADR-03) — `<readhead-overlay-root>`.
 *
 * `attachShadow({ mode: "closed" })` guarantees host scripts can never reach
 * the bubble (`host.shadowRoot === null`), while `:host { all: initial }` +
 * re-declared tokens (shadow-dom.css, FE-02) keep the UI immune to hostile
 * host-page CSS resets like Wikipedia/Medium `* { all: unset }`.
 *
 * Chromium note (real-stack E2E 2026-12-10): content-script isolated worlds
 * expose `customElements === null`, so the overlay must NOT depend on
 * `customElements.define`. `attachShadow` is therefore called directly on the
 * element instance — a valid custom-element name does not need registration
 * to be a shadow host, and the closed root still hides from host-page JS.
 */
import shadowStyles from "@shared/styles/shadow-dom.css?inline";
import { applyTheme, type RhTheme } from "@/shared/theme/tokens";

const HOST_TAG = "readhead-overlay-root";

export interface Overlay {
  host: HTMLElement;
  shadow: ShadowRoot;
}

/**
 * Attach (or reuse) the closed overlay host on <html>. The shadow root is
 * returned so the caller (content script) can mount the floating menu —
 * host-page JavaScript can never obtain this reference.
 *
 * Reuse discipline: multiple boot helpers call attachOverlay() for the same
 * document. A closed shadow root is unreadable from every world, so an
 * "existing" host cannot be distinguished from a stale one by inspection —
 * the previous behavior removed and recreated it on EVERY call, silently
 * orphaning the surfaces mounted earlier (only the last-mounted surface
 * survived; caught by real-stack E2E 2026-12-10). The overlay created by
 * THIS module instance is therefore cached and reused while connected; only
 * hosts we did not create (previous world / hostile look-alike) are replaced.
 */
let activeOverlay: Overlay | null = null;

/**
 * G6: the account's `ui_theme`, mirrored onto the overlay host as
 * `data-theme` so the `:host([data-theme="dark"])` token block applies to the
 * selection menu, toasts, hint chip, highlight popover and bubble launcher.
 * Kept at module level so a host recreated after a page wipe keeps the theme.
 */
let overlayTheme: RhTheme = "light";

export function setOverlayTheme(theme: RhTheme): void {
  overlayTheme = theme;
  if (activeOverlay) applyTheme(activeOverlay.host, theme, "normal");
}

export function attachOverlay(doc: Document = document): Overlay {
  if (activeOverlay && activeOverlay.host.isConnected) return activeOverlay;
  activeOverlay = null;

  const existing = doc.documentElement.querySelector<HTMLElement>(HOST_TAG);
  if (existing) {
    // Hostile open shadows would be readable here and reused; closed ones we
    // did not create are indistinguishable from stale hosts — replaced.
    const shadow = existing.shadowRoot;
    if (shadow) {
      activeOverlay = { host: existing, shadow };
      applyTheme(existing, overlayTheme, "normal");
      return activeOverlay;
    }
    existing.remove();
  }

  const host = doc.createElement(HOST_TAG);
  host.style.setProperty("position", "fixed");
  host.style.setProperty("inset", "0");
  host.style.setProperty("z-index", "2147483646");
  host.style.setProperty("pointer-events", "none");
  applyTheme(host, overlayTheme, "normal");
  doc.documentElement.appendChild(host);

  const shadow = host.attachShadow({ mode: "closed" });

  const style = doc.createElement("style");
  style.textContent = shadowStyles;
  shadow.appendChild(style);

  activeOverlay = { host, shadow };
  return activeOverlay;
}
