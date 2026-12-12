/**
 * Docs search + version drift (FE-22).
 * - `searchArticles`: real-time full-text filter over title/summary/keywords/
 *   section headings and body (case-insensitive, diacritic-insensitive for
 *   Vietnamese via NFD stripping) with a matched-section snippet.
 * - `highlightParts`: splits text around the query for <mark> highlighting.
 * - `isMajorDrift`: version-drift banner rule — ONLY a major version of the
 *   installed extension AHEAD of the docs stamp warns; patch/minor never do.
 */
import type { DocArticle, DocsLang } from "./types";
import { t } from "./types";

export interface ArticleSearchHit {
  article: DocArticle;
  /** Matched section (first hit) for the result snippet. */
  matchedHeading: string;
  matchedBody: string;
}

function normalize(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "") // strip Vietnamese diacritics
    .replace(/đ/g, "d");
}

export function searchArticles(articles: DocArticle[], rawQuery: string, lang: DocsLang): ArticleSearchHit[] {
  const tokens = normalize(rawQuery).split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return [];
  const hits: ArticleSearchHit[] = [];
  for (const article of articles) {
    // AND-match: every token must appear somewhere in the article's text —
    // "OpenAI key" matches even though the exact phrase does not exist.
    const haystack = normalize(
      [
        t(article.title, lang),
        t(article.summary, lang),
        ...article.keywords,
        ...article.sections.flatMap((section) => [
          t(section.heading, lang),
          ...(section.body ?? []).map((paragraph) => t(paragraph, lang)),
          ...(section.steps ?? []).map((step) => t(step, lang)),
        ]),
      ].join("\n"),
    );
    if (!tokens.every((token) => haystack.includes(token))) continue;

    // Snippet: the first section containing ANY token; a keyword-only match
    // (e.g. the "dyslexia" keyword) falls back to the article's first section.
    const section =
      article.sections.find((candidate) => {
        const sectionText = normalize(
          [
            t(candidate.heading, lang),
            ...candidate.body.map((paragraph) => t(paragraph, lang)),
            ...(candidate.steps ?? []).map((step) => t(step, lang)),
          ].join("\n"),
        );
        return tokens.some((token) => sectionText.includes(token));
      }) ?? article.sections[0];
    const paragraph =
      section.body.find((candidate) => tokens.some((token) => normalize(t(candidate, lang)).includes(token))) ??
      section.body[0];
    hits.push({
      article,
      matchedHeading: t(section.heading, lang),
      matchedBody: paragraph !== undefined ? t(paragraph, lang) : t(section.heading, lang),
    });
  }
  return hits;
}

export interface HighlightPart {
  text: string;
  highlighted: boolean;
}

/** Split `text` into plain/highlighted parts around the (normalized) query. */
export function highlightParts(text: string, rawQuery: string): HighlightPart[] {
  const query = rawQuery.trim();
  if (!query) return [{ text, highlighted: false }];
  const hay = normalize(text);
  const needle = normalize(query);
  const index = hay.indexOf(needle);
  if (index === -1) return [{ text, highlighted: false }];
  // Diacritic stripping can shift offsets — clamp to the raw string bounds.
  const start = Math.min(index, text.length);
  const end = Math.min(index + needle.length, text.length);
  return [
    { text: text.slice(0, start), highlighted: false },
    { text: text.slice(start, end), highlighted: true },
    { text: text.slice(end), highlighted: false },
  ].filter((part) => part.text.length > 0);
}

/** Major-drift rule: warn ONLY when the extension's MAJOR is ahead of the docs stamp. */
export function isMajorDrift(docsVersion: string, extensionVersion: string): boolean {
  const docsMajor = Number.parseInt(docsVersion.split(".")[0] ?? "0", 10);
  const extMajor = Number.parseInt(extensionVersion.split(".")[0] ?? "0", 10);
  if (Number.isNaN(docsMajor) || Number.isNaN(extMajor)) return false;
  return extMajor > docsMajor;
}
