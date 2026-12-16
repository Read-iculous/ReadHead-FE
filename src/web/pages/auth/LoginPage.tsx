/**
 * `/login` (§2.2, FE-20). Error mapping: 401 INVALID_CREDENTIALS → neutral
 * anti-enumeration copy; 403 EMAIL_NOT_VERIFIED → verify-pending view
 * (`/verify-email?email=…`, resend 3/hour — Spec v2 §2 AC); 422 field-level
 * inline attributed by the BE `field` (F-R2); 429 → live countdown from
 * `Retry-After`, submit disabled until the window expires; offline → banner,
 * submit re-enabled; in-flight → spinner, no double-submit, form values
 * kept. OAuth: Google (GSI id_token) + GitHub (popup, popup-blocked →
 * full-page fallback, §2 AC-2.5). Success → admin lands `/admin` (§5),
 * everyone else honors the internal `?redirect=` (open-redirect guarded) or
 * `/` — identical pipeline via completePortalLogin. Copy flows through i18n
 * `web.auth.*` (C18/F-R4) with the vi/en toggle in the corner.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Eye, EyeOff } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { authFlowMessage, toApiErrorView } from "@/web/lib/errorMessages";
import { useWebAuthStore } from "@/web/auth/useWebAuthStore";
import { completePortalLogin } from "@/web/auth/postLogin";
import { notifyExtensionLogout } from "@/web/auth/extensionHandoff";
import { AuthLanguageToggle } from "./AuthLanguageToggle";
import { OAuthButtons } from "./OAuthButtons";

/** F-R2: attribute a 422 to the single BE-named field — never blanket-mark. */
function validationFieldErrors(
  field: string | null,
  t: (key: string) => string,
): { errors: { email?: string; password?: string }; banner: string | null } {
  if (field === "email") return { errors: { email: t("web.auth.emailFormatError") }, banner: null };
  if (field === "password")
    return { errors: { password: t("web.auth.passwordFormatError") }, banner: null };
  return { errors: {}, banner: t("web.auth.errors.invalidData") };
}

