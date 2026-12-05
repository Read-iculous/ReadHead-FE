import { defineManifest } from "@crxjs/vite-plugin";

export default defineManifest({
  manifest_version: 3,
  name: "ReadHead — Trợ lý đọc",
  description:
    "Đọc sâu hơn với giải thích, tóm tắt và dịch ngay bên cạnh bài đọc. Dùng API key của bạn.",
  version: "0.1.0",
  minimum_chrome_version: "116",
  permissions: [
    "activeTab",
    "tabs",
    "sidePanel",
    "storage",
    "scripting",
    "contextMenus",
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
  options_page: "src/extension/options/index.html",
  icons: {
    16: "icons/icon-16.png",
    48: "icons/icon-48.png",
    128: "icons/icon-128.png",
  },
  web_accessible_resources: [
    {
      resources: ["fonts/OpenDyslexic-Regular.woff2"],
      matches: ["http://*/*", "https://*/*"],
    },
  ],
  content_scripts: [
    {
      matches: ["http://*/*", "https://*/*"],
      js: ["src/extension/content/index.ts"],
      run_at: "document_idle",
    },
  ],
  commands: {
    "open-side-panel": {
      suggested_key: { default: "Ctrl+Shift+Y", mac: "Command+Shift+Y" },
      description: "Mở ReadHead Side Panel",
    },
  },
  content_security_policy: {
    extension_pages: "script-src 'self'; object-src 'self'",
  },
});
