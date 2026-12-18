/**
 * `/account` (§4.1, FE-20) — profile & account management.
 * - Change email: requires the CURRENT password; success flips the account to
 *   "Unverified" (resend notice shown); `409 EMAIL_ALREADY_EXISTS` surfaces
 *   INLINE (never a generic 400).
 * - Change password: `PATCH /users/me/password`; `401 INVALID_CREDENTIALS`,
 *   `400 NO_PASSWORD_SET` (reset-link guidance), `422` field errors; success
 *   KEEPS this device signed in and explains other devices were signed out.
 * - Delete account: password challenge for password accounts (OAuth-only
 *   accounts skip it); success → full sign-out → `/goodbye`.
 */
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { PortalNav } from "@/web/pages/PortalNav";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/shared/components/ui/button";
import { Badge } from "@/shared/components/ui/badge";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { toast } from "@/shared/components/ui/use-toast";
import { ApiError } from "@/shared/services/apiClient";
import { useWebAuthStore } from "@/web/auth/useWebAuthStore";
import { notifyExtensionLogout } from "@/web/auth/extensionHandoff";
import { deleteAccount, patchMe, patchPassword, resendVerificationEmail } from "@/web/services/webPortalService";
import { accountChangeMessage, toApiErrorView } from "@/web/lib/errorMessages";
import { SystemFeedbackSection } from "@/web/pages/account/SystemFeedbackSection";

function isPasswordAccount(user: { has_password?: boolean; linked_accounts: string[] } | null): boolean {
  // Dual-auth (BE-29): the profile carries an explicit has_password flag.
  // Fall back to the old heuristic (no linked provider ⇒ password account)
  // while older cached profiles are still in flight.
  if (user === null) return false;
  return user.has_password ?? user.linked_accounts.length === 0;
}

/** F04-C2: the BE enforces a FIXED one-hour email budget of 3 resends per
 * address (limiter.enforce_email_budget — shared with forgot-password). The
 * page mirrors it client-side so the 4th click never leaves the page:
 * sessionStorage keeps the per-hour count across reloads and the countdown
 * always targets the top of the current fixed window. */
const RESEND_LIMIT = 3;
const RESEND_WINDOW_MS = 3_600_000;

function resendWindow(): number {
  return Math.floor(Date.now() / RESEND_WINDOW_MS);
}

function loadResendBudget(): number {
  try {
    const raw = sessionStorage.getItem("readhead_web_resend_budget");
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as { window: number; count: number };
    return parsed.window === resendWindow() ? parsed.count : 0;
  } catch {
    return 0;
  }
}

function storeResendBudget(count: number): void {
  try {
    sessionStorage.setItem(
      "readhead_web_resend_budget",
      JSON.stringify({ window: resendWindow(), count }),
    );
  } catch {
    // private mode — the count lives only for this mount
  }
}

