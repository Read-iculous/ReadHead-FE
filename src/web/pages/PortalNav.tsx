/**
 * Shared authenticated-portal nav row (validation 2026-12-13): the Quiz and
 * Conversations pages had no back-navigation, and NO portal page had a
 * logout button at all. One component — reused by the Help Center home,
 * dashboard, quiz and conversations — keeps the link set + logout identical
 * everywhere. Labels reuse the `web.dashboard.nav*` keys (single source of
 * truth) and therefore follow the synced `ui_language` like every other
 * i18n'd surface.
 */
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { Button } from "@/shared/components/ui/button";
import { useWebAuthStore } from "@/web/auth/useWebAuthStore";

export function PortalNav(): ReactNode {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const logout = useWebAuthStore((state) => state.logout);
  const [pending, setPending] = useState(false);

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

  /**
   * `useWebAuthStore.logout()` revokes the server session (`POST
   * /auth/logout` — the extension shares this session id, so its refresh
   * dies too) and purges the local tokens; RequireAuth then takes over.
   * Navigating to /login explicitly avoids a flash of the protected page.
   */
  async function onLogout(): Promise<void> {
    setPending(true);
    try {
      await logout();
    } finally {
      setPending(false);
      navigate("/login");
    }
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-3" data-rh-portal-nav="">
      <nav className="flex flex-wrap gap-3 text-sm" aria-label={t("web.home.navAria")}>
        {links.map((link) => (
          <Link
            key={link.to}
            to={link.to}
            className="text-primary underline"
            data-rh-portal-nav-link={link.to}
            {...(link.to === "/" ? { "data-rh-home-link": "" } : {})}
          >
            {link.label}
          </Link>
        ))}
      </nav>
      <Button
        variant="outline"
        size="sm"
        disabled={pending}
        onClick={() => void onLogout()}
        data-rh-logout=""
      >
        {pending ? t("web.common.loggingOut") : t("web.common.logout")}
      </Button>
    </div>
  );
}
