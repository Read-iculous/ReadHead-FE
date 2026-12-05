import { Fragment, useEffect, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useAuthStore } from "@/shared/stores/authStore";
import { subscribeSession } from "@/shared/services/session";
import { ConnectScreen } from "./ConnectScreen";
import { Brand } from "./Brand";
import { isExtension } from "@/shared/services/config";
import { SurfaceErrorBoundary } from "./SurfaceErrorBoundary";
import { useExtensionPower } from "@/shared/hooks/useExtensionPower";
import { ExtensionPower, PausedScreen } from "./ExtensionPower";

const client = new QueryClient({
  defaultOptions: {
    queries: { retry: false, staleTime: 30000, refetchOnWindowFocus: true },
    mutations: { retry: false, networkMode: "always" },
  },
});
interface AppProviderProps {
  children: ReactNode;
  surface?: "popup" | "sidepanel" | "options";
}
export function AppProvider({
  children,
  surface = "options",
}: AppProviderProps) {
  const { ready, session, hydrate } = useAuthStore();
  const power = useExtensionPower();
  useEffect(() => {
    void hydrate();
    return subscribeSession(() => {
      client.clear();
      void hydrate();
    });
  }, [hydrate]);
  return (
    <QueryClientProvider client={client}>
      <div className="app-shell" data-surface={surface}>
        {!isExtension() && (
          <div className="preview-bar">
            Xem trước giao diện · cài extension để đọc nội dung tab
          </div>
        )}
        <header className="app-header">
          <Brand />
          <span className="edition">BẢN DÙNG THỬ</span>
        </header>
        {surface === "popup" && <ExtensionPower power={power} />}
        {!ready || !power.ready ? (
          <main className="loading-state" role="status">
            Đang mở không gian đọc…
          </main>
        ) : !power.enabled && surface !== "options" ? (
          <PausedScreen power={power} />
        ) : session ? (
          <SurfaceErrorBoundary key={session.identity}>
            <Fragment>{children}</Fragment>
          </SurfaceErrorBoundary>
        ) : (
          <ConnectScreen compact={surface === "popup"} />
        )}
      </div>
    </QueryClientProvider>
  );
}
