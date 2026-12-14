/**
 * RequireAdmin (FE-20) — guards every `/admin/*` route.
 *
 * - `role` comes EXCLUSIVELY from `useWebAuthStore.user` (filled by
 *   `GET /users/me` at boot/login) — never from URL params or localStorage.
 * - Non-admin → redirect `/dashboard` + access-denied toast, BEFORE any admin
 *   API call is made.
 * - **Role revoked mid-session**: the guard cannot detect it — the FIRST admin
 *   API `403 FORBIDDEN_RESOURCE` is the revocation signal. `handleAdminForbidden`
 *   demotes the role, clears cached admin queries, redirects and toasts
 *   "Your admin access was revoked". No background role polling in the MVP.
 */
import { useEffect, useRef } from "react";
import { Navigate } from "react-router-dom";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "@/shared/components/ui/use-toast";
import { useWebAuthStore } from "@/web/auth/useWebAuthStore";

export const ADMIN_REVOKED_MESSAGE = "Your admin access was revoked";

/**
 * Shared 403 FORBIDDEN_RESOURCE handler for admin pages (role-revocation
 * signal). Returns true when the error was a revocation (caller stops).
 */
export function useAdminForbiddenHandler(): (error: unknown) => boolean {
  const queryClient = useQueryClient();
  const demoteToUser = useWebAuthStore((state) => state.demoteToUser);
  return (error: unknown): boolean => {
    const status = (error as { status?: number })?.status;
    const code = (error as { code?: string })?.code;
    if (status !== 403 || code !== "FORBIDDEN_RESOURCE") return false;
    demoteToUser();
    void queryClient.invalidateQueries({ queryKey: ["admin"] });
    toast({ variant: "destructive", title: ADMIN_REVOKED_MESSAGE });
    return true;
  };
}

export function RequireAdmin({ children }: { children: ReactNode }) {
  const status = useWebAuthStore((state) => state.status);
  const role = useWebAuthStore((state) => state.user?.role ?? null);
  const { t } = useTranslation();

  const denied = status === "authed" && role !== "admin";

  // F01-C1: the redirect used to happen silently — the user bounced back to
  // /dashboard with no explanation. Toast once per mount (the ref guards the
  // StrictMode dev double-effect; a fresh navigation to /admin toasts again).
  const deniedToastShown = useRef(false);
  useEffect(() => {
    if (denied && !deniedToastShown.current) {
      deniedToastShown.current = true;
      toast({ variant: "destructive", title: t("web.admin.adminAccessDenied") });
    }
  }, [denied, t]);

  if (status !== "authed") {
    // RequireAuth wraps this guard — reaching here unauthenticated is a
    // programming error; redirect conservatively.
    return <Navigate to="/login" replace />;
  }
  if (denied) return <Navigate to="/dashboard" replace />;
  return <>{children}</>;
}

/** Convenience hook: while mounted, admin pages map 403s to the revoke flow. */
export function useAdminRevocationWatcher(onRevoked: () => void): void {
  const role = useWebAuthStore((state) => state.user?.role ?? null);
  useEffect(() => {
    if (role === "user") onRevoked();
  }, [role, onRevoked]);
}
