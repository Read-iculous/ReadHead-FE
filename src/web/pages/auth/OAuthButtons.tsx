/**
 * OAuth buttons for /login + /register (Spec v2 §1/§2 — AC-2.1).
 *
 *  - Google: official GSI button (personalized tangent OFF, our i18n via
 *    generic `text` option). The `id_token` credential flows into the SAME
 *    store/login pipeline as the password form.
 *  - GitHub: opens the real authorize URL in a centered popup. Popup blocked
 *    (null return) → §2 AC-2.5 fallback: full-page navigation to the same URL
 *    (the callback page completes the session in that tab).
 *
 * When a provider's client id is absent from the environment the section
 * renders NOTHING for that provider (a button that 503s at the server would
 * be a worse experience than no button — BE raises SERVICE_DEGRADED).
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { authFlowMessage, toApiErrorView } from "@/web/lib/errorMessages";
import { useWebAuthStore } from "@/web/auth/useWebAuthStore";
import { completePortalLogin } from "@/web/auth/postLogin";
import {
  GITHUB_CLIENT_ID,
  GOOGLE_CLIENT_ID,
  buildGitHubAuthorizeUrl,
  consumeOAuthState,
  createOAuthState,
  exchangeGitHubCode,
  exchangeGoogleIdToken,
  getAccessToken,
  getRefreshToken,
  isOAuthCodeMessage,
  loadGoogleIdentityScript,
  type GoogleCredentialEvent,
} from "@/web/auth/oauth";

const OAUTH_STATE_MISMATCH_KEY = "web.auth.errors.oauthStateMismatch";

/** C11: how long a popup may stay open before we call it hung. */
const POPUP_TIMEOUT_MS = 120_000;
const POPUP_POLL_MS = 500;

export function OAuthButtons(): ReactNode {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const adopt = useWebAuthStore((state) => state.adoptOAuthSession);
  const googleDivRef = useRef<HTMLDivElement | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** C11: watch the popup — a closed/hung window must surface a notice. */
  const popupRef = useRef<Window | null>(null);
  const pollRef = useRef<number | null>(null);
  const messageSeenRef = useRef(false);

  const stopPopupWatch = useCallback((): void => {
    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
      pollRef.current = null;
    }
    popupRef.current = null;
  }, []);

  useEffect(() => stopPopupWatch, [stopPopupWatch]);

  const watchPopup = useCallback(
    (popup: Window): void => {
      messageSeenRef.current = false;
      popupRef.current = popup;
      const openedAt = Date.now();
      pollRef.current = window.setInterval(() => {
        if (popup.closed) {
          stopPopupWatch();
          // The callback auto-closes AFTER a successful handoff — only a
          // close that carried no message is a cancellation worth a notice.
          if (!messageSeenRef.current) setBanner(t("web.auth.oauth.popupClosed"));
          return;
        }
        if (Date.now() - openedAt > POPUP_TIMEOUT_MS) {
          stopPopupWatch();
          popup.close();
          setBanner(t("web.auth.oauth.popupTimeout"));
        }
      }, POPUP_POLL_MS);
    },
    [stopPopupWatch, t],
  );

  const finish = useCallback(
    async (error?: unknown): Promise<void> => {
      if (error) {
        setBusy(false);
        setBanner(authFlowMessage(toApiErrorView(error)));
        return;
      }
      // Both exchange helpers fill the token store; adopting resolves the
      // user and flips the store to `authed` exactly like the password form.
      const access = getAccessToken();
      const refresh = getRefreshToken();
      if (access && refresh) await adopt(access, refresh);
      await completePortalLogin(navigate, new URLSearchParams(window.location.search));
    },
    [adopt, navigate],
  );

  // GitHub popup handshake: the callback page posts the code to us.
  useEffect(() => {
    function onMessage(event: MessageEvent): void {
      if (event.origin !== window.location.origin) return;
      if (!isOAuthCodeMessage(event.data)) return;
      messageSeenRef.current = true; // the popup delivered — stop the C11 watch
      stopPopupWatch();
      if (!consumeOAuthState(event.data.state)) {
        setBanner(t(OAUTH_STATE_MISMATCH_KEY));
        return;
      }
      setBusy(true);
      exchangeGitHubCode(event.data.code)
        .then(() => finish())
        .catch((error: unknown) => finish(error));
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [finish, stopPopupWatch, t]);

  // Google: load GSI once and render the official button.
  useEffect(() => {
    if (!GOOGLE_CLIENT_ID) return;
    let cancelled = false;
    void loadGoogleIdentityScript().then((ok) => {
      if (!ok || cancelled || !googleDivRef.current) return;
      window.google?.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: (event: GoogleCredentialEvent) => {
          setBusy(true);
          exchangeGoogleIdToken(event.credential)
            .then(() => finish())
            .catch((error: unknown) => finish(error));
        },
      });
      window.google?.accounts.id.renderButton(googleDivRef.current, {
        theme: "outline",
        size: "large",
        text: "signin_with",
        width: 320,
      });
    });
    return () => {
      cancelled = true;
    };
  }, [finish]);

  function openGitHubAuthorize(): void {
    setBanner(null);
    const url = buildGitHubAuthorizeUrl(createOAuthState());
    const popup = window.open(
      url,
      "readhead-github-oauth",
      "width=600,height=720,menubar=no,toolbar=no",
    );
    if (!popup) {
      // Popup blocked → §2 AC-2.5 fallback: same navigation, full page.
      window.location.assign(url);
      return;
    }
    // C11: surface a notice when the popup dies or hangs without completing.
    watchPopup(popup);
  }

  if (!GOOGLE_CLIENT_ID && !GITHUB_CLIENT_ID) return null;

  return (
    <div className="mt-6">
      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <span className="h-px flex-1 bg-border" />
        {t("web.auth.divider")}
        <span className="h-px flex-1 bg-border" />
      </div>

      {banner ? (
        <div className="mt-4">
          <ErrorBanner
            title={t("web.auth.loginFailed")}
            description={banner}
            onDismiss={() => setBanner(null)}
          />
        </div>
      ) : null}

      {GOOGLE_CLIENT_ID ? <div ref={googleDivRef} className="mt-4 flex justify-center" /> : null}

      {GITHUB_CLIENT_ID ? (
        <button
          type="button"
          disabled={busy}
          onClick={openGitHubAuthorize}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-md border border-input bg-background px-4 py-2 text-sm font-medium text-foreground transition hover:bg-accent disabled:opacity-50"
        >
          <svg aria-hidden viewBox="0 0 16 16" className="h-4 w-4 fill-current">
            <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8" />
          </svg>
          {t("web.auth.continueWithGitHub")}
        </button>
      ) : null}
    </div>
  );
}
