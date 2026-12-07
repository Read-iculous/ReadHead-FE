import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, type ReactNode } from "react";
import { TooltipProvider } from "@/shared/components/ui/tooltip";
import { Toaster } from "@/shared/components/ui/toast";
import { ThemeProvider } from "@/shared/theme/ThemeProvider";

/**
 * Shared application provider used by every FE surface (extension popup/sidepanel
 * and the web portal). ADR-01: this module must never touch `chrome.*` globals —
 * Chrome-specific wiring belongs in `src/extension/*` consumers.
 *
 * Owns: React Query (server state) + ThemeProvider (FE-02 instant dark/high-contrast
 * via CSS variable re-binding) + the shared toast viewport (FE-02 feedback system).
 */
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 30_000,
    },
  },
});

export function AppProvider({ children }: { children: ReactNode }) {
  return (
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <TooltipProvider>{children}</TooltipProvider>
          <Toaster />
        </ThemeProvider>
      </QueryClientProvider>
    </StrictMode>
  );
}
