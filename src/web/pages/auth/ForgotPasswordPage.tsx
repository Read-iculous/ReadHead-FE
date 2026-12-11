/**
 * `/forgot-password` (§2.3, FE-20). Success is ALWAYS the neutral
 * anti-enumeration message (the endpoint never reveals account existence);
 * 429 → countdown message; offline → banner. Copy flows through i18n
 * `web.auth.forgot.*` (C18/F-R4).
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import { Button } from "@/shared/components/ui/button";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { api } from "@/shared/services/apiClient";
import { authFlowMessage, toApiErrorView } from "@/web/lib/errorMessages";
import { AuthLanguageToggle } from "./AuthLanguageToggle";

export function ForgotPasswordPage(): ReactNode {
  const { t } = useTranslation();
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (submitting) return;
    setBanner(null);
    setSubmitting(true);
    try {
      await api("/auth/forgot-password", { method: "POST", public: true, json: { email: email.trim() } });
      setSent(true);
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
      <h1 className="text-2xl font-semibold text-foreground">{t("web.auth.forgot.title")}</h1>
      {sent ? (
        <p className="mt-3 text-sm text-muted-foreground">{t("web.auth.forgot.sent")}</p>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted-foreground">{t("web.auth.forgot.subtitle")}</p>
          {banner ? (
            <div className="mt-4">
              <ErrorBanner
                title={t("web.auth.errorBannerTitle")}
                description={banner}
                onDismiss={() => setBanner(null)}
              />
            </div>
          ) : null}
          <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
            <div>
              <label htmlFor="forgot-email" className="text-sm font-medium text-foreground">
                {t("web.auth.emailLabel")}
              </label>
              <input
                id="forgot-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              />
            </div>
            <Button type="submit" disabled={submitting} className="w-full">
              {submitting ? t("web.auth.forgot.sending") : t("web.auth.forgot.submit")}
            </Button>
          </form>
        </>
      )}
      <Link to="/login" className="mt-4 text-sm text-muted-foreground underline">
        {t("web.auth.backToLogin")}
      </Link>
    </main>
  );
}
