import { defineManifest } from "@crxjs/vite-plugin";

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
  ],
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
