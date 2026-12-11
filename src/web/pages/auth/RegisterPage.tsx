/**
 * `/register` (§2.1, FE-38) — name/email/password/confirm form →
 * `POST /auth/register` (NEVER returns a token — the user always lands on
 * the `/verify-email` verify-pending view, "Check your inbox" + the address
 * + Resend limited to 3/hour on that page).
 *  - Password strength hint: live advisory checklist (length, mixed case,
 *    digit/symbol) — the BE remains the authority (8–72 byte UTF-8, no NUL).
 *  - `409 EMAIL_ALREADY_EXISTS` → neutral anti-enumeration copy (never
 *    "this email is taken" as a confirmed fact); field-level `422` inline
 *    attributed by the BE `field` (F-R2 — no blanket marking); in-flight
 *    keeps the form values and disables submit.
 *  - 429 → LIVE countdown from `Retry-After` (parity with /login, F-R1).
 *  - OAuth (§2.1): Google + GitHub — an OAuth identity arrives already
 *    verified, so it enters the portal via the shared post-login pipeline.
 *  - All copy flows through i18n `web.auth.*` (C18/F-R4) with the vi/en
 *    toggle in the corner.
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router-dom";
import { Eye, EyeOff } from "lucide-react";
import { apiEnvelope } from "@/shared/services/apiClient";
import { Button } from "@/shared/components/ui/button";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { authFlowMessage, toApiErrorView } from "@/web/lib/errorMessages";
import { AuthLanguageToggle } from "./AuthLanguageToggle";
import { OAuthButtons } from "./OAuthButtons";

interface RegisterResponse {
  id: string;
  email: string;
  verification_email_sent?: boolean | null;
}

function passwordChecks(password: string): Array<{ met: boolean; key: string }> {
  return [
    { met: password.length >= 8, key: "web.auth.hintLength" },
    { met: /[a-z]/.test(password) && /[A-Z]/.test(password), key: "web.auth.hintCase" },
    { met: /\d/.test(password), key: "web.auth.hintDigit" },
    { met: /[^A-Za-z0-9]/.test(password), key: "web.auth.hintSymbol" },
  ];
}

interface FieldErrors {
  name?: string;
  email?: string;
  password?: string;
  confirm?: string;
}

/** F-R2: attribute a 422 to the single BE-named field — never blanket-mark. */
function validationFieldErrors(
  field: string | null,
  t: (key: string) => string,
): { errors: FieldErrors; banner: string | null } {
  if (field === "email") return { errors: { email: t("web.auth.emailFormatError") }, banner: null };
  if (field === "password")
    return { errors: { password: t("web.auth.passwordFormatError") }, banner: null };
  if (field === "full_name")
    return { errors: { name: t("web.auth.nameFormatError") }, banner: null };
  return { errors: {}, banner: t("web.auth.errors.invalidData") };
}

