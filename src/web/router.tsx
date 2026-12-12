/**
 * Web portal router (FE-38, Spec v2 route map — ui/web-dashboard.md §7):
 *   public: /register /login /forgot-password /reset-password /verify-email
 *           /goodbye /connect-extension (FE-37)
 *   user:   / (= Help Center home, §3) /account /dashboard /settings
 *           /preferences /highlights /conversations /quiz
 *   admin:  /admin (FE-21 pages)
 * The old standalone `/dashboard/history` and the docs-only home redirect
 * into their FE-38 counterparts.
 */
import { Navigate, Route, Routes } from "react-router-dom";
import { RequireAuth } from "./guards/RequireAuth";
import { RequireAdmin } from "./guards/RequireAdmin";
import { LoginPage } from "./pages/auth/LoginPage";
import { OAuthCallbackPage } from "./pages/auth/OAuthCallbackPage";
import { RegisterPage } from "./pages/auth/RegisterPage";
import { ConnectExtensionPage } from "./pages/auth/ConnectExtensionPage";
import { VerifyEmailPage } from "./pages/auth/VerifyEmailPage";
import { ForgotPasswordPage } from "./pages/auth/ForgotPasswordPage";
import { ResetPasswordPage } from "./pages/auth/ResetPasswordPage";
import { GoodbyePage } from "./pages/GoodbyePage";
import { HomePage } from "./pages/home/HomePage";
import { OverviewPage } from "./pages/dashboard/OverviewPage";
import { HighlightsPage } from "./pages/dashboard/HighlightsPage";
import { AccountSettingsPage } from "./pages/account/AccountSettingsPage";
import { SettingsPage } from "./pages/settings/SettingsPage";
import { PreferencesPage } from "./pages/settings/PreferencesPage";
import { ConversationsPage } from "./pages/conversations/ConversationsPage";
import { QuizPage } from "./pages/quiz/QuizPage";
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
import { UsingExtensionGuide } from "./pages/docs/UsingExtensionGuide";

export function WebRouter() {
  return (
    <Routes>
      {/* Public auth flow (§2) */}
      <Route path="/login" element={<LoginPage />} />
      <Route path="/register" element={<RegisterPage />} />
      <Route path="/forgot-password" element={<ForgotPasswordPage />} />
      <Route path="/reset-password" element={<ResetPasswordPage />} />
      <Route path="/verify-email" element={<VerifyEmailPage />} />
      <Route path="/goodbye" element={<GoodbyePage />} />
      {/* OAuth callback (§2 AC-2.5): GitHub redirects the popup (or a
          popup-blocked full page) here with the authorization code. */}
      <Route path="/oauth/github/callback" element={<OAuthCallbackPage />} />
      <Route
        path="/connect-extension"
        element={<ConnectExtensionPage />}
      />

      {/* Public static docs (FE-22) — no auth, zero backend dependency; the
          Help Center home (§3) links into these articles. */}
      <Route path="/docs" element={<DocsLayout />}>
        <Route index element={<DocsIndexPage />} />
        <Route path="installation" element={<InstallationGuide />} />
        <Route path="byok-setup" element={<BYOKGuide />} />
        <Route path="accessibility" element={<AccessibilityFAQ />} />
        <Route path="troubleshooting" element={<TroubleshootingPage />} />
        <Route path="using-extension" element={<UsingExtensionGuide />} />
      </Route>

      {/* Authenticated portal (§3/§4) — Trang chủ = Help Center */}
      <Route
        path="/"
        element={
          <RequireAuth>
            <HomePage />
          </RequireAuth>
        }
      />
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
      {/* FE-38: history merged into the dashboard (§4.2). */}
      <Route path="/dashboard/history" element={<Navigate to="/dashboard" replace />} />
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
        element={
          <RequireAuth>
            <PreferencesPage />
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
        path="/conversations"
        element={
          <RequireAuth>
            <ConversationsPage />
          </RequireAuth>
        }
      />
      <Route
        path="/quiz"
        element={
          <RequireAuth>
            <QuizPage />
          </RequireAuth>
        }
      />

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
