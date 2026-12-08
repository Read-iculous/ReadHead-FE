import { AppProvider } from "@/shared/components/AppProvider";
import "@/shared/styles/globals.css";
import {
  installGlobalErrorTelemetry,
  setActiveTelemetrySurface,
} from "@/shared/services/errorTelemetry";
import { PopupApp } from "./PopupApp";

// FE-31: declare the surface + global handlers before first paint.
setActiveTelemetrySurface("popup");
installGlobalErrorTelemetry("popup");

export default function main(): void {
  const root = document.getElementById("root");
  if (!root) throw new Error("Popup root element #root not found");

  import("react-dom/client").then(({ createRoot }) => {
    createRoot(root).render(
      <AppProvider>
        <PopupApp />
      </AppProvider>,
    );
  });
}

main();
