/**
 * vi/en switch for the public auth routes (validation F01-C18 / finding
 * F-R4). i18n itself is wired through the SAME instance as the rest of the
 * app (react-i18next), so every auth string re-renders when this flips.
 * `setInterfaceLanguage` also keeps `document.documentElement.lang` in sync
 * for a11y/typography. The choice is a UI-level switch: on signed-out public
 * routes there is no settings record to persist into yet — the boot
 * hydration (`hydrateI18nLanguage`) keeps reading the persisted settings
 * cache, which the portal Settings page continues to own.
 */
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { setInterfaceLanguage } from "@/shared/i18n";

const LANGUAGES: Array<{ value: "vi" | "en"; label: string }> = [
  { value: "vi", label: "VI" },
  { value: "en", label: "EN" },
];

export function AuthLanguageToggle(): ReactNode {
  const { i18n } = useTranslation();
  return (
    <div className="flex items-center gap-1 text-xs" role="group" aria-label="Ngôn ngữ / Language">
      {LANGUAGES.map(({ value, label }) => {
        const active = i18n.language === value;
        return (
          <button
            key={value}
            type="button"
            disabled={active}
            aria-pressed={active}
            onClick={() => setInterfaceLanguage(value)}
            className={
              active
                ? "rounded border border-input bg-accent px-2 py-1 font-semibold text-foreground"
                : "rounded border border-input bg-background px-2 py-1 text-muted-foreground transition hover:bg-accent"
            }
          >
            {label}
          </button>
        );
      })}
    </div>
  );
}
