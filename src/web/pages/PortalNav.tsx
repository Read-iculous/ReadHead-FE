/**
 * Shared authenticated-portal nav bar (validation 2026-12-13): the Quiz and
 * Conversations pages had no back-navigation, and NO portal page had a
 * logout button at all. One component — reused by the Help Center home,
 * dashboard, quiz and conversations — keeps the link set identical
 * everywhere. Labels reuse the `web.dashboard.nav*` keys (single source of
 * truth) and therefore follow the synced `ui_language` like every other
 * i18n'd surface.
 *
 * 2026-12-16: visual reskin (sticky branded topbar, pill-style nav links
 * with active-route highlight) + owner decision — the sign-out button moved
 * OUT of the navbar to the bottom of the Account page only. The `data-rh-*`
 * test hooks and i18n keys are preserved verbatim.
 */
import { type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BookOpenText } from "lucide-react";

export function PortalNav(): ReactNode {
  const { t } = useTranslation();

  const links: Array<{ to: string; label: string }> = [
    { to: "/", label: t("web.dashboard.navHome") },
    { to: "/dashboard", label: "Dashboard" },
    { to: "/conversations", label: t("web.dashboard.navConversations") },
    { to: "/quiz", label: t("web.dashboard.navQuiz") },
    { to: "/settings", label: t("web.dashboard.navSettings") },
    { to: "/preferences", label: t("web.dashboard.navPreferences") },
    { to: "/highlights", label: t("web.dashboard.navHighlights") },
    { to: "/account", label: t("web.dashboard.navAccount") },
  ];

  return (
    <div
      className="sticky top-0 z-20 -mx-6 mb-2 border-b border-border/70 bg-background/80 backdrop-blur-md"
      data-rh-portal-nav=""
    >
      <div className="mx-auto flex max-w-4xl flex-wrap items-center justify-between gap-3 px-6 py-3">
        <div className="flex items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
            <BookOpenText className="h-4.5 w-4.5" aria-hidden="true" />
          </span>
          <span className="text-sm font-bold tracking-tight text-foreground">
            {t("web.home.brandName")}
          </span>
        </div>
        <nav className="flex flex-wrap items-center gap-1.5 text-sm" aria-label={t("web.home.navAria")}>
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.to === "/"}
              className={({ isActive }) =>
                `rounded-full px-3 py-1.5 transition-colors ${
                  isActive
                    ? "bg-primary/15 font-medium text-primary"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground"
                }`
              }
              data-rh-portal-nav-link={link.to}
              {...(link.to === "/" ? { "data-rh-home-link": "" } : {})}
            >
              {link.label}
            </NavLink>
          ))}
        </nav>
      </div>
    </div>
  );
}
