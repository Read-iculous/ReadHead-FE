/**
 * Post-login pipeline shared by the password form AND both OAuth paths
 * (Google credential, GitHub code exchange) — FE-37 handoff + FE-38 routing.
 *
 * Order matters and must stay identical across entry points:
 *  1. handoff the fresh token pair to the extension (best-effort; a delivery
 *     failure with the extension present lands on the web-accessible handoff
 *     page INSTEAD of the portal);
 *  2. route: admin → /admin (§5), an internal `?redirect=` wins over the
 *     default (open-redirect guarded), everyone else → Help Center `/`.
 * Extracted so LoginPage, OAuthButtons and OAuthCallbackPage cannot drift —
 * the caller supplies React Router's `navigate` (hook rules keep it in the
 * component; the decision itself stays in one testable place).
 */
import { attemptHandoffToExtension } from "@/web/auth/extensionHandoff";
import { safeInternalRedirect } from "@/web/guards/RequireAuth";
import { useWebAuthStore } from "@/web/auth/useWebAuthStore";

export type NavigateLike = (to: string, options?: { replace?: boolean }) => void;

export async function completePortalLogin(
  navigate: NavigateLike,
  searchParams: URLSearchParams,
): Promise<void> {
  // FE-37 (§2.6): right after a successful sign-in, hand the token pair to the
  // extension. A missing extension stays SILENT (no handoff UI); a delivery
  // failure with the extension present lands on the web-accessible handoff
  // page instead of the portal.
  const handoff = await attemptHandoffToExtension();
  if (handoff?.outcome === "fallback") {
    window.location.assign(handoff.fallbackUrl);
    return;
  }
  const admin = useWebAuthStore.getState().user?.role === "admin";
  const redirect = safeInternalRedirect(searchParams.get("redirect"));
  // FE-38 (§3/§5): regular users land on the Help Center home; admins go
  // straight to the admin portal.
  navigate(admin && !redirect ? "/admin" : (redirect ?? "/"), { replace: true });
}
