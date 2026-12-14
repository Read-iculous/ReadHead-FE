import { AppProvider } from "@/shared/components/AppProvider";
import { BrowserRouter } from "react-router-dom";
import { onSessionEnded } from "@/shared/services/apiClient";
import { installSessionWatch } from "./auth/sessionWatch";
import { useWebAuthStore } from "./auth/useWebAuthStore";
import "@/shared/styles/globals.css";
import {
  installGlobalErrorTelemetry,
  setActiveTelemetrySurface,
} from "@/shared/services/errorTelemetry";
import { WebApp } from "./WebApp";

// F03-C6 (validation 06): a server-ended session (password change revoked the
// session, ban, token revoked/expired) force-signs-out and flags the
// "session ended" notice the /login page renders once.
onSessionEnded(() => {
  useWebAuthStore.getState().forceSignOut();
  try {
    sessionStorage.setItem("readhead_web_session_revoked", "1");
  } catch {
    // private mode — the sign-out still happens, only the notice is lost
  }
});

// F02-C6 + F03-C4 (validation 10): an idle tab re-syncs its session when it
// becomes visible again; a bootFailed screen retries by itself on reconnect.
installSessionWatch();

// FE-31: declare the surface + global handlers before first paint.
setActiveTelemetrySurface("web");
installGlobalErrorTelemetry("web");

// F-L13 (F04-C1): offline shell for the production portal build — a full
// reload with the network gone still renders the SPA (cache-first shell +
// runtime-cached hashed assets). Dev mode (vite HMR) and non-http surfaces
// (chrome-extension://) never register.
if (
  import.meta.env.PROD &&
  typeof navigator !== "undefined" &&
  "serviceWorker" in navigator &&
  location.protocol.startsWith("http")
) {
  window.addEventListener("load", () => {
    void navigator.serviceWorker.register("/sw.js").catch(() => {
      // Offline support is best-effort — a failed registration (private mode,
      // scope error, …) must never break the portal.
    });
  });
}

export default function main(): void {
  const root = document.getElementById("root");
  if (!root) throw new Error("Web portal root element #root not found");

  import("react-dom/client").then(({ createRoot }) => {
    createRoot(root).render(
      <AppProvider>
        {/* The router lives HERE at the web-only entry — tests wrap the tree
            in <MemoryRouter>, so a missing Router here only ever crashes in a
            real browser (blank page). Regression-tested by webEntry.test.tsx. */}
        <BrowserRouter>
          <WebApp />
        </BrowserRouter>
      </AppProvider>,
    );
  });
}

main();
