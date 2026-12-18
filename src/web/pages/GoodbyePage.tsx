/**
 * `/goodbye` (§2.5) — terminal page after successful account deletion.
 * No links back into the portal: the session no longer exists.
 */
import { Link } from "react-router-dom";
import { useTranslation } from "@/shared/i18n";

export function GoodbyePage() {
  const { t } = useTranslation();
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col items-center justify-center px-6 text-center">
      <h1 className="text-2xl font-semibold text-foreground">{t("web.goodbye.title")}</h1>
      <p className="mt-3 text-sm text-muted-foreground">
        {t("web.goodbye.body")}
      </p>
      <p className="mt-2 text-xs text-muted-foreground">
        {t("web.goodbye.backup")}
      </p>
      <Link to="/register" className="mt-6 text-sm font-medium text-primary underline">
        {t("web.goodbye.register")}
      </Link>
    </main>
  );
}
