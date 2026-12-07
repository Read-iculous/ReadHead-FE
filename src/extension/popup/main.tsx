import { AppProvider } from "@/shared/components/AppProvider";
import "@/shared/styles/globals.css";
import { PopupApp } from "./PopupApp";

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
