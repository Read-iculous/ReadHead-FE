import { defineManifest } from "@crxjs/vite-plugin";

/**
 * Web Portal origin (FE-37) — the ONLY origin allowed to message this
 * extension (`externally_connectable`) and to load the handoff page
 * (`web_accessible_resources`). Mirrors `src/shared/services/config.ts`
 * `WEB_PORTAL_URL` (that module cannot be imported into the vite config
 * pipeline reliably, so the default + env override are duplicated here).
 */
const PORTAL_ORIGIN = (import.meta.env?.VITE_WEB_PORTAL_URL || "http://localhost:5174").replace(
  /\/$/,
  "");

/**
 * ReadHead — Chrome Extension Manifest V3 (FE-01 scaffold).
 *
 * Spec v2 (2026-12-07) decisions applied:
 * - NO `options_page`: settings live in the Web Portal (Spec v2 §C "Options 5 tab → Setting trên web").
 * - `tabs` permission: session-per-URL chat history (Spec v2 §9).
 * - `contextMenus` permission: "ReadHead: extract PDF text" entry (Spec v2 §8, FE-08).
 * - `commands` shortcut is declared here; the `chrome.sidePanel.open` handler is FE-06.
 * - `web_accessible_resources` exposes ONLY the OpenDyslexic font so injected host-page
 *   styles can load it via `chrome-extension://` (bypasses host CSP `font-src`, FE-09).
 *   Extension icons are NOT web-accessible — they load inside extension pages only.
 */
export default defineManifest({
  manifest_version: 3,
  name: "__MSG_extName__",
  description: "__MSG_extDescription__",
  default_locale: "vi",
  version: "0.1.0",
  minimum_chrome_version: "116",
  /**
   * Fixed extension ID (real-stack F02 validation, 2026-12-15): the ID is
   * derived from this public key instead of the load path, so E2E probes
   * (persistent-context relaunch simulation of an extension update) and
   * `externally_connectable` handoffs see a STABLE id across reinstalls.
   * Public by design — it is not a secret and signs nothing.
   */
  key: "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAnPv5vyhFAND2MIBxbWpHpGXMwpCSLp+i45A2aCfqSk/wNRujpNgkId8OV0WqRYlk6XpYaoHvgbi0rkgyI7pzY4gqtWHwNwyk4tk9b6RQxpvkcmBRat3+49JX/RUdUiAaGlEVZ4engagl0j9N4Z16IBI7moG+9Yb4kcDEd0WxNDlRsIXw+qFTp8HM05els2PMl6V0yAapG9wYMwASAUxHpQhdZbvR8kwSKktVjnqsImLq34lsaSq9LP4V6fmZNHJV6/bn+T0tw7mNCrifnsvn1ZjBvE9ZRFA5SPOv9qYKCIaHVMrnYQ0l9uOGAal9MXeIkOrx5H1j0w527S8eKT+5QwIDAQAB",
  permissions: [
    "activeTab",
    "tabs",
    "sidePanel",
    "storage",
    "scripting",
    "contextMenus",
    "alarms",
  ],
  host_permissions: ["http://*/*", "https://*/*"],
  background: {
    service_worker: "src/extension/background/index.ts",
    type: "module",
  },
  action: {
    default_popup: "src/extension/popup/index.html",
    default_title: "ReadHead",
  },
  side_panel: { default_path: "src/extension/sidepanel/index.html" },
  icons: {
    16: "icons/icon-16.png",
    48: "icons/icon-48.png",
    128: "icons/icon-128.png",
  },
  content_scripts: [
    {
      matches: ["http://*/*", "https://*/*"],
      js: ["src/extension/content/index.ts"],
      run_at: "document_idle",
      all_frames: true,
    },
  ],
  web_accessible_resources: [
    {
      resources: ["fonts/*.woff2"],
      matches: ["http://*/*", "https://*/*"],
    },
    {
      // FE-34: the chat-surface page rendered inside the bubble iframe
      // (Spec v2 §3.6). Extension origin → full chat stack, host CSP-proof.
      resources: ["src/extension/chatsurface/index.html"],
      matches: ["http://*/*", "https://*/*"],
    },
    {
      // FE-37: the token-handoff fallback page (§2.6). Top-level navigation
      // from a web page requires web accessibility; restricted to the Web
      // Portal origin only — no other site can open it.
      resources: ["src/extension/handoff/index.html"],
      matches: [`${PORTAL_ORIGIN}/*`],
    },
  ],
  // FE-37: only the Web Portal may send runtime messages (token handoff,
  // §2.6). Any other origin is rejected by Chrome before our listener runs.
  externally_connectable: {
    matches: [`${PORTAL_ORIGIN}/*`],
  },
  commands: {
    "open-side-panel": {
      suggested_key: { default: "Ctrl+Shift+Y", mac: "Command+Shift+Y" },
      description: "__MSG_cmdOpenSidePanel__",
    },
  },
  content_security_policy: {
    extension_pages: "script-src 'self'; object-src 'self'",
  },
});
