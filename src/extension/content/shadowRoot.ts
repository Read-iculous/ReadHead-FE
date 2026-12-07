/**
 * Closed Shadow DOM overlay host (FE-07 / ADR-03) — `<readhead-overlay-root>`.
 *
 * `attachShadow({ mode: "closed" })` guarantees host scripts can never reach
 * the bubble (`host.shadowRoot === null`), while `:host { all: initial }` +
 * re-declared tokens (shadow-dom.css, FE-02) keep the UI immune to hostile
 * host-page CSS resets like Wikipedia/Medium `* { all: unset }`.
 */
import shadowStyles from "@shared/styles/shadow-dom.css?inline";

const HOST_TAG = "readhead-overlay-root";

export interface Overlay {
  host: HTMLElement;
  shadow: ShadowRoot;
}

let registered = false;

function ensureCustomElement(): void {
  if (registered || typeof customElements === "undefined") return;
  if (customElements.get(HOST_TAG)) {
    registered = true;
    return;
  }
  class ReadHeadOverlayRoot extends HTMLElement {
    constructor() {
      super();
      // Closed: host-page scripts get null from .shadowRoot — by design.
      this.attachShadow({ mode: "closed" });
    }
  }
  customElements.define(HOST_TAG, ReadHeadOverlayRoot);
  registered = true;
}

/**
 * Attach (or reuse) the closed overlay host on <html>. The shadow root is
 * returned so the caller (content script) can mount the floating menu —
 * host-page JavaScript can never obtain this reference.
 */
export function attachOverlay(doc: Document = document): Overlay {
  ensureCustomElement();
  const existing = doc.documentElement.querySelector<HTMLElement>(HOST_TAG);
  if (existing) {
    const shadow = (existing as HTMLElement & { shadowRoot: ShadowRoot | null }).shadowRoot;
    if (shadow) return { host: existing, shadow };
    existing.remove();
  }

  const host = doc.createElement(HOST_TAG);
  host.style.setProperty("position", "fixed");
  host.style.setProperty("inset", "0");
  host.style.setProperty("z-index", "2147483646");
  host.style.setProperty("pointer-events", "none");
  doc.documentElement.appendChild(host);

  const shadow = (host as HTMLElement & { shadowRoot: ShadowRoot | null }).shadowRoot;
  if (!shadow) throw new Error("readhead-overlay-root must attach a closed shadow root");

  const style = doc.createElement("style");
  style.textContent = shadowStyles;
  shadow.appendChild(style);

  return { host, shadow };
}
