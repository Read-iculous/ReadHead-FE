/**
 * Shared article renderer (FE-22) — localized sections with anchors,
 * ordered steps, warning callouts and links. The four named doc pages are
 * thin wrappers over this component with a fixed article id.
 */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { DOC_ARTICLES } from "@/web/docs/articles";
import { t, type DocArticle } from "@/web/docs/types";
import { useDocsLang } from "./DocsLayout";

export function DocArticleView({ articleId }: { articleId: string }): ReactNode {
  const lang = useDocsLang();
  const article = DOC_ARTICLES.find((candidate) => candidate.id === articleId);
  if (!article) return <p className="text-sm text-muted-foreground">404</p>;
  return <ArticleBody article={article} lang={lang} />;
}

export function ArticleBody({ article, lang }: { article: DocArticle; lang: ReturnType<typeof useDocsLang> }): ReactNode {
  return (
    <article aria-label={t(article.title, lang)}>
      <header>
        <h1 className="text-2xl font-semibold text-foreground">{t(article.title, lang)}</h1>
        <p className="mt-2 text-sm text-muted-foreground">{t(article.summary, lang)}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          v{article.version} · ReadHead {lang === "vi" ? "tài liệu" : "docs"}
        </p>
      </header>
      {article.sections.map((section) => (
        <section key={section.id} aria-labelledby={`doc-${article.id}-${section.id}`} className="mt-8 scroll-mt-6">
          <h2 id={`doc-${article.id}-${section.id}`} className="text-lg font-semibold text-foreground">
            {t(section.heading, lang)}
          </h2>
          {section.body.map((paragraph, index) => (
            <p key={index} className="mt-2 text-sm leading-6 text-foreground">
              {t(paragraph, lang)}
            </p>
          ))}
          {section.image ? (
            <figure className="mt-4">
              <img
                src={section.image.src}
                alt={t(section.image.alt, lang)}
                loading="lazy"
                className="w-full rounded-md border border-border bg-card"
                // Screenshot slots ship before the files do: hide the figure
                // until public/docs-img/<file> exists (never a broken image).
                onError={(event) => {
                  const figure = event.currentTarget.closest("figure");
                  if (figure) figure.style.display = "none";
                }}
              />
              {section.image.caption ? (
                <figcaption className="mt-1.5 text-xs text-muted-foreground">
                  {t(section.image.caption, lang)}
                </figcaption>
              ) : null}
            </figure>
          ) : null}
          {section.steps ? (
            <ol className="mt-3 list-decimal space-y-1.5 pl-6 text-sm leading-6 text-foreground">
              {section.steps.map((step, index) => (
                <li key={index}>{t(step, lang)}</li>
              ))}
            </ol>
          ) : null}
          {section.warning ? (
            <div role="alert" className="mt-3 rounded-md border border-amber-400/60 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              {t(section.warning, lang)}
            </div>
          ) : null}
          {section.links ? (
            <ul className="mt-3 space-y-1 text-sm">
              {section.links.map((link, index) =>
                link.external ? (
                  <a key={index} href={link.href} target="_blank" rel="noreferrer" className="text-primary underline">
                    {t(link.label, lang)}
                  </a>
                ) : (
                  <Link key={index} to={link.href} className="text-primary underline">
                    {t(link.label, lang)}
                  </Link>
                ),
              )}
            </ul>
          ) : null}
        </section>
      ))}
    </article>
  );
}
