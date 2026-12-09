/**
 * Web portal router (FE-20, Spec v2 route map — ui/web-dashboard.md §7).
 * FE-38 consolidates the full 7-sub-page portal on top of this structure;
 * the FE-20 logic pages land at their Spec v2 paths directly:
 *   public: /register /login /forgot-password /reset-password /verify-email
 *           /goodbye /connect-extension (FE-37)
 *   user:   /account /dashboard /settings /preferences /highlights
 *           /conversations /quiz
 *   admin:  /admin (FE-21 fills the pages; the guard ships here)
 */
import { Navigate, Route, Routes } from "react-router-dom";
import { RequireAuth } from "./guards/RequireAuth";
import { RequireAdmin } from "./guards/RequireAdmin";
import { LoginPage } from "./pages/auth/LoginPage";
import { ConnectExtensionPage } from "./pages/auth/ConnectExtensionPage";
import { VerifyEmailPage } from "./pages/auth/VerifyEmailPage";
import { ForgotPasswordPage } from "./pages/auth/ForgotPasswordPage";
import { ResetPasswordPage } from "./pages/auth/ResetPasswordPage";
import { GoodbyePage } from "./pages/GoodbyePage";
import { OverviewPage } from "./pages/dashboard/OverviewPage";
import { HistoryPage } from "./pages/dashboard/HistoryPage";
import { HighlightsPage } from "./pages/dashboard/HighlightsPage";
import { AccountSettingsPage } from "./pages/account/AccountSettingsPage";
import { SettingsPage } from "./pages/dashboard/SettingsPage";
import { PlaceholderPage } from "./pages/PlaceholderPage";
import { AdminLayout } from "./pages/admin/AdminLayout";
import { TelemetryDashboard } from "./pages/admin/TelemetryDashboard";
import { UserManagementPage } from "./pages/admin/UserManagementPage";
import { FeedbackReviewPage } from "./pages/admin/FeedbackReviewPage";
import { DocsLayout } from "./pages/docs/DocsLayout";
import { DocsIndexPage } from "./pages/docs/DocsIndexPage";
import { InstallationGuide } from "./pages/docs/InstallationGuide";
import { BYOKGuide } from "./pages/docs/BYOKGuide";
import { AccessibilityFAQ } from "./pages/docs/AccessibilityFAQ";
import { TroubleshootingPage } from "./pages/docs/TroubleshootingPage";

export function WebRouter() {
  return (
    <Routes>
      {/* Public auth flow (§2) */}
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<PlaceholderPage title="Đăng ký" note="FE-38/FE-37" />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="/goodbye" element={<GoodbyePage />} />
      <Route
        path="/connect-extension"
        element={<ConnectExtensionPage />}
      />

      {/* Public static docs (FE-22) — no auth, zero backend dependency */}
      <Route path="/docs" element={<DocsLayout />}>
        <Route index element={<DocsIndexPage />} />
        <Route path="installation" element={<InstallationGuide />} />
        <Route path="byok-setup" element={<BYOKGuide />} />
        <Route path="accessibility" element={<AccessibilityFAQ />} />
        <Route path="troubleshooting" element={<TroubleshootingPage />} />
      </Route>

      {/* Authenticated portal (§4) */}
      <Route
        path="/account"
        element={
          <RequireAuth>
            <AccountSettingsPage />
          </RequireAuth>
        }
      />
      <Route
        path="/dashboard"
        element={
          <RequireAuth>
            <OverviewPage />
          </RequireAuth>
        }
      />
      <Route
        path="/dashboard/history"
        element={
          <RequireAuth>
            <HistoryPage />
          </RequireAuth>
        }
      />
      <Route
        path="/highlights"
        element={
          <RequireAuth>
            <HighlightsPage />
          </RequireAuth>
        }
      />
      <Route
        path="/settings"
        element={
          <RequireAuth>
            <SettingsPage />
          </RequireAuth>
        }
      />
      <Route
        path="/preferences"
        element={<RequireAuth><PlaceholderPage title="Cài đặt hệ thống" note="FE-38 (theme + ngôn ngữ UI)" /></RequireAuth>}
      />
      <Route
        path="/conversations"
        element={<RequireAuth><PlaceholderPage title="Quản lý Conversations" note="FE-27" /></RequireAuth>}
      />
      <Route
        path="/quiz"
        element={<RequireAuth><PlaceholderPage title="Quản lý Quiz" note="FE-26" /></RequireAuth>}
      />
      <Route path="/" element={<Navigate to="/dashboard" replace />} />

      {/* Admin (§5) — RequireAuth (boot splash) THEN RequireAdmin + shared layout (FE-21 pages) */}
      <Route
        path="/admin"
        element={
          <RequireAuth>
            <RequireAdmin>
              <AdminLayout />
            </RequireAdmin>
          </RequireAuth>
        }
      >
        <Route index element={<Navigate to="/admin/telemetry" replace />} />
        <Route path="telemetry" element={<TelemetryDashboard />} />
        <Route path="users" element={<UserManagementPage />} />
        <Route path="feedback" element={<FeedbackReviewPage />} />
      </Route>

      <Route path="*" element={<PlaceholderPage title="404 — Không tìm thấy trang" note="kiểm tra lại đường dẫn" />} />
    </Routes>
  );
}
