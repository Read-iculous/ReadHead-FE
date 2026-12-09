/**
 * `/login` (§2.2, FE-20). Error mapping: 401 INVALID_CREDENTIALS → neutral
 * anti-enumeration copy; 422 field-level inline; 429 → countdown, disable
 * submit; offline → banner, disable submit; in-flight → spinner, no
 * double-submit, form values kept. Success → admin lands `/admin` (§5),
 * everyone else honors the internal `?redirect=` (open-redirect guarded)
 * or `/dashboard`.
 */
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Button } from "@/shared/components/ui/button";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { authFlowMessage, toApiErrorView } from "@/web/lib/errorMessages";
import { safeInternalRedirect } from "@/web/guards/RequireAuth";
import { attemptHandoffToExtension } from "@/web/auth/extensionHandoff";
import { useWebAuthStore } from "@/web/auth/useWebAuthStore";

export function LoginPage(): ReactNode {
  const login = useWebAuthStore((state) => state.login);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (submitting) return;
    setBanner(null);
    setFieldErrors({});
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      // FE-37 (§2.6): right after a successful sign-in, hand the token pair
      // to the extension. Best-effort + short timeout; a missing extension
      // stays SILENT (no handoff UI), a delivery failure with the extension
      // present lands on the web-accessible handoff page instead of the
      // portal (restricted to the portal origin in the manifest).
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
    } catch (error) {
      const view = toApiErrorView(error);
      if (view.code === "VALIDATION_ERROR") {
        setFieldErrors({ email: "Kiểm tra định dạng email.", password: "Kiểm tra mật khẩu." });
      }
      setBanner(authFlowMessage(view));
    } finally {
      setSubmitting(false);
    }
  }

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
        <Button type="submit" disabled={submitting} className="w-full">
          {submitting ? "Đang đăng nhập…" : "Đăng nhập"}
        </Button>
      </form>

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
