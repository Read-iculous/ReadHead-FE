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
 *
 * 2026-12-18 (owner decision): the /preferences page had only two controls
 * (theme + UI language), so they moved INTO the navbar (theme toggle icon +
 * VI/EN segmented switch, `useUiPreferences`) and the page was removed from
 * the link set — Highlights now sits right before Settings. When no
 * ThemeProvider is present (isolated tests), the controls self-provide one.
 */
import { type ReactNode } from "react";
import { NavLink } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { BookOpenText, Moon, Sun } from "lucide-react";
import { ThemeProvider, useThemeOptional } from "@/shared/theme/ThemeProvider";
import { useUiPreferences } from "@/web/hooks/useUiPreferences";
import type { UiLanguage } from "@/shared/types/api";

/** Theme + UI-language controls (the former /preferences page body). */
function NavPreferenceControls(): ReactNode {
  const { t } = useTranslation();
  const { theme, setTheme, uiLanguage, setUiLanguage, hasSettings, pending } = useUiPreferences();

  return (
    <div className="flex items-center gap-1.5">
      <button
        type="button"
        aria-label={t("web.dashboard.navThemeToggle")}
        title={t("web.dashboard.navThemeToggle")}
        disabled={pending}
        onClick={() => setTheme(theme === "light" ? "dark" : "light")}
        className="flex h-8 w-8 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        data-rh-nav-theme-toggle=""
      >
        {theme === "light" ? (
          <Moon className="h-4 w-4" aria-hidden="true" />
        ) : (
          <Sun className="h-4 w-4" aria-hidden="true" />
        )}
      </button>
      <div
        role="group"
        aria-label={t("web.dashboard.navLangAria")}
        className="flex overflow-hidden rounded-full border border-border/70"
        data-rh-nav-lang=""
      >
        {(["vi", "en"] as UiLanguage[]).map((lang) => (
          <button
            key={lang}
            type="button"
            aria-pressed={uiLanguage === lang}
            disabled={pending || !hasSettings}
            onClick={() => setUiLanguage(lang)}
            className={`px-2.5 py-1 text-xs font-medium transition-colors ${
              uiLanguage === lang
                ? "bg-primary/15 text-primary"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
            data-rh-nav-lang-option={lang}
          >
            {lang.toUpperCase()}
          </button>
        ))}
      </div>
    </div>
  );
}

export function PortalNav(): ReactNode {
  const { t } = useTranslation();
  const themeCtx = useThemeOptional();

  const links: Array<{ to: string; label: string }> = [
    { to: "/", label: t("web.dashboard.navHome") },
    { to: "/dashboard", label: "Dashboard" },
    { to: "/conversations", label: t("web.dashboard.navConversations") },
    { to: "/quiz", label: t("web.dashboard.navQuiz") },
    { to: "/highlights", label: t("web.dashboard.navHighlights") },
    { to: "/settings", label: t("web.dashboard.navSettings") },
    { to: "/account", label: t("web.dashboard.navAccount") },
  ];

  return (
    <div
      className="sticky top-0 z-20 -mx-6 mb-2 border-b border-border/70 bg-background/80 backdrop-blur-md"
      data-rh-portal-nav=""
    >
      <div className="mx-auto max-w-4xl px-6 py-3">
        {/* Row 1 — brand left, preference controls flush right (owner
            decision 18/12); the page links live on their own row below. */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary">
              <BookOpenText className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <span className="text-sm font-bold tracking-tight text-foreground">
              Trợ lý đọc hiểu ReadHead
            </span>
          </div>
          {themeCtx ? (
            <NavPreferenceControls />
          ) : (
            <ThemeProvider>
              <NavPreferenceControls />
            </ThemeProvider>
          )}
        </div>
        <nav
          className="mt-2 flex flex-wrap items-center gap-1.5 text-sm"
          aria-label={t("web.home.navAria")}
        >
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
