/**
 * RequireAuth (FE-20, ui/web-dashboard.md §6) — protected route guard.
 *
 * While `status === "booting"` a SPLASH renders (silent refresh →
 * `GET /users/me`); the login form is NEVER flashed mid-restore. Anon →
 * redirect `/login` preserving the intended location (internal only —
 * external-origin `?redirect=` values are ignored, open-redirect guard).
 * `bootFailed` (validation 08, BUG #8) — the boot refresh failed for a
 * NON-auth reason (offline, 5xx): the refresh token is kept, so the guard
 * shows a retryable error instead of the login form (a retry re-enters boot).
 */
import { Navigate, useLocation } from "react-router-dom";
import type { ReactNode } from "react";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { useWebAuthStore } from "@/web/auth/useWebAuthStore";
import { useTranslation } from "@/shared/i18n";

function Splash(): ReactNode {
  const { t } = useTranslation();
  return (
    <div
      role="status"
      aria-live="polite"
      className="flex min-h-screen items-center justify-center bg-background text-foreground"
    >
      <div className="flex flex-col items-center gap-3">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
        <p className="text-sm text-muted-foreground">{t("web.auth.restoringSession")}</p>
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
  const { t } = useTranslation();
  const status = useWebAuthStore((state) => state.status);
  const boot = useWebAuthStore((state) => state.boot);
  const location = useLocation();

  if (status === "booting") return <Splash />;
  if (status === "bootFailed") {
    return (
      <div
        role="status"
        className="flex min-h-screen items-center justify-center bg-background px-6 text-foreground"
      >
        <div className="w-full max-w-md" data-rh-boot-failed>
          <ErrorBanner
            title={t("web.auth.bootFailedTitle")}
            description={t("web.auth.bootFailedHint")}
          >
            <button
              type="button"
              onClick={() => void boot()}
              className="mt-2 shrink-0 rounded-md border border-destructive/60 px-3 py-1 text-sm font-medium hover:bg-destructive/10"
            >
              {t("web.auth.retry")}
            </button>
          </ErrorBanner>
        </div>
      </div>
    );
  }
  if (status === "anon") {
    const target = encodeURIComponent(
      `${location.pathname}${location.search}${location.hash}`,
    );
    return <Navigate to={`/login?redirect=${target}`} replace />;
  }
  return <>{children}</>;
}
