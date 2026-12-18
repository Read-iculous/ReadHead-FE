/**
 * Admin portal layout (FE-21) — shared chrome for `/admin/*` with section
 * nav. Every child route is already behind `RequireAdmin` (FE-20 router).
 * Role is display-only here: NO role-change control exists anywhere in the
 * admin portal (BE ADR-019 — CLI-only role management).
 */
import { Link, NavLink, Outlet } from "react-router-dom";
import type { JSX } from "react";
import { useTranslation } from "react-i18next";
import { Activity, BookOpenText, MessageSquare, MessageSquareWarning, UserRound, Users } from "lucide-react";
import { Button } from "@/shared/components/ui/button";

export function AdminLayout(): JSX.Element {
  const { t } = useTranslation();
  const sections = [
    { to: "/admin/telemetry", label: t("web.admin.navTelemetry"), icon: Activity },
    { to: "/admin/users", label: t("web.admin.navUsers"), icon: Users },
    { to: "/admin/feedback", label: t("web.admin.navFeedback"), icon: MessageSquare },
    { to: "/admin/system-feedback", label: t("web.admin.navSystemFeedback"), icon: MessageSquareWarning },
  ];

  return (
    <div className="min-h-screen bg-background text-foreground" data-rh-admin-shell="">
      <header className="border-b border-border bg-card">
        <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-4 px-4 py-5 sm:px-6">
          <div className="flex items-center gap-3">
            <Link
              to="/"
              aria-label={t("web.dashboard.navHome")}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-primary/20 bg-primary/10 text-primary transition-colors hover:bg-primary/15"
            >
              <BookOpenText className="h-5 w-5" aria-hidden="true" />
            </Link>
            <div>
              <p className="text-xs font-medium tracking-wide text-muted-foreground">ReadHead</p>
              <h1 className="text-xl font-semibold tracking-tight">{t("web.admin.title")}</h1>
            </div>
          </div>
          <Button asChild variant="outline" size="sm">
            <Link to="/account">
              <UserRound className="h-4 w-4" aria-hidden="true" />
              {t("web.dashboard.navAccount")}
            </Link>
          </Button>
        </div>
        <nav
          aria-label={t("web.admin.navigationAria")}
          className="mx-auto flex max-w-4xl flex-wrap gap-2 px-4 pb-4 text-sm sm:px-6"
        >
          {sections.map(({ to, label, icon: Icon }) => (
            <NavLink
              key={to}
              to={to}
              className={({ isActive }) =>
                `inline-flex items-center gap-2 rounded-md border px-3 py-2 font-medium transition-colors ${
                  isActive
                    ? "border-primary/20 bg-primary/10 text-primary"
                    : "border-transparent text-muted-foreground hover:bg-muted hover:text-foreground"
                }`
              }
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              {label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main className="mx-auto max-w-4xl px-4 pb-10 sm:px-6">
        <Outlet />
      </main>
    </div>
  );
}
