/**
 * FE-34 chat-surface entry — the BUBBLE mode document (Spec v2 §3.6).
 *
 * This page is loaded inside an iframe (`chrome-extension://<id>/…`,
 * `web_accessible_resources`) embedded in the host page's closed Shadow
 * DOM. The iframe is a FULL extension context (own origin, own JS realm):
 * it renders the SAME SidePanelApp component set as the side-panel mode —
 * composer, streaming, citations, quiz cards, onboarding wizard — and talks
 * to chrome.storage / the background worker directly. No postMessage bridge:
 * the host page cannot reach in (cross-origin) and the iframe never touches
 * host DOM — two-way isolation per the FE-34 acceptance.
 *
 * Telemetry reuses the "sidepanel" surface: same chat-surface family, no
 * new i18n namespace needed.
 */
import { AppProvider } from "@/shared/components/AppProvider";
import "@/shared/styles/globals.css";
// KaTeX CSS bundled locally (FE-12 — zero CDN requests).
import "katex/dist/katex.min.css";
import "prismjs/themes/prism.css";
import {
  installGlobalErrorTelemetry,
  setActiveTelemetrySurface,
} from "@/shared/services/errorTelemetry";
import { createAdapterIdentityStore, setIdentityStore } from "@/shared/services/identity";
import { SidePanelApp } from "@/extension/sidepanel/SidePanelApp";

setActiveTelemetrySurface("sidepanel");
installGlobalErrorTelemetry("sidepanel");
// Bug #15 (2026-12-11 real probe): without this swap the iframe booted the
// DEFAULT identity store (window.localStorage — empty in an extension page),
// so the chat surface rendered the ONBOARDING wizard instead of the chat
// workspace. Same wiring as sidepanel/main.tsx (FE-06/FE-25): the extension
// surface persists identity in chrome.storage so every context agrees.
setIdentityStore(createAdapterIdentityStore());

export default function main(): void {
  const root = document.getElementById("root");
  if (!root) throw new Error("Chat surface root element #root not found");

  import("react-dom/client").then(({ createRoot }) => {
    createRoot(root).render(
      <AppProvider>
        <SidePanelApp />
      </AppProvider>,
    );
  });
}

main();
