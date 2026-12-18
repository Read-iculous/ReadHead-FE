/** `/docs` index — the full article list (FE-22). */
import { Link } from "react-router-dom";
import type { ReactNode } from "react";
import { DOC_ARTICLES, DOCS_VERSION } from "@/web/docs/articles";
import { t } from "@/web/docs/types";
import { useDocsLang } from "./DocsLayout";

export function DocsIndexPage(): ReactNode {
  const lang = useDocsLang();
  return (
    <section aria-label={t({ vi: "Danh sách tài liệu", en: "Documentation list" }, lang)}>
      <h1 className="text-2xl font-semibold text-foreground">
        {t({ vi: "Trung tâm trợ giúp", en: "Help Center" }, lang)}
      </h1>
      <p className="mt-2 text-sm text-muted-foreground">
        {t(
          {
            vi: "Tài liệu tĩnh đi kèm bản build (hoạt động cả khi offline) — phiên bản v" + DOCS_VERSION + ".",
            en: "Static documentation bundled with the build (works offline) — version v" + DOCS_VERSION + ".",
          },
          lang,
        )}
      </p>
      <ul className="mt-6 space-y-3">
        {DOC_ARTICLES.map((article) => (
          <li key={article.id} className="rounded-lg border border-border bg-card p-4">
            <Link to={`/docs/${article.id}`} className="text-base font-semibold text-foreground underline">
              {t(article.title, lang)}
            </Link>
            <p className="mt-1 text-sm text-muted-foreground">{t(article.summary, lang)}</p>
          </li>
        ))}
      </ul>
    </section>
  );
}
