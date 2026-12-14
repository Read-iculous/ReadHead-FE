/**
 * `/reset-password` (§2.3, FE-20) — `?token=` + new password ×2 →
 * `POST /auth/reset-password`. Success → `/login` with a confirmation;
 * invalid/expired token → specific error with a forgot-password link.
 * Copy flows through i18n `web.auth.reset.*` (C18/F-R4).
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/shared/components/ui/button";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { api } from "@/shared/services/apiClient";
import { authFlowMessage, toApiErrorView } from "@/web/lib/errorMessages";
import { AuthLanguageToggle } from "./AuthLanguageToggle";

export function ResetPasswordPage(): ReactNode {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token");
  const navigate = useNavigate();

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (submitting) return;
    setLocalError(null);
    setBanner(null);
    if (!token) {
      setBanner(t("web.auth.reset.linkInvalid"));
      return;
    }
    if (password !== confirm) {
      setLocalError(t("web.auth.reset.confirmMismatch"));
      return;
    }
    setSubmitting(true);
    try {
      await api("/auth/reset-password", {
        method: "POST",
        public: true,
        json: { token, new_password: password },
      });
      navigate("/login?reset=ok", { replace: true });
    } catch (error) {
      setBanner(authFlowMessage(toApiErrorView(error)));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="relative mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
      <div className="absolute right-4 top-4">
        <AuthLanguageToggle />
      </div>
      <h1 className="text-2xl font-semibold text-foreground">{t("web.auth.reset.title")}</h1>
      {banner ? (
        <div className="mt-4">
          <ErrorBanner
            title={t("web.auth.reset.failed")}
            description={banner}
            onDismiss={() => setBanner(null)}
          />
        </div>
      ) : null}
      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
        <div>
          <label htmlFor="reset-password" className="text-sm font-medium text-foreground">
            {t("web.auth.reset.newPasswordLabel")}
          </label>
          <input
            id="reset-password"
            type="password"
            autoComplete="new-password"
            required
            minLength={8}
            maxLength={72}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label htmlFor="reset-confirm" className="text-sm font-medium text-foreground">
            {t("web.auth.reset.confirmLabel")}
          </label>
          <input
            id="reset-confirm"
            type="password"
            autoComplete="new-password"
            required
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
          {localError ? <p className="mt-1 text-xs text-destructive">{localError}</p> : null}
        </div>
        <Button type="submit" disabled={submitting} className="w-full">
          {submitting ? t("web.auth.reset.saving") : t("web.auth.reset.submit")}
        </Button>
      </form>
      <Link to="/forgot-password" className="mt-4 text-sm text-muted-foreground underline">
        {t("web.auth.reset.requestNewLink")}
      </Link>
    </main>
  );
}