export function LoginPage(): ReactNode {
  const { t } = useTranslation();
  const login = useWebAuthStore((state) => state.login);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** §2 AC: 429 → LIVE countdown from `Retry-After`; submit locked meanwhile. */
  const [rateLimitSeconds, setRateLimitSeconds] = useState(0);
  const rateLimited = rateLimitSeconds > 0;
  /** F04-C2: a successful password reset lands here with ?reset=ok — confirm
   * that every other device was signed out (BE revokes all sessions). */
  const resetDone = searchParams.get("reset") === "ok";
  /** Dual-auth (BE-29): a first-time password set signs the caller out too —
   * the fresh password must be exercised through a fresh sign-in. */
  const passwordSet = searchParams.get("password-set") === "ok";
  const forceSignOut = useWebAuthStore((state) => state.forceSignOut);
  // The BE has already revoked every session server-side by the time this
  // page mounts; purge the client store HERE, once the public /login location
  // has committed — purging from the account page would re-trigger the
  // RequireAuth bounce mid-transition and overwrite the target URL (F-L8).
  const signOutPending = searchParams.get("signout") === "1";
  useEffect(() => {
    if (!signOutPending) return;
    // L8: the revoked session is the one the extension shares — sign it out.
    const userId = useWebAuthStore.getState().user?.id ?? null;
    forceSignOut();
    if (userId) void notifyExtensionLogout(userId, "password-changed");
  }, [signOutPending, forceSignOut]);

  // F03-C6: a server-ended session (password change revoked it, ban, token
  // expired/revoked) flags this notice via the apiClient session-end hook.
  // Lazy init (NOT an effect): StrictMode's double-invoked effect would
  // consume the flag on the first pass and drop the scheduled state update
  // on the cleanup, silencing the notice. Reading in the initializer keeps
  // the notice stable across the double mount; the effect below only clears.
  const [sessionRevoked] = useState(() => {
    try {
      return sessionStorage.getItem("readhead_web_session_revoked") === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (!sessionRevoked) return;
    try {
      sessionStorage.removeItem("readhead_web_session_revoked");
    } catch {
      // private mode — the notice still shows for this visit
    }
  }, [sessionRevoked]);

  // F07-C3 (validation 10): another tab replaced the browser's stored session
  // with a different account — this tab refused the silent takeover (the
  // tokenStore sid guard) and flags this notice the same one-shot way.
  const [sessionChanged] = useState(() => {
    try {
      return sessionStorage.getItem("readhead_web_session_changed") === "1";
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (!sessionChanged) return;
    try {
      sessionStorage.removeItem("readhead_web_session_changed");
    } catch {
      // private mode — the notice still shows for this visit
    }
  }, [sessionChanged]);

  useEffect(() => {
    if (!rateLimited) return;
    const timer = window.setInterval(() => {
      setRateLimitSeconds((s) => (s <= 1 ? 0 : s - 1));
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [rateLimited]);

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (submitting || rateLimitSeconds > 0) return;
    setBanner(null);
    setFieldErrors({});
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      // FE-37 handoff + FE-38 routing — the SAME pipeline as OAuth paths.
      await completePortalLogin(navigate, searchParams);
    } catch (error) {
      const view = toApiErrorView(error);
      if (view.code === "VALIDATION_ERROR") {
        const routed = validationFieldErrors(view.field, t);
        setFieldErrors(routed.errors);
        if (routed.banner) setBanner(routed.banner);
        // F-L3 (a11y): move focus to the single attributed field.
        if (view.field === "email") emailRef.current?.focus();
        else if (view.field === "password") passwordRef.current?.focus();
      }
      if (view.code === "INVALID_CREDENTIALS") {
        // F-L2 (spec §2.2): wipe the rejected password, keep the email.
        setPassword("");
      }
      if (view.code === "EMAIL_NOT_VERIFIED") {
        // §2 AC: verify-pending view — never a generic error banner. The
        // existing /verify-email view names the inbox and offers Resend.
        navigate(`/verify-email?email=${encodeURIComponent(email.trim())}`, { replace: true });
        return;
      }
      if (view.code === "RATE_LIMIT_EXCEEDED" && (view.retryAfter ?? 0) > 0) {
        setRateLimitSeconds(Math.ceil(view.retryAfter ?? 0));
      }
      setBanner((current) => current ?? authFlowMessage(view));
    } finally {
      setSubmitting(false);
    }
  }

  const locked = submitting || rateLimitSeconds > 0;

  return (
    <main className="relative mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
      <div className="absolute right-4 top-4">
        <AuthLanguageToggle />
      </div>
      <h1 className="text-2xl font-semibold text-foreground">{t("web.auth.loginTitle")}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{t("web.auth.loginSubtitle")}</p>

      {sessionRevoked ? (
        <p
          role="alert"
          data-rh-session-revoked
          className="mt-4 rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-foreground"
        >
          {t("web.auth.sessionRevoked")}
        </p>
      ) : null}

      {sessionChanged ? (
        <p
          role="alert"
          data-rh-session-changed
          className="mt-4 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-foreground"
        >
          {t("web.auth.sessionChanged")}
        </p>
      ) : null}

      {resetDone ? (
        <p
          role="status"
          className="mt-4 rounded-md border border-green-600/40 bg-green-500/10 px-3 py-2 text-sm text-foreground"
        >
          {t("web.auth.resetDone")}
        </p>
      ) : null}

      {passwordSet ? (
        <p
          role="status"
          className="mt-4 rounded-md border border-green-600/40 bg-green-500/10 px-3 py-2 text-sm text-foreground"
        >
          {t("web.auth.passwordSetDone")}
        </p>
      ) : null}

      {banner ? (
        <div className="mt-4">
          <ErrorBanner
            title={t("web.auth.loginFailed")}
            description={banner}
            onDismiss={() => setBanner(null)}
          />
        </div>
      ) : null}

      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
        <div>
          <label htmlFor="login-email" className="text-sm font-medium text-foreground">
            {t("web.auth.emailLabel")}
          </label>
          <input
            id="login-email"
            ref={emailRef}
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            aria-invalid={Boolean(fieldErrors.email)}
          />
          {fieldErrors.email ? <p className="mt-1 text-xs text-destructive">{fieldErrors.email}</p> : null}
        </div>
        <div>
          <label htmlFor="login-password" className="text-sm font-medium text-foreground">
            {t("web.auth.passwordLabel")}
          </label>
          <div className="relative mt-1">
            <input
              id="login-password"
              ref={passwordRef}
              type={showPassword ? "text" : "password"}
              autoComplete="current-password"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full rounded-md border border-input bg-background px-3 py-2 pr-10 text-sm"
              aria-invalid={Boolean(fieldErrors.password)}
            />
            <button
              type="button"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? t("web.auth.hidePassword") : t("web.auth.showPassword")}
              aria-pressed={showPassword}
              className="absolute inset-y-0 right-2 flex items-center text-muted-foreground transition hover:text-foreground"
            >
              {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {fieldErrors.password ? <p className="mt-1 text-xs text-destructive">{fieldErrors.password}</p> : null}
        </div>
        <Button type="submit" disabled={locked} className="w-full">
          {submitting
            ? t("web.auth.loggingIn")
            : rateLimitSeconds > 0
              ? rateLimitSeconds >= 90
                ? t("web.auth.retryInMinutes", { minutes: Math.ceil(rateLimitSeconds / 60) })
                : t("web.auth.retryIn", { seconds: rateLimitSeconds })
              : t("web.auth.signIn")}
        </Button>
      </form>

      <OAuthButtons />

      <div className="mt-4 flex justify-between text-sm">
        <Link to="/forgot-password" className="text-muted-foreground underline">
          {t("web.auth.forgotPassword")}
        </Link>
        <Link to="/register" className="font-medium text-primary underline">
          {t("web.auth.signUp")}
        </Link>
      </div>
    </main>
  );
}