export function AccountSettingsPage(): ReactNode {
  const user = useWebAuthStore((state) => state.user);
  const refreshUser = useWebAuthStore((state) => state.refreshUser);
  const forceSignOut = useWebAuthStore((state) => state.forceSignOut);
  const navigate = useNavigate();

  // --- change email ---
  const [newEmail, setNewEmail] = useState("");
  const [emailPassword, setEmailPassword] = useState("");
  const [emailError, setEmailError] = useState<string | null>(null);
  // F02-C3/C4: field-attributed inline errors — rendered DIRECTLY under the
  // offending input (BE envelope `field`: "current_password" | "email").
  const [emailFieldError, setEmailFieldError] = useState<string | null>(null);
  const [emailPasswordFieldError, setEmailPasswordFieldError] = useState<string | null>(null);
  // F02-C1: the USR-03 verify-pending grace region keeps the address that was
  // just requested so the copy can name it exactly.
  const [pendingEmail, setPendingEmail] = useState<string | null>(null);

  // F04-C3 (owner 2026-12-12): the verified badge refetches the profile when
  // the tab regains focus (e.g. after verifying in another tab). Throttled —
  // `/users/me` shares the strict 12/min auth bucket. Listens to BOTH
  // window focus and visibilitychange: Chromium fires visibilitychange
  // reliably on tab switches even when the OS-level window focus never
  // changed (bringToFront / tab switch inside a focused browser window).
  const lastFocusRefresh = useRef(0);
  useEffect(() => {
    function onFocus(): void {
      const now = Date.now();
      if (now - lastFocusRefresh.current < 30_000) return;
      lastFocusRefresh.current = now;
      void refreshUser();
    }
    function onVisibility(): void {
      if (document.visibilityState === "visible") onFocus();
    }
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [refreshUser]);

  const changeEmail = useMutation({
    mutationFn: () =>
      // F02-C5: OAuth-only accounts omit `current_password` entirely — an
      // empty string would trip the BE min_length=1 validation (§3.5 skip).
      patchMe({
        email: newEmail.trim(),
        ...(isPasswordAccount(user) ? { current_password: emailPassword } : {}),
      }),
    onSuccess: async () => {
      setEmailError(null);
      setEmailFieldError(null);
      setEmailPasswordFieldError(null);
      setPendingEmail(newEmail.trim());
      setNewEmail("");
      setEmailPassword("");
      await refreshUser();
      toast({
        variant: "success",
        title: "Đã đổi email — tài khoản chuyển sang trạng thái chưa xác thực.",
        description: "Hãy kiểm tra hộp thư để xác thực email mới.",
      });
    },
    onError: (error: unknown) => {
      const view = toApiErrorView(error);
      setEmailError(accountChangeMessage(view));
      // F02-C3/C4: attribute the message to the offending slot.
      if (view.field === "current_password") setEmailPasswordFieldError(accountChangeMessage(view));
      else if (view.code === "EMAIL_ALREADY_EXISTS" || view.field === "email")
        setEmailFieldError(accountChangeMessage(view));
    },
  });

  // --- change password ---
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);
  // F03-C2: field-attributed inline errors (wrong current password under the
  // current field; BE 422 new_password under the new field).
  const [passwordFieldErrors, setPasswordFieldErrors] = useState<{ current?: string; new?: string }>({});
  // F03-C5 (client-side confirm mismatch) + F03-C4 (owner 2026-12-12: identical
  // new password is ALLOWED but needs an explicit second click to confirm).
  const [passwordNotice, setPasswordNotice] = useState<string | null>(null);
  const [samePasswordConfirmed, setSamePasswordConfirmed] = useState(false);

  const changePassword = useMutation({
    mutationFn: () =>
      patchPassword(isPasswordAccount(user) ? currentPassword : null, newPassword),
    onSuccess: () => {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordError(null);
      setPasswordFieldErrors({});
      setPasswordNotice(null);
      setSamePasswordConfirmed(false);
      if (!isPasswordAccount(user)) {
        // First-time set (dual-auth, owner 2026-12-11): the BE signs the
        // caller out server-side — the fresh password must be exercised
        // through a fresh sign-in, and the cached profile (has_password) is
        // stale the moment the flag flips. Navigate to /login and let THAT
        // page purge the store on mount (LoginPage reads `signout=1`) —
        // signing out here re-triggers the RequireAuth bounce mid-transition
        // and overwrites the target URL (F-L8 race, harder variant).
        navigate("/login?password-set=ok&signout=1", { replace: true });
        return;
      }
      toast({
        variant: "success",
        title: "Đã đổi mật khẩu.",
        description: "Thiết bị này vẫn đăng nhập; các thiết bị khác đã bị đăng xuất.",
      });
    },
    onError: (error: unknown) => {
      const view = toApiErrorView(error);
      setPasswordError(accountChangeMessage(view));
      // F03-C2: attribute to the offending slot (BE sets no `field` on the
      // 401 — the change-password INVALID_CREDENTIALS IS the current-password
      // check; 422 VALIDATION_ERROR carries field="new_password").
      if (view.code === "INVALID_CREDENTIALS") {
        setPasswordFieldErrors({ current: accountChangeMessage(view) });
      } else if (view.field === "new_password" || view.field === "current_password") {
        setPasswordFieldErrors(
          view.field === "new_password"
            ? { new: accountChangeMessage(view) }
            : { current: accountChangeMessage(view) },
        );
      }
    },
  });

  // --- delete account ---
  const [deletePassword, setDeletePassword] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  // F05-C3: wrong password surfaces INLINE under the dialog field and the
  // confirm form stays open with its state intact.
  const [deleteFieldError, setDeleteFieldError] = useState<string | null>(null);

  // --- sign out (owner 2026-12-16: logout lives HERE, at the bottom of the
  // Account page — removed from the shared PortalNav navbar) ---
  const [pending, setPending] = useState(false);
  const logout = useWebAuthStore((state) => state.logout);
  async function onLogout(): Promise<void> {
    setPending(true);
    try {
      // Revokes the server session (the extension shares this session id, so
      // its refresh dies too) and purges the local tokens; RequireAuth takes
      // over. /login is committed explicitly to avoid a protected-page flash.
      await logout();
    } finally {
      setPending(false);
      navigate("/login");
    }
  }

  const removeAccount = useMutation({
    mutationFn: () => deleteAccount(isPasswordAccount(user) ? deletePassword : null),
    onSuccess: () => {
      // F-L8 (validation F06-C1): the router commits navigations inside a
      // transition while the auth store re-renders synchronously — signing
      // out in the same tick lets RequireAuth bounce the still-mounted
      // /account route to /login BEFORE /goodbye ever renders. Commit the
      // (public) /goodbye location first, THEN flip the store to `anon`.
      navigate("/goodbye", { replace: true });
      setTimeout(() => forceSignOut(), 0);
      // L8: the account is gone — the extension must not keep showing it.
      if (user?.id) void notifyExtensionLogout(user.id, "account-deleted");
    },
    onError: (error: unknown) => {
      const view = toApiErrorView(error);
      if (view.code === "INVALID_CREDENTIALS") {
        // F05-C3: inline under the password field, dialog stays open.
        setDeleteFieldError(accountChangeMessage(view));
        return;
      }
      toast({ variant: "destructive", title: accountChangeMessage(view) });
    },
  });

  // --- resend verification (F04) ---
  const [resendCount, setResendCount] = useState(loadResendBudget);
  const resendBlocked = resendCount >= RESEND_LIMIT;
  const [resendWaitSeconds, setResendWaitSeconds] = useState(0);
  useEffect(() => {
    if (!resendBlocked) return;
    const tick = (): void =>
      setResendWaitSeconds(Math.ceil((RESEND_WINDOW_MS - (Date.now() % RESEND_WINDOW_MS)) / 1000));
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [resendBlocked]);

  async function resendVerification(): Promise<void> {
    try {
      // F04-C1 fix: authenticated call — the router resolves the caller's
      // current (pending) address via email_for_principal and actually
      // dispatches. The previous `public: true` call with no body was answered
      // neutrally WITHOUT sending anything (§2.7.1 anti-enumeration path).
      await resendVerificationEmail();
      setResendCount((count) => {
        const next = count + 1;
        storeResendBudget(next);
        return next;
      });
      toast({ variant: "success", title: "Đã gửi lại email xác thực." });
    } catch (error) {
      if (error instanceof ApiError && error.code === "RATE_LIMIT_EXCEEDED") {
        // F04-C2: sync the local budget with the BE fixed window — the 4th
        // call was denied, so lock the button and count down with Retry-After.
        setResendCount(RESEND_LIMIT);
        storeResendBudget(RESEND_LIMIT);
        toast({
          variant: "destructive",
          title: `Bạn đã đạt giới hạn ${RESEND_LIMIT} lần gửi email/giờ. Thử lại sau ${Math.ceil((error.retryAfter ?? 60) / 60)} phút.`,
        });
      } else {
        toast({ variant: "destructive", title: toApiErrorView(error).detail });
      }
    }
  }

  function onEmailSubmit(event: FormEvent): void {
    event.preventDefault();
    setEmailFieldError(null);
    setEmailPasswordFieldError(null);
    // F02-C6: re-requesting the CURRENT address is a no-op on the BE (the
    // change guard compares against user.email) — block it client-side.
    if (newEmail.trim().toLowerCase() === (user?.email ?? "").toLowerCase()) {
      setEmailFieldError("Email mới trùng với email hiện tại của bạn.");
      return;
    }
    changeEmail.mutate();
  }

  function onPasswordSubmit(event: FormEvent): void {
    event.preventDefault();
    setPasswordFieldErrors({});
    if (isPasswordAccount(user)) {
      // F03-C5: the confirm field must match — blocked client-side, no request.
      if (newPassword !== confirmPassword) {
        setPasswordNotice("Xác nhận mật khẩu không khớp với mật khẩu mới.");
        return;
      }
      // F03-C2: the 8–72 BYTE rule checked client-side (UTF-8 bytes, not
      // characters — Vietnamese diacritics count double) with an explicit
      // message instead of the browser's generic native hint.
      const bytes = new TextEncoder().encode(newPassword).length;
      if (bytes < 8 || bytes > 72) {
        setPasswordNotice(
          bytes < 8
            ? `Mật khẩu mới quá ngắn: tối thiểu 8 byte (đang có ${bytes} byte).`
            : `Mật khẩu mới quá dài: tối đa 72 byte (đang có ${bytes} byte).`,
        );
        return;
      }
      // F03-C4 (owner): identical new password is allowed, but requires one
      // explicit extra confirmation click ("allow + inline warning").
      if (newPassword === currentPassword && !samePasswordConfirmed) {
        setSamePasswordConfirmed(true);
        setPasswordNotice(
          "Mật khẩu mới trùng với mật khẩu hiện tại. Bấm \"Đổi mật khẩu\" lần nữa để xác nhận.",
        );
        return;
      }
    }
    setSamePasswordConfirmed(false);
    setPasswordNotice(null);
    changePassword.mutate();
  }

  function onDeleteSubmit(event: FormEvent): void {
    event.preventDefault();
    setDeleteFieldError(null);
    removeAccount.mutate();
  }

  if (!user) return null; // RequireAuth guarantees a user

  return (
    <main className="mx-auto max-w-4xl px-6 pb-10 pt-4">
      <PortalNav />
      <header className="space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-semibold text-foreground">Tài khoản</h1>
            <p className="mt-1 text-sm text-muted-foreground">{user.email}</p>
          </div>
          <div className="flex items-center gap-2">
            {/* F01-C2: response-only avatar — display only, there is NO upload
                surface anywhere on the page (BE has no upload API). */}
            {user.avatar_url ? (
              <img
                src={user.avatar_url}
                alt={`Avatar của ${user.email}`}
                className="h-10 w-10 rounded-full border border-border object-cover"
                data-rh-avatar
              />
            ) : null}
            {user.is_verified ? (
              <Badge variant="default">Đã xác thực</Badge>
            ) : (
              <Badge variant="destructive">Chưa xác thực</Badge>
            )}
            {user.role === "admin" ? <Badge variant="secondary">Admin</Badge> : null}
          </div>
        </div>
      </header>

      {!user.is_verified ? (
        <div className="mt-4 rounded-md border border-border bg-card p-3 text-sm">
          Email chưa được xác thực.{" "}
          {resendBlocked ? (
            <span data-rh-resend-locked className="text-muted-foreground">
              Đã đạt giới hạn {RESEND_LIMIT} lần gửi email/giờ — thử lại sau{" "}
              {Math.floor(resendWaitSeconds / 60)}phút {resendWaitSeconds % 60}giây.
            </span>
          ) : (
            <button
              type="button"
              data-rh-resend
              className="text-primary underline"
              onClick={() => void resendVerification()}
            >
              Gửi lại email xác thực
            </button>
          )}
        </div>
      ) : null}

      <section className="mt-8 rounded-lg border border-border bg-card p-4" aria-label="Hồ sơ">
        <h2 className="text-sm font-semibold text-foreground">Tên hiển thị</h2>
        <ProfileNameForm currentName={user.full_name ?? ""} onSaved={() => void refreshUser()} />
      </section>

      <section className="mt-6 rounded-lg border border-border bg-card p-4" aria-label="Đổi email">
        <h2 className="text-sm font-semibold text-foreground">Đổi email</h2>
        {emailError ? (
          <div className="mt-3">
            <ErrorBanner title="Không thể đổi email" description={emailError} onDismiss={() => setEmailError(null)} />
          </div>
        ) : null}
        {/* F02-C1: USR-03 verify-pending grace — names the NEW email and makes
            the dual-active window explicit (canonical English copy quoted). */}
        {pendingEmail && !user.is_verified ? (
          <div
            role="status"
            data-rh-email-grace
            className="mt-3 rounded-md border border-border bg-muted/40 p-3 text-sm"
          >
            Chúng tôi đã gửi liên kết xác thực tới <strong>{pendingEmail}</strong>. Email hiện tại
            của bạn vẫn hoạt động cho đến khi bạn xác thực email mới.{" "}
            <span className="text-muted-foreground">
              (We sent a verification link to {pendingEmail}. Your current email keeps working
              until you verify the new one.)
            </span>
          </div>
        ) : null}
        <form onSubmit={onEmailSubmit} className="mt-3 space-y-3">
          <input
            aria-label="Email mới"
            type="email"
            required
            placeholder="email@moi.example"
            value={newEmail}
            onChange={(e) => setNewEmail(e.target.value)}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
          {/* F02-C4/C11: inline error DIRECTLY under the email input. */}
          {emailFieldError ? (
            <p role="alert" data-rh-email-field-error className="text-xs text-destructive">
              {emailFieldError}
            </p>
          ) : null}
          {/* F02-C5: OAuth-only accounts (no password) must NOT be asked for a
              current password — the BE skips the check entirely (§3.5). */}
          {isPasswordAccount(user) ? (
            <input
              aria-label="Mật khẩu hiện tại"
              type="password"
              required
              autoComplete="current-password"
              placeholder="Mật khẩu hiện tại"
              value={emailPassword}
              onChange={(e) => setEmailPassword(e.target.value)}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
          ) : null}
          {/* F02-C3: inline error DIRECTLY under the current-password input. */}
          {emailPasswordFieldError ? (
            <p role="alert" data-rh-email-password-field-error className="text-xs text-destructive">
              {emailPasswordFieldError}
            </p>
          ) : null}
          <Button type="submit" disabled={changeEmail.isPending}>
            {changeEmail.isPending ? "Đang lưu…" : "Đổi email"}
          </Button>
        </form>
      </section>

      <section
        className="mt-6 rounded-lg border border-border bg-card p-4"
        aria-label={isPasswordAccount(user) ? "Đổi mật khẩu" : "Đặt mật khẩu"}
      >
        <h2 className="text-sm font-semibold text-foreground">
          {isPasswordAccount(user) ? "Đổi mật khẩu" : "Đặt mật khẩu"}
        </h2>
        {!isPasswordAccount(user) ? (
          <p className="mt-1 text-xs text-muted-foreground">
            Tài khoản này đăng nhập bằng dịch vụ xã hội. Đặt một mật khẩu để có thể đăng nhập bằng
            email/mật khẩu song song (dual-auth).
          </p>
        ) : null}
        {passwordError ? (
          <div className="mt-3">
            <ErrorBanner title="Không thể đổi mật khẩu" description={passwordError} onDismiss={() => setPasswordError(null)} />
          </div>
        ) : null}
        {passwordNotice ? (
          <p role="alert" data-rh-password-notice className="mt-3 text-sm text-destructive">
            {passwordNotice}
          </p>
        ) : null}
        <form onSubmit={onPasswordSubmit} className="mt-3 space-y-3">
          {isPasswordAccount(user) ? (
            <>
              <input
                aria-label="Mật khẩu hiện tại"
                type="password"
                required
                autoComplete="current-password"
                placeholder="Mật khẩu hiện tại"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              />
              {/* F03-C2: inline error DIRECTLY under the current-password input. */}
              {passwordFieldErrors.current ? (
                <p role="alert" data-rh-pw-current-error className="text-xs text-destructive">
                  {passwordFieldErrors.current}
                </p>
              ) : null}
            </>
          ) : null}
          <input
            aria-label="Mật khẩu mới"
            type="password"
            required
            autoComplete="new-password"
            placeholder="Mật khẩu mới (8–72 byte)"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
          {/* F03-C2: inline error DIRECTLY under the new-password input. */}
          {passwordFieldErrors.new ? (
            <p role="alert" data-rh-pw-new-error className="text-xs text-destructive">
              {passwordFieldErrors.new}
            </p>
          ) : null}
          {/* F03-C5: explicit confirm field, mismatch blocked client-side. */}
          {isPasswordAccount(user) ? (
            <input
              aria-label="Xác nhận mật khẩu mới"
              type="password"
              required
              autoComplete="new-password"
              placeholder="Xác nhận mật khẩu mới"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            />
          ) : null}
          <Button type="submit" disabled={changePassword.isPending}>
            {changePassword.isPending
              ? "Đang lưu…"
              : samePasswordConfirmed
                ? "Vẫn đổi mật khẩu"
                : isPasswordAccount(user)
                  ? "Đổi mật khẩu"
                  : "Đặt mật khẩu"}
          </Button>
        </form>
      </section>

      <SystemFeedbackSection />

      <section className="mt-6 rounded-lg border border-destructive/40 bg-card p-4" aria-label="Xóa tài khoản">
        <h2 className="text-sm font-semibold text-destructive">Vùng nguy hiểm</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Xóa tài khoản xóa toàn bộ dữ liệu (history, highlights, conversations, quizzes). Hành động
          này không thể hoàn tác. Chưa tải dữ liệu dự phòng? Hãy dùng{" "}
          <Link to="/dashboard" className="underline">
            Xuất dữ liệu trên Dashboard
          </Link>{" "}
          trước khi tiếp tục.
        </p>
        {/* F05-C1: mandatory backup disclosure (canonical English copy quoted). */}
        <p data-rh-backup-disclosure className="mt-2 text-xs text-muted-foreground">
          Dữ liệu đã xóa có thể vẫn tồn tại trong các bản sao lưu mã hóa trong một khoảng thời gian
          lưu giữ giới hạn. (Deleted data may persist in encrypted backups for a limited retention
          period.)
        </p>
        {user.role === "admin" ? (
          // F05-C7 (owner 2026-12-12): admin accounts cannot delete themselves.
          <p
            role="note"
            data-rh-admin-delete-blocked
            className="mt-3 rounded-md border border-border bg-muted/40 p-3 text-sm"
          >
            Tài khoản quản trị viên không thể tự xóa. Việc gỡ bỏ tài khoản admin phải do một admin
            khác thực hiện (Quản lý User).
          </p>
        ) : confirmDelete ? (
          <form onSubmit={onDeleteSubmit} className="mt-3 space-y-3">
            {isPasswordAccount(user) ? (
              <>
                <input
                  aria-label="Xác nhận mật khẩu để xóa tài khoản"
                  type="password"
                  required
                  autoComplete="current-password"
                  placeholder="Nhập mật khẩu để xác nhận"
                  value={deletePassword}
                  onChange={(e) => setDeletePassword(e.target.value)}
                  className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                />
                {/* F05-C3: inline error DIRECTLY under the password field. */}
                {deleteFieldError ? (
                  <p role="alert" data-rh-delete-field-error className="text-xs text-destructive">
                    {deleteFieldError}
                  </p>
                ) : null}
              </>
            ) : (
              <p className="text-xs text-muted-foreground">
                Tài khoản đăng nhập bằng OAuth — không cần mật khẩu.
              </p>
            )}
            <div className="flex gap-2">
              <Button type="submit" variant="destructive" disabled={removeAccount.isPending}>
                {removeAccount.isPending ? "Đang xóa…" : "Xóa vĩnh viễn tài khoản"}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setConfirmDelete(false);
                  setDeleteFieldError(null);
                }}
              >
                Hủy
              </Button>
            </div>
          </form>
        ) : (
          <Button variant="destructive" className="mt-3" onClick={() => setConfirmDelete(true)}>
            Xóa tài khoản…
          </Button>
        )}
      </section>

      <section
        className="mt-6 rounded-lg border border-border bg-card p-4"
        aria-label="Phiên đăng nhập"
        data-rh-logout=""
      >
        <h2 className="text-sm font-semibold text-foreground">Phiên đăng nhập</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Đăng xuất khỏi web portal. Phiên của extension dùng chung id phiên này nên cũng sẽ kết
          thúc.
        </p>
        <Button variant="outline" className="mt-3" disabled={pending} onClick={() => void onLogout()}>
          {pending ? "Đang đăng xuất…" : "Đăng xuất"}
        </Button>
      </section>
    </main>
  );
}

