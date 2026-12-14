import { AppProvider } from "@/shared/components/AppProvider";
import "@/shared/styles/globals.css";
// KaTeX CSS bundled locally (FE-12 DevOps lens — zero CDN requests).
import "katex/dist/katex.min.css";
import "prismjs/themes/prism.css";
import {
  installGlobalErrorTelemetry,
  setActiveTelemetrySurface,
} from "@/shared/services/errorTelemetry";
import { createAdapterIdentityStore, setIdentityStore } from "@/shared/services/identity";
import { SidePanelApp } from "./SidePanelApp";

// FE-31: declare the surface + global handlers before first paint.
setActiveTelemetrySurface("sidepanel");
installGlobalErrorTelemetry("sidepanel");
// FE-06/FE-25: extension surfaces persist identity in chrome.storage so the
// content script (isolated world) and the service worker can read it too.
setIdentityStore(createAdapterIdentityStore());

export default function main(): void {
  const root = document.getElementById("root");
  if (!root) throw new Error("Side panel root element #root not found");

  import("react-dom/client").then(({ createRoot }) => {
    createRoot(root).render(
      <AppProvider>
        <SidePanelApp />
      </AppProvider>,
    );
  });
}

main();
