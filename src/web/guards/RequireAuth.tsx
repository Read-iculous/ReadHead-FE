/**
 * RequireAuth (FE-20, ui/web-dashboard.md §6) — protected route guard.
 *
 * While `status === "booting"` a SPLASH renders (silent refresh →
 * `GET /users/me`); the login form is NEVER flashed mid-restore. Anon →
 * redirect `/login` preserving the intended location (internal only —
 * external-origin `?redirect=` values are ignored, open-redirect guard).
 */
import { Navigate, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { useWebAuthStore } from "@/web/auth/useWebAuthStore";

function Splash(): ReactNode {
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-screen items-center justify-center bg-background text-foreground"
    >
      <div className="flex flex-col items-center gap-3">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        <p className="text-sm text-muted-foreground">Đang khôi phục phiên…</p>
      </div>
    </div>
  );
}

/** Internal-route check for post-auth redirects (open-redirect guard). */
export function safeInternalRedirect(candidate: string | null): string | null {
  if (!candidate) return null;
  if (!candidate.startsWith("/")) return null;
  if (candidate.startsWith("//")) return null; // protocol-relative external
  if (candidate.startsWith("/\\")) return null; // browser URL parsing treats /\ like // (F08-C3)
  return candidate;
}

export function RequireAuth({ children }: { children: ReactNode }) {
  const status = useWebAuthStore((state) => state.status);
  const location = useLocation();

  if (status === "booting") return <Splash />;
  if (status === "anon") {
    const target = encodeURIComponent(
      `${location.pathname}${location.search}${location.hash}`,
    );
    return <Navigate to={`/login?redirect=${target}`} replace />;
  }
  return <>{children}</>;
}
