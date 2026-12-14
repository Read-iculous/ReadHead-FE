/**
 * `/oauth/github/callback` (§2, AC-2.1/AC-2.5) — GitHub redirects the popup
 * (or a full page when the popup was blocked) here with `?code=…&state=…`.
 *
 * Two modes, decided by `window.opener`:
 *  - popup flow: postMessage the code to the opener (origin-checked there),
 *    show a brief handoff note, close the popup (script-opened → closable);
 *  - full-page fallback: perform the exchange in THIS tab and run the same
 *    post-login pipeline (handoff + routing) as every other entry point.
 *
 * `state` is validated BEFORE any exchange (CSRF). UI states derive from the
 * URL where possible (React-compiler-friendly: no synchronous setState in
 * effects); only the async exchange outcome is real state. `error=access_denied`
 * (user cancelled) shows a neutral note — never an error banner blaming the
 * user.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { authFlowMessage, toApiErrorView } from "@/web/lib/errorMessages";
import { useWebAuthStore } from "@/web/auth/useWebAuthStore";
import { completePortalLogin } from "@/web/auth/postLogin";
import {
  consumeOAuthState,
  exchangeGitHubCode,
  getAccessToken,
  getRefreshToken,
  peekOAuthState,
} from "@/web/auth/oauth";

export function OAuthCallbackPage(): ReactNode {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const adopt = useWebAuthStore((state) => state.adoptOAuthSession);
  const ranRef = useRef(false);
  const [outcome, setOutcome] = useState<"ok" | "failed" | null>(null);
  const [banner, setBanner] = useState<string | null>(null);

  const denied = searchParams.get("error") !== null;
  const code = searchParams.get("code");
  const requestState = searchParams.get("state");
  const stateValid = peekOAuthState(requestState);
  const mismatch = !denied && (!code || !stateValid);

  useEffect(() => {
    if (ranRef.current) return;
    if (denied || mismatch || !code) return;
    ranRef.current = true; // an exchange (or handoff) must happen exactly once
    consumeOAuthState(requestState);

    // Popup flow: hand the code to the opener — it owns the session pipeline.
    if (window.opener) {
      window.opener.postMessage(
        { type: "READHEAD_OAUTH_CODE", provider: "github", code, state: requestState },
        window.location.origin,
      );
      // Script-opened popups are closable; give the message a beat to land.
      window.setTimeout(() => window.close(), 400);
      return;
    }

    // Full-page fallback: exchange here, then handoff + route.
    exchangeGitHubCode(code)
      .then(async () => {
        const access = getAccessToken();
        const refresh = getRefreshToken();
        if (access && refresh) await adopt(access, refresh);
        await completePortalLogin(navigate, new URLSearchParams(window.location.search));
        setOutcome("ok");
      })
      .catch((error: unknown) => {
        setOutcome("failed");
        setBanner(authFlowMessage(toApiErrorView(error)));
      });
  }, [adopt, code, denied, mismatch, navigate, requestState]);

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-6 text-center">
      {denied ? (
        <>
          <h1 className="text-2xl font-semibold text-foreground">{t("web.auth.oauth.deniedTitle")}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{t("web.auth.oauth.deniedBody")}</p>
          <Link to="/login" className="mt-6 text-sm font-medium text-primary underline">
            {t("web.auth.backToLogin")}
          </Link>
        </>
      ) : mismatch ? (
        <>
          <h1 className="text-2xl font-semibold text-foreground">{t("web.auth.oauth.failedTitle")}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{t("web.auth.oauth.mismatchBody")}</p>
          <Link to="/login" className="mt-6 text-sm font-medium text-primary underline">
            {t("web.auth.backToLogin")}
          </Link>
        </>
      ) : outcome === "failed" ? (
        <>
          <h1 className="text-2xl font-semibold text-foreground">{t("web.auth.oauth.failedTitle")}</h1>
          {banner ? (
            <div className="mt-4 w-full">
              <ErrorBanner
                title={t("web.auth.errorBannerTitle")}
                description={banner}
                onDismiss={() => setBanner(null)}
              />
            </div>
          ) : null}
          <Link to="/login" className="mt-6 text-sm font-medium text-primary underline">
            {t("web.auth.backToLogin")}
          </Link>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          {window.opener ? t("web.auth.oauth.handingOff") : t("web.auth.oauth.exchanging")}
        </p>
      )}
    </main>
  );
}
