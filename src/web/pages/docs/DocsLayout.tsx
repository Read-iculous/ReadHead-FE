/**
 * `/docs` layout (FE-22) — public, zero-backend static documentation.
 * Sidebar navigation + real-time search (filtered article list with
 * highlighted terms + a "no results" empty state, never blank), a vi/en
 * language switcher (default vi, per BR-38; missing vi text falls back to
 * en), the on-this-page TOC with active anchor highlighting, and the
 * version-drift banner (MAJOR drift only — patch/minor never warn).
 */
import { useMemo, useState, createContext, useContext, type ReactNode } from "react";
import { Link, NavLink, Outlet, useLocation, useSearchParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { Button } from "@/shared/components/ui/button";
import { EmptyState } from "@/shared/components/feedback/empty-state";
import { DOC_ARTICLES, DOCS_VERSION } from "@/web/docs/articles";
import { highlightParts, isMajorDrift, searchArticles } from "@/web/docs/docSearch";
import { isDriftDismissed as driftDismissedInStorage, markDriftDismissed } from "@/web/docs/driftDismiss";
import { t, type DocsLang } from "@/web/docs/types";

interface DocsContextValue {
  lang: DocsLang;
  setLang: (lang: DocsLang) => void;
}

export const DocsLangContext = createContext<DocsContextValue>({ lang: "vi", setLang: () => undefined });

/** Article pages read the active language through this hook. */
export function useDocsLang(): DocsLang {
  return useContext(DocsLangContext).lang;
}

export function DocsLayout(): ReactNode {
  const [lang, setLang] = useState<DocsLang>("vi");
  const [query, setQuery] = useState("");
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const activeArticleId = location.pathname.split("/").pop() ?? "";

  const hits = useMemo(() => searchArticles(DOC_ARTICLES, query, lang), [query, lang]);
  const activeArticle = DOC_ARTICLES.find((article) => article.id === activeArticleId);

  // Version drift: the extension may hand off its version via ?ext_version=
  // (FE-37 deep-link). Only a MAJOR ahead of the docs stamp warns.
  const extVersion = searchParams.get("ext_version") ?? "";
  const drift = isMajorDrift(DOCS_VERSION, extVersion);
  // F04-C5: URL param + sessionStorage (per extension version) — same rule as
  // HomePage; a NEW extension version warns again.
  const driftDismissed =
    searchParams.get("drift_dismissed") === "1" || driftDismissedInStorage(extVersion);

  return (
    <DocsLangContext.Provider value={{ lang, setLang }}>
      <div className="mx-auto flex min-h-screen max-w-6xl flex-col px-4 py-6 lg:flex-row lg:gap-8 lg:px-6">
        <aside className="lg:w-64 lg:shrink-0" aria-label="Điều hướng tài liệu">
          <Link
            to="/dashboard"
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground"
          >
            <ArrowLeft size={14} aria-hidden />
            Dashboard
          </Link>
          <Link to="/docs" className="mt-3 block text-lg font-semibold text-foreground">
            ReadHead Docs
          </Link>
          <div className="mt-2 flex gap-1" role="group" aria-label="Ngôn ngữ tài liệu">
            {(["vi", "en"] as const).map((code) => (
              <Button
                key={code}
                size="sm"
                variant={lang === code ? "default" : "outline"}
                onClick={() => setLang(code)}
              >
                {code === "vi" ? "Tiếng Việt" : "English"}
              </Button>
            ))}
          </div>
          <input
            type="search"
            aria-label="Tìm kiếm tài liệu"
            placeholder={t({ vi: "Tìm trong tài liệu…", en: "Search the docs…" }, lang)}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="mt-3 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
          />
          {query.trim() === "" ? (
            <nav className="mt-4 space-y-1 text-sm">
              {DOC_ARTICLES.map((article) => (
                <NavLink
                  key={article.id}
                  to={`/docs/${article.id}`}
                  className={({ isActive }) =>
                    `block rounded-md px-3 py-2 ${isActive ? "bg-muted font-semibold text-foreground" : "text-muted-foreground hover:bg-muted"}`
                  }
                >
                  {t(article.title, lang)}
                </NavLink>
              ))}
            </nav>
          ) : hits.length > 0 ? (
            <ul className="mt-4 space-y-2 text-sm" aria-label="Kết quả tìm kiếm">
              {hits.map((hit) => (
                <li key={hit.article.id}>
                  <Link
                    to={`/docs/${hit.article.id}`}
                    onClick={() => setQuery("")}
                    className="block rounded-md px-3 py-2 hover:bg-muted"
                  >
                    <span className="font-medium text-foreground">
                      {highlightParts(t(hit.article.title, lang), query).map((part, index) =>
                        part.highlighted ? (
                          <mark key={index} className="bg-yellow-200 dark:bg-yellow-800">
                            {part.text}
                          </mark>
                        ) : (
                          <span key={index}>{part.text}</span>
                        ),
                      )}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">{hit.matchedHeading}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-4 rounded-md px-3 py-2 text-xs text-muted-foreground">
              {t(
                {
                  vi: "Không có bài nào khớp từ khóa. Thử từ khóa khác, hoặc xem danh sách đầy đủ.",
                  en: "No articles match your search. Try different keywords, or browse the full list.",
                },
                lang,
              )}
            </p>
          )}
        </aside>

        <div className="mt-6 min-w-0 flex-1 lg:mt-0">
          {drift && !driftDismissed ? (
            <div role="status" className="mb-4 flex items-start justify-between gap-3 rounded-md border border-amber-400/60 bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">
              <span>
                {t(
                  {
                    vi: "Tài liệu này được viết cho phiên bản cũ hơn — một số bước có thể khác với extension bạn đang dùng.",
                    en: "These guides were written for an older version — some steps may differ.",
                  },
                  lang,
                )}
              </span>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  markDriftDismissed(extVersion);
                  setSearchParams((previous) => {
                    previous.set("drift_dismissed", "1");
                    return previous;
                  });
                }}
              >
                {t({ vi: "Đã hiểu", en: "Dismiss" }, lang)}
              </Button>
            </div>
          ) : null}

          {query.trim() !== "" ? (
            <section aria-label="Kết quả tìm kiếm chi tiết" className="space-y-4">
              {hits.length === 0 ? (
                <EmptyState
                  title={t({ vi: "Không có bài nào khớp từ khóa", en: "No articles match your search" }, lang)}
                  description={t(
                    { vi: "Thử từ khóa khác, hoặc xem danh sách đầy đủ tài liệu.", en: "Try different keywords, or browse the full list." },
                    lang,
                  )}
                  action={<Link to="/docs" onClick={() => setQuery("")} className="text-sm text-primary underline">{t({ vi: "Xem tất cả", en: "Browse all" }, lang)}</Link>}
                />
              ) : (
                hits.map((hit) => (
                  <article key={hit.article.id} className="rounded-lg border border-border bg-card p-4">
                    <h2 className="text-base font-semibold text-foreground">
                      {highlightParts(t(hit.article.title, lang), query).map((part, index) =>
                        part.highlighted ? (
                          <mark key={index} className="bg-yellow-200 dark:bg-yellow-800">
                            {part.text}
                          </mark>
                        ) : (
                          <span key={index}>{part.text}</span>
                        ),
                      )}
                    </h2>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {highlightParts(hit.matchedBody, query).map((part, index) =>
                        part.highlighted ? (
                          <mark key={index} className="bg-yellow-200 dark:bg-yellow-800">
                            {part.text}
                          </mark>
                        ) : (
                          <span key={index}>{part.text}</span>
                        ),
                      )}
                    </p>
                    <Link
                      to={`/docs/${hit.article.id}`}
                      onClick={() => setQuery("")}
                      className="mt-2 inline-block text-sm text-primary underline"
                    >
                      {t({ vi: "Xem bài viết →", en: "Read article →" }, lang)}
                    </Link>
                  </article>
                ))
              )}
            </section>
          ) : (
            <div className="flex flex-col gap-8 xl:flex-row-reverse">
              {activeArticle ? (
                <nav aria-label="Mục lục trang này" className="xl:w-52 xl:shrink-0">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {t({ vi: "Trong trang này", en: "On this page" }, lang)}
                  </p>
                  <ul className="mt-2 space-y-1 text-sm">
                    {activeArticle.sections.map((section) => (
                      <li key={section.id}>
                        <a href={`#${section.id}`} className="text-muted-foreground underline-offset-4 hover:text-foreground hover:underline">
                          {t(section.heading, lang)}
                        </a>
                      </li>
                    ))}
                  </ul>
                </nav>
              ) : null}
              <div className="min-w-0 flex-1">
                <Outlet />
              </div>
            </div>
          )}
        </div>
      </div>
    </DocsLangContext.Provider>
  );
}
