import { AppProvider } from "@/shared/components/AppProvider";
import "@/shared/styles/globals.css";
// KaTeX CSS bundled locally (FE-12 DevOps lens — zero CDN requests).
import "katex/dist/katex.min.css";
import "prismjs/themes/prism.css";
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
