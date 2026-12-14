/**
 * `/verify-email` (§2.4, FE-20). With `?token=` → `POST /auth/verify-email`
 * (neutral success is meaningful here: the envelope carries the message).
 * Without a token → verify-pending state ("Check your inbox") with a Resend
 * button (limit 3/session). NEVER auto-enter the portal from this page.
 * Copy flows through i18n `web.auth.verify.*` (C18/F-R4).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { Link, useSearchParams } from "react-router-dom";
import { Button } from "@/shared/components/ui/button";
import { apiEnvelope } from "@/shared/services/apiClient";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { authFlowMessage, toApiErrorView } from "@/web/lib/errorMessages";

const RESEND_LIMIT = 3;
/** F05-C9: "Verifying…" is bounded — a hung server must land in the failed
 * state (with a retry path) instead of spinning forever. */
const VERIFY_TIMEOUT_MS = 15_000;

function withTimeout<T>(promise: Promise<T>): Promise<T> {
  return Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("verify-timeout")), VERIFY_TIMEOUT_MS),
    ),
  ]);
}

interface VerifyResponse {
  verified: boolean;
}

export function VerifyEmailPage(): ReactNode {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token");
  // Register success (FE-38 §2.1) deep-links here with the address so the
  // pending view can name the inbox to check; resend then targets it.
  const email = searchParams.get("email") ?? "";

  const [state, setState] = useState<"verifying" | "ok" | "failed" | "pending">(
    token ? "verifying" : "pending",
  );
  const [banner, setBanner] = useState<string | null>(null);
  const [resends, setResends] = useState(0);
  const [resendNote, setResendNote] = useState<string | null>(null);
  const ranRef = useRef(false);

  useEffect(() => {
    if (!token || ranRef.current) return;
    ranRef.current = true; // StrictMode: verify consumes a one-time token — run once
    withTimeout(
      apiEnvelope<VerifyResponse>("/auth/verify-email", {
        method: "POST",
        public: true,
        json: { token },
      }),
    )
      .then((result) => {
        setState(result.data?.verified ? "ok" : "failed");
      })
      .catch((error: unknown) => {
        setBanner(authFlowMessage(toApiErrorView(error)));
        setState("failed");
      });
  }, [token]);

  async function resend(): Promise<void> {
    if (resends >= RESEND_LIMIT) return;
    setResendNote(null);
    try {
      await withTimeout(
        apiEnvelope("/auth/verify-email/resend", {
          method: "POST",
          public: true,
          json: email ? { email } : {},
        }),
      );
      setResends((n) => n + 1);
      setResendNote(t("web.auth.verify.resent"));
    } catch (error) {
      setResendNote(authFlowMessage(toApiErrorView(error)));
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col items-center justify-center px-6 text-center">
      {state === "verifying" ? (
        <p className="text-sm text-muted-foreground">{t("web.auth.verify.verifying")}</p>
      ) : null}
      {state === "ok" ? (
        <>
          <h1 className="text-2xl font-semibold text-foreground">{t("web.auth.verify.verifiedTitle")}</h1>
          <p className="mt-2 text-sm text-muted-foreground">{t("web.auth.verify.verifiedBody")}</p>
          <Button asChild className="mt-6">
            <Link to="/login">{t("web.auth.verify.goLogin")}</Link>
          </Button>
        </>
      ) : null}
      {state === "failed" || state === "pending" ? (
        <>
          <h1 className="text-2xl font-semibold text-foreground">{t("web.auth.verify.pendingTitle")}</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {state === "failed"
              ? t("web.auth.verify.linkInvalid")
              : email
                ? t("web.auth.verify.sentTo", { email })
                : t("web.auth.verify.sent")}
          </p>
          {banner ? (
            <div className="mt-4 w-full">
              <ErrorBanner
                title={t("web.auth.errorBannerTitle")}
                description={banner}
                onDismiss={() => setBanner(null)}
              />
            </div>
          ) : null}
          {resendNote ? <p className="mt-3 text-xs text-muted-foreground">{resendNote}</p> : null}
          <Button
            variant="outline"
            className="mt-6"
            disabled={resends >= RESEND_LIMIT}
            onClick={() => void resend()}
          >
            {resends >= RESEND_LIMIT
              ? t("web.auth.verify.resendExhausted")
              : t("web.auth.verify.resendLeft", { remaining: RESEND_LIMIT - resends })}
          </Button>
          <Link to="/login" className="mt-4 text-sm text-muted-foreground underline">
            {t("web.auth.backToLogin")}
          </Link>
        </>
      ) : null}
    </main>
  );
}
