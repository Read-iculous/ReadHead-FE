/**
 * F03-C1 "Extension was updated" banner (§10.1, owner decision 2026-12-15).
 *
 * When the extension reloads/updates under an open tab, the OLD content
 * script's `chrome.runtime` calls start throwing "Extension context
 * invalidated". The message bus notifies the handler registered by the
 * content script (`setContextInvalidatedHandler`) and this module mounts a
 * small non-intrusive banner telling the user to reload the page.
 *
 * Why a banner is still useful alongside update re-injection
 * (background/lifecycle.ts): re-injection recovers the tab's surfaces
 * automatically, but the dead context itself can only be discovered by the
 * calls that fail — the banner is the visible signal that a reload gives a
 * pristine state, and the ONLY signal when re-injection cannot run
 * (injection-rejected pages, PDF viewers, Web Store tabs).
 *
 * Deliberately host-page DOM (not the closed-shadow overlay): the banner
 * must survive `attachOverlay()`'s stale-host replacement done by the
 * freshly injected generation, and it must be visible even when every
 * other surface is down. Inline styles only — host CSS resets
 (*  Wikipedia/Medium `* { all: unset }`) must not break it.
 */
import { translate } from "@/shared/i18n";

export const UPDATE_BANNER_ATTR = "data-rh-update-banner";

/**
 * Dismissal memory at DOCUMENT level (user report 2026-12-16: the banner
 * "keeps coming back"). Dead content-script generations keep failing their
 * periodic guarded calls (dwell beacons, sync flushes) for as long as the tab
 * lives, and a tab that survived several extension reloads hosts SEVERAL dead
 * generations — each with its own module state. A module-level flag cannot
 * stop generation B from re-mounting what the user dismissed for generation
 * A. `documentElement` carries the memory instead: shared by every
 * generation, cleared by a real navigation (a fresh page gets a working
 * context and never needs the banner anyway).
 */
const DISMISSED_ATTR = "data-rh-update-banner-dismissed";

/** Top-frame only — an iframe's banner would duplicate the page-level one. */
export function mountExtensionUpdateBanner(doc: Document = document): void {
  try {
    if (window.top !== window.self) return;
    if (doc.querySelector(`[${UPDATE_BANNER_ATTR}]`)) return; // idempotent
    if (doc.documentElement.hasAttribute(DISMISSED_ATTR)) return; // user closed it

    const banner = doc.createElement("div");
    banner.setAttribute(UPDATE_BANNER_ATTR, "");
    banner.setAttribute("role", "status");

    const text = doc.createElement("span");
    text.textContent = translate("extension.updateBanner.text", {
      defaultValue: "ReadHead was updated — reload this page.",
    });

    const reload = doc.createElement("button");
    reload.type = "button";
    reload.textContent = translate("extension.updateBanner.reload", {
      defaultValue: "Tải lại trang",
    });
    reload.addEventListener("click", () => window.location.reload());

    const dismiss = doc.createElement("button");
    dismiss.type = "button";
    dismiss.setAttribute("aria-label", translate("extension.updateBanner.dismiss", { defaultValue: "Đóng" }));
    dismiss.textContent = "✕";
    dismiss.addEventListener("click", () => {
      doc.documentElement.setAttribute(DISMISSED_ATTR, "");
      banner.remove();
    });

    banner.style.cssText = [
      "position:fixed",
      "top:0",
      "left:50%",
      "transform:translateX(-50%)",
      "z-index:2147483647",
      "display:flex",
      "align-items:center",
      "gap:10px",
      "max-width:min(92vw,560px)",
      "margin-top:8px",
      "padding:8px 12px",
      "border:1px solid rgba(23,23,23,0.18)",
      "border-radius:10px",
      "background:#ffffff",
      "color:#171717",
      "font:500 13px/1.4 system-ui,-apple-system,'Segoe UI',sans-serif",
      "box-shadow:0 6px 20px rgba(0,0,0,0.18)",
      "pointer-events:auto",
    ].join(";");
    text.style.cssText = "flex:1 1 auto;";
    for (const button of [reload, dismiss]) {
      button.style.cssText = [
        "flex:0 0 auto",
        "border:none",
        "border-radius:8px",
        "padding:5px 10px",
        "font:600 12px/1.2 system-ui,-apple-system,'Segoe UI',sans-serif",
        "cursor:pointer",
      ].join(";");
    }
    // WCAG AA on both backgrounds: #171717 on #ffffff = 17.4:1;
    // #ffffff on #525252 = 6.9:1.
    reload.style.background = "#525252";
    reload.style.color = "#ffffff";
    dismiss.style.background = "transparent";
    dismiss.style.color = "#525252";

    banner.append(text, reload, dismiss);
    doc.documentElement.appendChild(banner);
  } catch {
    // A banner must never break the host page — swallow everything.
  }
}
