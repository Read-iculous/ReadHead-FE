import { useTranslation } from "@/shared/i18n";

/** Catch-all 404 page (FE-20 router). */
export function PlaceholderPage() {
  const { t } = useTranslation();
  return (
    <main className="mx-auto max-w-2xl px-6 py-16">
      <h1 className="text-xl font-semibold text-foreground">{t("web.notFound.title")}</h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {t("web.notFound.body")}
      </p>
    </main>
  );
}
