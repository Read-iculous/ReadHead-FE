import { AppProvider } from "@/shared/components/AppProvider";
import { BrowserRouter } from "react-router-dom";
import "@/shared/styles/globals.css";
import { WebApp } from "./WebApp";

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
