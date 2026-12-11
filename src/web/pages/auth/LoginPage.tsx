/**
 * `/login` (§2.2, FE-20). Error mapping: 401 INVALID_CREDENTIALS → neutral
 * anti-enumeration copy; 403 EMAIL_NOT_VERIFIED → verify-pending view
 * (`/verify-email?email=…`, resend 3/hour — Spec v2 §2 AC); 422 field-level
 * inline; 429 → live countdown from `Retry-After`, submit disabled until the
 * window expires; offline → banner, submit re-enabled; in-flight → spinner,
 * no double-submit, form values kept. OAuth: Google (GSI id_token) + GitHub
 * (popup, popup-blocked → full-page fallback, §2 AC-2.5). Success → admin
 * lands `/admin` (§5), everyone else honors the internal `?redirect=`
 * (open-redirect guarded) or `/` — identical pipeline via completePortalLogin.
 */
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/shared/components/ui/button";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { authFlowMessage, toApiErrorView } from "@/web/lib/errorMessages";
import { useWebAuthStore } from "@/web/auth/useWebAuthStore";
import { completePortalLogin } from "@/web/auth/postLogin";
import { OAuthButtons } from "./OAuthButtons";

export function LoginPage(): ReactNode {
  const login = useWebAuthStore((state) => state.login);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  /** §2 AC: 429 → LIVE countdown from `Retry-After`; submit locked meanwhile. */
  const [rateLimitSeconds, setRateLimitSeconds] = useState(0);
  const rateLimited = rateLimitSeconds > 0;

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
        setFieldErrors({ email: "Kiểm tra định dạng email.", password: "Kiểm tra mật khẩu." });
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
      setBanner(authFlowMessage(view));
    } finally {
      setSubmitting(false);
    }
  }

  const locked = submitting || rateLimitSeconds > 0;

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
      <h1 className="text-2xl font-semibold text-foreground">Đăng nhập ReadHead</h1>
      <p className="mt-1 text-sm text-muted-foreground">Tiếp tục quản lý đọc và AI của bạn.</p>

      {banner ? (
        <div className="mt-4">
          <ErrorBanner title="Đăng nhập chưa thành công" description={banner} onDismiss={() => setBanner(null)} />
        </div>
      ) : null}

      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
        <div>
          <label htmlFor="login-email" className="text-sm font-medium text-foreground">
            Email
          </label>
          <input
            id="login-email"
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
            Mật khẩu
          </label>
          <input
            id="login-password"
            type="password"
            autoComplete="current-password"
            required
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            className="mt-1 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            aria-invalid={Boolean(fieldErrors.password)}
          />
          {fieldErrors.password ? <p className="mt-1 text-xs text-destructive">{fieldErrors.password}</p> : null}
        </div>
        <Button type="submit" disabled={locked} className="w-full">
          {submitting
            ? "Đang đăng nhập…"
            : rateLimitSeconds > 0
              ? `Thử lại sau ${rateLimitSeconds}s…`
              : "Đăng nhập"}
        </Button>
      </form>

      <OAuthButtons />

      <div className="mt-4 flex justify-between text-sm">
        <Link to="/forgot-password" className="text-muted-foreground underline">
          Quên mật khẩu?
        </Link>
        <Link to="/register" className="font-medium text-primary underline">
          Tạo tài khoản
        </Link>
      </div>
    </main>
  );
}