/** Small inline form for the display name (PATCH /users/me `full_name`). */
function ProfileNameForm({ currentName, onSaved }: { currentName: string; onSaved: () => void }): ReactNode {
  const [name, setName] = useState(currentName);
  const [saving, setSaving] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (saving) return;
    // F01-C6: empty/whitespace-only names are blocked client-side — the
    // profile data never changes.
    if (!name.trim()) {
      setNameError("Tên hiển thị không được để trống.");
      return;
    }
    // F01-C4: >150 chars blocked client-side with an explicit message (the
    // BE answers 422 with the same rule; no silent clamping anywhere).
    if (name.trim().length > 150) {
      setNameError(`Tên hiển thị tối đa 150 ký tự (đang có ${name.trim().length}).`);
      return;
    }
    setNameError(null);
    setSaving(true);
    try {
      await patchMe({ full_name: name.trim() });
      await onSaved();
      toast({ variant: "success", title: "Đã cập nhật tên hiển thị." });
    } catch (error) {
      toast({ variant: "destructive", title: toApiErrorView(error).detail });
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="mt-3">
      <div className="flex gap-2">
        <input
          aria-label="Tên hiển thị"
          value={name}
          onChange={(e) => setName(e.target.value)}
          className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
        />
        <Button type="submit" disabled={saving}>
          {saving ? "Đang lưu…" : "Lưu"}
        </Button>
      </div>
      {nameError ? (
        <p role="alert" data-rh-name-error className="mt-2 text-xs text-destructive">
          {nameError}
        </p>
      ) : null}
    </form>
  );
}
