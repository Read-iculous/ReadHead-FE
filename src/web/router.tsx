/**
 * Web portal router (FE-38, Spec v2 route map — ui/web-dashboard.md §7):
 *   public: /register /login /forgot-password /reset-password /verify-email
 *           /goodbye /connect-extension (FE-37)
 *   user:   / (= Help Center home, §3) /account /dashboard /settings
 *           /highlights /conversations /quiz — the former /preferences page
 *           (theme + UI language only) was removed 2026-12-18 (owner
 *           decision): its controls now live in the shared PortalNav.
 *   admin:  /admin (FE-21 pages)
 * The old standalone `/dashboard/history` and the docs-only home redirect
 * into their FE-38 counterparts.
 */
import { Suspense, lazy, type ReactNode } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { RequireAuth } from "./guards/RequireAuth";
import { RequireAdmin } from "./guards/RequireAdmin";

/* Owner feedback 2026-12-16 ("load siêu chậm"): the router used to statically
 * import ALL ~28 pages, so every portal load parsed the ENTIRE app graph —
 * including the ~6 MB recharts chunk pulled in by the dashboard/quiz/admin
 * pages — even before login. Route-level code splitting keeps the initial
 * graph to the shell only; each page (and its heavy deps) loads on visit.
 * Same routes, same guards, same behavior — only the loading is deferred. */
const LoginPage = lazy(() => import("./pages/auth/LoginPage").then((m) => ({ default: m.LoginPage })));
const OAuthCallbackPage = lazy(() => import("./pages/auth/OAuthCallbackPage").then((m) => ({ default: m.OAuthCallbackPage })));
const RegisterPage = lazy(() => import("./pages/auth/RegisterPage").then((m) => ({ default: m.RegisterPage })));
const ConnectExtensionPage = lazy(() => import("./pages/auth/ConnectExtensionPage").then((m) => ({ default: m.ConnectExtensionPage })));
const VerifyEmailPage = lazy(() => import("./pages/auth/VerifyEmailPage").then((m) => ({ default: m.VerifyEmailPage })));
const ForgotPasswordPage = lazy(() => import("./pages/auth/ForgotPasswordPage").then((m) => ({ default: m.ForgotPasswordPage })));
const ResetPasswordPage = lazy(() => import("./pages/auth/ResetPasswordPage").then((m) => ({ default: m.ResetPasswordPage })));
const GoodbyePage = lazy(() => import("./pages/GoodbyePage").then((m) => ({ default: m.GoodbyePage })));
const HomePage = lazy(() => import("./pages/home/HomePage").then((m) => ({ default: m.HomePage })));
const OverviewPage = lazy(() => import("./pages/dashboard/OverviewPage").then((m) => ({ default: m.OverviewPage })));
const HighlightsPage = lazy(() => import("./pages/dashboard/HighlightsPage").then((m) => ({ default: m.HighlightsPage })));
const AccountSettingsPage = lazy(() => import("./pages/account/AccountSettingsPage").then((m) => ({ default: m.AccountSettingsPage })));
const SettingsPage = lazy(() => import("./pages/settings/SettingsPage").then((m) => ({ default: m.SettingsPage })));
const ConversationsPage = lazy(() => import("./pages/conversations/ConversationsPage").then((m) => ({ default: m.ConversationsPage })));
const QuizPage = lazy(() => import("./pages/quiz/QuizPage").then((m) => ({ default: m.QuizPage })));
const PlaceholderPage = lazy(() => import("./pages/PlaceholderPage").then((m) => ({ default: m.PlaceholderPage })));
const AdminLayout = lazy(() => import("./pages/admin/AdminLayout").then((m) => ({ default: m.AdminLayout })));
const TelemetryDashboard = lazy(() => import("./pages/admin/TelemetryDashboard").then((m) => ({ default: m.TelemetryDashboard })));
const UserManagementPage = lazy(() => import("./pages/admin/UserManagementPage").then((m) => ({ default: m.UserManagementPage })));
const FeedbackReviewPage = lazy(() => import("./pages/admin/FeedbackReviewPage").then((m) => ({ default: m.FeedbackReviewPage })));
const SystemFeedbackAdminPage = lazy(() => import("./pages/admin/SystemFeedbackAdminPage").then((m) => ({ default: m.SystemFeedbackAdminPage })));
const DocsLayout = lazy(() => import("./pages/docs/DocsLayout").then((m) => ({ default: m.DocsLayout })));
const DocsIndexPage = lazy(() => import("./pages/docs/DocsIndexPage").then((m) => ({ default: m.DocsIndexPage })));
const InstallationGuide = lazy(() => import("./pages/docs/InstallationGuide").then((m) => ({ default: m.InstallationGuide })));
const BYOKGuide = lazy(() => import("./pages/docs/BYOKGuide").then((m) => ({ default: m.BYOKGuide })));
const AccessibilityFAQ = lazy(() => import("./pages/docs/AccessibilityFAQ").then((m) => ({ default: m.AccessibilityFAQ })));
const TroubleshootingPage = lazy(() => import("./pages/docs/TroubleshootingPage").then((m) => ({ default: m.TroubleshootingPage })));
const UsingExtensionGuide = lazy(() => import("./pages/docs/UsingExtensionGuide").then((m) => ({ default: m.UsingExtensionGuide })));
const ExplainAskGuide = lazy(() => import("./pages/docs/ExplainAskGuide").then((m) => ({ default: m.ExplainAskGuide })));
const SummaryTranslateGuide = lazy(() => import("./pages/docs/SummaryTranslateGuide").then((m) => ({ default: m.SummaryTranslateGuide })));
const HighlightsNotesGuide = lazy(() => import("./pages/docs/HighlightsNotesGuide").then((m) => ({ default: m.HighlightsNotesGuide })));
const QuizProgressGuide = lazy(() => import("./pages/docs/QuizProgressGuide").then((m) => ({ default: m.QuizProgressGuide })));
const ProactiveHintsGuide = lazy(() => import("./pages/docs/ProactiveHintsGuide").then((m) => ({ default: m.ProactiveHintsGuide })));

/** Route-level Suspense fallback — matches the boot splash's spinner style so
 * navigation never flashes a blank screen while a chunk loads. */
function RouteFallback(): ReactNode {
  return (
    <div role="status" aria-live="polite" className="flex min-h-screen items-center justify-center bg-background text-foreground">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary border-t-transparent" />
    </div>
  );
}

export function WebRouter() {
  return (
    <Suspense fallback={<RouteFallback />}>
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
        <Route path="explain-ask" element={<ExplainAskGuide />} />
        <Route path="summary-translate" element={<SummaryTranslateGuide />} />
        <Route path="highlights-notes" element={<HighlightsNotesGuide />} />
        <Route path="quiz-progress" element={<QuizProgressGuide />} />
        <Route path="proactive-hints" element={<ProactiveHintsGuide />} />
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
        <Route path="system-feedback" element={<SystemFeedbackAdminPage />} />
      </Route>

      <Route path="*" element={<PlaceholderPage title="404 — Không tìm thấy trang" note="kiểm tra lại đường dẫn" />} />
        </Routes>
    </Suspense>
  );
}
