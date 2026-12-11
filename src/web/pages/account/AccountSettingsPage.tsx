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
import { useState, type FormEvent, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { Button } from "@/shared/components/ui/button";
import { Badge } from "@/shared/components/ui/badge";
import { ErrorBanner } from "@/shared/components/feedback/error-banner";
import { toast } from "@/shared/components/ui/use-toast";
import { api } from "@/shared/services/apiClient";
import { useWebAuthStore } from "@/web/auth/useWebAuthStore";
import { deleteAccount, patchMe, patchPassword } from "@/web/services/webPortalService";
import { accountChangeMessage, toApiErrorView } from "@/web/lib/errorMessages";

function isPasswordAccount(user: { has_password?: boolean; linked_accounts: string[] } | null): boolean {
  // Dual-auth (BE-29): the profile carries an explicit has_password flag.
  // Fall back to the old heuristic (no linked provider ⇒ password account)
  // while older cached profiles are still in flight.
  if (user === null) return false;
  return user.has_password ?? user.linked_accounts.length === 0;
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

  const changeEmail = useMutation({
    mutationFn: () =>
      patchMe({ email: newEmail.trim(), current_password: emailPassword }),
    onSuccess: async () => {
      setEmailError(null);
      setNewEmail("");
      setEmailPassword("");
      await refreshUser();
      toast({
        variant: "success",
        title: "Đã đổi email — tài khoản chuyển sang trạng thái chưa xác thực.",
        description: "Hãy kiểm tra hộp thư để xác thực email mới.",
      });
    },
    onError: (error: unknown) => setEmailError(accountChangeMessage(toApiErrorView(error))),
  });

  // --- change password ---
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const changePassword = useMutation({
    mutationFn: () =>
      patchPassword(isPasswordAccount(user) ? currentPassword : null, newPassword),
    onSuccess: () => {
      setCurrentPassword("");
      setNewPassword("");
      setPasswordError(null);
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
    onError: (error: unknown) => setPasswordError(accountChangeMessage(toApiErrorView(error))),
  });

  // --- delete account ---
  const [deletePassword, setDeletePassword] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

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
    },
    onError: (error: unknown) => {
      toast({ variant: "destructive", title: accountChangeMessage(toApiErrorView(error)) });
    },
  });

  async function resendVerification(): Promise<void> {
    try {
      await api("/auth/verify-email/resend", { method: "POST", public: true, json: {} });
      toast({ variant: "success", title: "Đã gửi lại email xác thực." });
    } catch (error) {
      toast({ variant: "destructive", title: toApiErrorView(error).detail });
    }
  }

  function onEmailSubmit(event: FormEvent): void {
    event.preventDefault();
    changeEmail.mutate();
  }

  function onPasswordSubmit(event: FormEvent): void {
    event.preventDefault();
    changePassword.mutate();
  }

  function onDeleteSubmit(event: FormEvent): void {
    event.preventDefault();
    removeAccount.mutate();
  }

  if (!user) return null; // RequireAuth guarantees a user

  return (
    <main className="mx-auto max-w-2xl px-6 py-10">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">Tài khoản</h1>
          <p className="mt-1 text-sm text-muted-foreground">{user.email}</p>
        </div>
        <div className="flex items-center gap-2">
          {user.is_verified ? (
            <Badge variant="default">Đã xác thực</Badge>
          ) : (
            <Badge variant="destructive">Chưa xác thực</Badge>
          )}
          {user.role === "admin" ? <Badge variant="secondary">Admin</Badge> : null}
        </div>
      </header>

      {!user.is_verified ? (
        <div className="mt-4 rounded-md border border-border bg-card p-3 text-sm">
          Email chưa được xác thực.{" "}
          <button type="button" className="text-primary underline" onClick={() => void resendVerification()}>
            Gửi lại email xác thực
          </button>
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
        <form onSubmit={onPasswordSubmit} className="mt-3 space-y-3">
          {isPasswordAccount(user) ? (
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
          ) : null}
          <input
            aria-label="Mật khẩu mới"
            type="password"
            required
            minLength={8}
            maxLength={72}
            autoComplete="new-password"
            placeholder="Mật khẩu mới (8–72 ký tự)"
            value={newPassword}
            onChange={(e) => setNewPassword(e.target.value)}
            className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
          <Button type="submit" disabled={changePassword.isPending}>
            {changePassword.isPending
              ? "Đang lưu…"
              : isPasswordAccount(user)
                ? "Đổi mật khẩu"
                : "Đặt mật khẩu"}
          </Button>
        </form>
      </section>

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
        {confirmDelete ? (
          <form onSubmit={onDeleteSubmit} className="mt-3 space-y-3">
            {isPasswordAccount(user) ? (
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
            ) : (
              <p className="text-xs text-muted-foreground">
                Tài khoản đăng nhập bằng OAuth — không cần mật khẩu.
              </p>
            )}
            <div className="flex gap-2">
              <Button type="submit" variant="destructive" disabled={removeAccount.isPending}>
                {removeAccount.isPending ? "Đang xóa…" : "Xóa vĩnh viễn tài khoản"}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setConfirmDelete(false)}>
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

      <p className="mt-8 text-sm">
        <Link to="/dashboard" className="text-primary underline">
          ← Dashboard
        </Link>
      </p>
    </main>
  );
}

/** Small inline form for the display name (PATCH /users/me `full_name`). */
function ProfileNameForm({ currentName, onSaved }: { currentName: string; onSaved: () => void }): ReactNode {
  const [name, setName] = useState(currentName);
  const [saving, setSaving] = useState(false);

  async function onSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (saving) return;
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
    <form onSubmit={onSubmit} className="mt-3 flex gap-2">
      <input
        aria-label="Tên hiển thị"
        value={name}
        maxLength={150}
        onChange={(e) => setName(e.target.value)}
        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
      />
      <Button type="submit" disabled={saving}>
        {saving ? "Đang lưu…" : "Lưu"}
      </Button>
    </form>
  );
}
