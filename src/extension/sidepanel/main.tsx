import { AppProvider } from "@/shared/components/AppProvider";
import "@/shared/styles/globals.css";
import { SidePanelApp } from "./SidePanelApp";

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