export function RegisterPage(): ReactNode {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  /** §2 AC parity with /login: 429 → LIVE countdown from `Retry-After`. */
  const [rateLimitSeconds, setRateLimitSeconds] = useState(0);
  const rateLimited = rateLimitSeconds > 0;

  useEffect(() => {
    if (!rateLimited) return;
    const timer = window.setInterval(() => {
      setRateLimitSeconds((s) => (s <= 1 ? 0 : s - 1));
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [rateLimited]);

  const checks = useMemo(() => passwordChecks(password), [password]);

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (submitting || rateLimitSeconds > 0) return;
    setBanner(null);
    setFieldErrors({});
    if (password !== confirm) {
      setFieldErrors({ confirm: t("web.auth.confirmMismatch") });
      return;
    }
    setSubmitting(true);
    try {
      await apiEnvelope<RegisterResponse>("/auth/register", {
        method: "POST",
        public: true,
        json: {
          email: email.trim(),
          password,
          ...(fullName.trim() ? { full_name: fullName.trim() } : {}),
        },
      });
      // Success NEVER enters the portal — straight to the verify-pending view.
      navigate(`/verify-email?email=${encodeURIComponent(email.trim())}`, { replace: true });
    } catch (error) {
      const view = toApiErrorView(error);
      if (view.code === "VALIDATION_ERROR") {
        const routed = validationFieldErrors(view.field, t);
        setFieldErrors(routed.errors);
        if (routed.banner) setBanner(routed.banner);
        // F-L3 (a11y): move focus to the single attributed field.
        if (view.field === "full_name") nameRef.current?.focus();
        else if (view.field === "email") emailRef.current?.focus();
        else if (view.field === "password") passwordRef.current?.focus();
      }
      // 409 uses the neutral anti-enumeration copy — never confirm existence.
      // (BE answers 201-always since the F-R3 fix; this branch stays as
      // defense-in-depth for older BE builds.)
      if (view.code === "RATE_LIMIT_EXCEEDED" && (view.retryAfter ?? 0) > 0) {
        setRateLimitSeconds(Math.ceil(view.retryAfter ?? 0));
      }
      setBanner(
        (current) =>
          current ??
          (view.code === "EMAIL_ALREADY_EXISTS"
            ? t("web.auth.errors.emailMayExist")
            : authFlowMessage(view)),
      );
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
      <h1 className="text-2xl font-semibold text-foreground">{t("web.auth.registerTitle")}</h1>
      <p className="mt-1 text-sm text-muted-foreground">{t("web.auth.registerSubtitle")}</p>

      {banner ? (
        <div className="mt-4">
          <ErrorBanner
            title={t("web.auth.registerFailed")}
            description={banner}
            onDismiss={() => setBanner(null)}
          />
        </div>
      ) : null}

      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
        <div>
          <label htmlFor="register-name" className="text-sm font-medium text-foreground">
            {t("web.auth.nameLabel")}
          </label>
          <input
            id="register-name"
            ref={nameRef}
            type="text"
            maxLength={150}
            className="mt-1 w-full rounded-md border bg-background p-2"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            autoComplete="name"
            aria-invalid={Boolean(fieldErrors.name)}
          />
          {fieldErrors.name ? (
            <p className="mt-1 text-sm text-destructive" role="alert">
              {fieldErrors.name}
            </p>
          ) : null}
        </div>
        <div>
          <label htmlFor="register-email" className="text-sm font-medium text-foreground">
            {t("web.auth.emailLabel")}
          </label>
          <input
            id="register-email"
            ref={emailRef}
            type="email"
            required
            className="mt-1 w-full rounded-md border bg-background p-2"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            aria-invalid={Boolean(fieldErrors.email)}
          />
          {fieldErrors.email ? (
            <p className="mt-1 text-sm text-destructive" role="alert">
              {fieldErrors.email}
            </p>
          ) : null}
        </div>
        <div>
          <label htmlFor="register-password" className="text-sm font-medium text-foreground">
            {t("web.auth.passwordLabel")}
          </label>
          <div className="relative mt-1">
            <input
              id="register-password"
              ref={passwordRef}
              type={showPassword ? "text" : "password"}
              required
              className="w-full rounded-md border bg-background p-2 pr-10"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="new-password"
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
          {/* Advisory strength hint — BE stays the authority. */}
          <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground" data-rh-password-hint>
            {checks.map((check) => (
              <li key={check.key} className={check.met ? "text-success" : undefined}>
                {check.met ? "✓" : "○"} {t(check.key)}
              </li>
            ))}
          </ul>
          {/* Validation C8: the BE limit counts BYTES — Vietnamese diacritics
              cost 2+ bytes each, so a long-looking password can still be
              rejected. Name the real unit so the hint cannot mislead. */}
          <p className="mt-1 text-xs text-muted-foreground">{t("web.auth.byteNote")}</p>
          {fieldErrors.password ? (
            <p className="mt-1 text-sm text-destructive" role="alert">
              {fieldErrors.password}
            </p>
          ) : null}
        </div>
        <div>
          <label htmlFor="register-confirm" className="text-sm font-medium text-foreground">
            {t("web.auth.confirmPasswordLabel")}
          </label>
          <div className="relative mt-1">
            <input
              id="register-confirm"
              type={showConfirm ? "text" : "password"}
              required
              className="w-full rounded-md border bg-background p-2 pr-10"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              autoComplete="new-password"
              aria-invalid={Boolean(fieldErrors.confirm)}
            />
            <button
              type="button"
              onClick={() => setShowConfirm((v) => !v)}
              aria-label={showConfirm ? t("web.auth.hidePassword") : t("web.auth.showPassword")}
              aria-pressed={showConfirm}
              className="absolute inset-y-0 right-2 flex items-center text-muted-foreground transition hover:text-foreground"
            >
              {showConfirm ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </button>
          </div>
          {fieldErrors.confirm ? (
            <p className="mt-1 text-sm text-destructive" role="alert">
              {fieldErrors.confirm}
            </p>
          ) : null}
        </div>
        <Button type="submit" className="w-full" disabled={locked}>
          {submitting
            ? t("web.auth.creating")
            : rateLimitSeconds > 0
              ? t("web.auth.retryIn", { seconds: rateLimitSeconds })
              : t("web.auth.signUp")}
        </Button>
      </form>

      <OAuthButtons />

      <p className="mt-4 text-sm text-muted-foreground">
        {t("web.auth.hasAccount")}{" "}
        <Link to="/login" className="text-primary underline">
          {t("web.auth.signIn")}
        </Link>
      </p>
    </main>
  );
}
