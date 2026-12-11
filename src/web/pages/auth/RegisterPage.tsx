/**
 * `/register` (§2.1, FE-38) — name/email/password/confirm form →
 * `POST /auth/register` (NEVER returns a token — the user always lands on
 * the `/verify-email` verify-pending view, "Check your inbox" + the address
 * + Resend limited to 3/hour on that page).
 *  - Password strength hint: live advisory checklist (length, mixed case,
 *    digit/symbol) — the BE remains the authority (8–72 byte UTF-8, no NUL).
 *  - `409 EMAIL_ALREADY_EXISTS` → neutral anti-enumeration copy (never
 *    "this email is taken" as a confirmed fact); field-level `422` inline;
 *    in-flight keeps the form values and disables submit.
 *  - OAuth (§2.1): Google + GitHub — an OAuth identity arrives already
 *    verified, so it enters the portal via the shared post-login pipeline.
 */
import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { apiEnvelope } from "@/shared/services/apiClient";
import { Button } from "@/shared/components/ui/button";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { authFlowMessage, toApiErrorView } from "@/web/lib/errorMessages";
import { OAuthButtons } from "./OAuthButtons";

interface RegisterResponse {
  id: string;
  email: string;
  verification_email_sent?: boolean | null;
}

function passwordChecks(password: string): Array<{ met: boolean; label: string }> {
  return [
    { met: password.length >= 8, label: "Ít nhất 8 ký tự" },
    { met: /[a-z]/.test(password) && /[A-Z]/.test(password), label: "Có cả chữ hoa và chữ thường" },
    { met: /\d/.test(password), label: "Có ít nhất một chữ số" },
    { met: /[^A-Za-z0-9]/.test(password), label: "Có ít nhất một ký tự đặc biệt" },
  ];
}

export function RegisterPage(): ReactNode {
  const navigate = useNavigate();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string; confirm?: string }>({});
  const [banner, setBanner] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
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
      setFieldErrors({ confirm: "Mật khẩu nhập lại chưa khớp." });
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
        setFieldErrors({ email: "Kiểm tra định dạng email.", password: "Mật khẩu chưa đạt yêu cầu (8–72 byte)." });
      }
      // 409 uses the neutral anti-enumeration copy — never confirm existence.
      // (BE answers 201-always since the F-R3 fix; this branch stays as
      // defense-in-depth for older BE builds.)
      if (view.code === "RATE_LIMIT_EXCEEDED" && (view.retryAfter ?? 0) > 0) {
        setRateLimitSeconds(Math.ceil(view.retryAfter ?? 0));
      }
      setBanner(
        view.code === "EMAIL_ALREADY_EXISTS"
          ? "Một tài khoản với email này có thể đã tồn tại — thử đăng nhập hoặc đặt lại mật khẩu."
          : authFlowMessage(view),
      );
    } finally {
      setSubmitting(false);
    }
  }

  const locked = submitting || rateLimitSeconds > 0;

  return (
    <main className="mx-auto flex min-h-screen max-w-sm flex-col justify-center px-6">
      <h1 className="text-2xl font-semibold text-foreground">Tạo tài khoản ReadHead</h1>
      <p className="mt-1 text-sm text-muted-foreground">Đồng bộ đọc, highlight và AI giữa các thiết bị.</p>

      {banner ? (
        <div className="mt-4">
          <ErrorBanner title="Đăng ký chưa thành công" description={banner} onDismiss={() => setBanner(null)} />
        </div>
      ) : null}

      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
        <div>
          <label htmlFor="register-name" className="text-sm font-medium text-foreground">
            Tên hiển thị (tùy chọn)
          </label>
          <input
            id="register-name"
            type="text"
            maxLength={150}
            className="mt-1 w-full rounded-md border bg-background p-2"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            autoComplete="name"
          />
        </div>
        <div>
          <label htmlFor="register-email" className="text-sm font-medium text-foreground">
            Email
          </label>
          <input
            id="register-email"
            type="email"
            required
            className="mt-1 w-full rounded-md border bg-background p-2"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
          />
          {fieldErrors.email ? (
            <p className="mt-1 text-sm text-destructive" role="alert">
              {fieldErrors.email}
            </p>
          ) : null}
        </div>
        <div>
          <label htmlFor="register-password" className="text-sm font-medium text-foreground">
            Mật khẩu
          </label>
          <input
            id="register-password"
            type="password"
            required
            className="mt-1 w-full rounded-md border bg-background p-2"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="new-password"
          />
          {/* Advisory strength hint — BE stays the authority. */}
          <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground" data-rh-password-hint>
            {checks.map((check) => (
              <li key={check.label} className={check.met ? "text-success" : undefined}>
                {check.met ? "✓" : "○"} {check.label}
              </li>
            ))}
          </ul>
          {/* Validation C8: the BE limit counts BYTES — Vietnamese diacritics
              cost 2+ bytes each, so a long-looking password can still be
              rejected. Name the real unit so the hint cannot mislead. */}
          <p className="mt-1 text-xs text-muted-foreground">
            Giới hạn 8–72 byte: ký tự có dấu (tiếng Việt) tính nhiều byte hơn ký tự ASCII.
          </p>
          {fieldErrors.password ? (
            <p className="mt-1 text-sm text-destructive" role="alert">
              {fieldErrors.password}
            </p>
          ) : null}
        </div>
        <div>
          <label htmlFor="register-confirm" className="text-sm font-medium text-foreground">
            Nhập lại mật khẩu
          </label>
          <input
            id="register-confirm"
            type="password"
            required
            className="mt-1 w-full rounded-md border bg-background p-2"
            value={confirm}
            onChange={(e) => setConfirm(e.target.value)}
            autoComplete="new-password"
          />
          {fieldErrors.confirm ? (
            <p className="mt-1 text-sm text-destructive" role="alert">
              {fieldErrors.confirm}
            </p>
          ) : null}
        </div>
        <Button type="submit" className="w-full" disabled={locked}>
          {submitting
            ? "Đang tạo tài khoản…"
            : rateLimitSeconds > 0
              ? `Thử lại sau ${rateLimitSeconds}s…`
              : "Tạo tài khoản"}
        </Button>
      </form>

      <OAuthButtons />

      <p className="mt-4 text-sm text-muted-foreground">
        Đã có tài khoản?{" "}
        <Link to="/login" className="text-primary underline">
          Đăng nhập
        </Link>
      </p>
    </main>
  );
}
