import { AppProvider } from "@/shared/components/AppProvider";
import { WebApp } from "./WebApp";

export default function main(): void {
  const root = document.getElementById("root");
  if (!root) throw new Error("Web portal root element #root not found");

  import("react-dom/client").then(({ createRoot }) => {
    createRoot(root).render(
      <AppProvider>
        <WebApp />
      </AppProvider>,
    );
  });
}

main();
