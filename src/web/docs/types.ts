/**
 * Static docs contracts (FE-22). Content is authored in Vietnamese (`vi`)
 * and English (`en`) — BR-38. A missing `vi` translation falls back to `en`
 * with no layout breakage; `en` is therefore REQUIRED on every string.
 */

export type DocsLang = "vi" | "en";

/** Localized string — `vi` optional (fallback `en`), `en` mandatory. */
export interface LocalizedText {
  vi?: string;
  en: string;
}

export interface DocLink {
  label: LocalizedText;
  href: string;
  /** External links open in a new tab with rel="noreferrer". */
  external?: boolean;
}

export interface DocImage {
  /** Path under the site root, e.g. "/docs-img/quiz-card.png". Served from
   *  public/docs-img/ in the web build; the figure hides itself when the
   *  file is missing so articles never render a broken image. */
  src: string;
  alt: LocalizedText;
  caption?: LocalizedText;
}

export interface DocSection {
  /** Anchor id for the on-this-page TOC. */
  id: string;
  heading: LocalizedText;
  body: LocalizedText[];
  /** Ordered walkthrough steps (rendered as an <ol>). */
  steps?: LocalizedText[];
  /** Illustrative screenshot — rendered as a figure, hidden while the file is absent. */
  image?: DocImage;
  warning?: LocalizedText;
  links?: DocLink[];
}

export interface DocArticle {
  /** Route slug under /docs. */
  id: string;
  title: LocalizedText;
  summary: LocalizedText;
  /** Extra search terms (both languages) beyond the body text. */
  keywords: string[];
  /** The extension version these guides describe (major.minor stamp). */
  version: string;
  sections: DocSection[];
}

/** Pick the active language with English fallback (BR-38). */
export function t(text: LocalizedText, lang: DocsLang): string {
  return (lang === "vi" ? text.vi : undefined) ?? text.en;
}
