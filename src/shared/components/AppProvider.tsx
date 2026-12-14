import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, useEffect, type ReactNode } from "react";
import { TooltipProvider } from "@/shared/components/ui/tooltip";
import { Toaster } from "@/shared/components/ui/toast";
import { TelemetryErrorBoundary } from "@/shared/components/TelemetryErrorBoundary";
import { ThemeProvider } from "@/shared/theme/ThemeProvider";
import { SettingsThemeSync } from "@/shared/components/SettingsThemeSync";
import { I18nBridge } from "@/shared/i18n/I18nBridge";
import { initTelemetryPrivacyGate } from "@/shared/services/errorTelemetry";

/**
 * Shared application provider used by every FE surface (extension popup/sidepanel
 * and the web portal). ADR-01: this module must never touch `chrome.*` globals —
 * Chrome-specific wiring belongs in `src/extension/*` consumers.
 *
 * Owns: React Query (server state) + the FE-30 I18nBridge (shared i18next
 * init + reactive `ui_language`) + the FE-31 TelemetryErrorBoundary + the
 * telemetry Privacy-Mode gate (storage-cache based, works on both bundles)
 * + ThemeProvider (FE-02 instant dark/high-contrast via CSS variable
 * re-binding) + the shared toast viewport (FE-02 feedback system).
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
  // FE-31: adopt the cached Privacy Mode and follow its changes so runtime
  // telemetry suppression stays exact (storage adapter works on both the
  // extension bundle and the web bundle; never throws). The unsubscribe
  // handler lives for the app's lifetime (AppProvider never unmounts).
  useEffect(() => {
    void initTelemetryPrivacyGate();
  }, []);
  return (
    <StrictMode>
      <I18nBridge />
      <QueryClientProvider client={queryClient}>
        <ThemeProvider>
          <SettingsThemeSync />
          <TelemetryErrorBoundary>
            <TooltipProvider>{children}</TooltipProvider>
          </TelemetryErrorBoundary>
          <Toaster />
        </ThemeProvider>
      </QueryClientProvider>
    </StrictMode>
  );
}
