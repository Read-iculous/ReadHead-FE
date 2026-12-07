import { describe, expect, it } from "vitest";
import {
  extractArticle,
  findDensestContainer,
  isCrossOriginFrame,
  PAGE_CONTENT_BYTE_CAP,
  PROTECTED_THRESHOLD_CHARS,
} from "@/extension/content/DOMExtractor";
import { utf8ByteLength } from "@/shared/utils/utf8";

function docFromHtml(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

const ARTICLE_HTML = `
<html><head><title>Readable Article</title></head><body>
<nav>Home About Contact</nav>
<article>
  <h1>Readable Article</h1>
  <p>${"Câu văn đọc được. ".repeat(40)}</p>
  <p>${"Đoạn thứ hai nhiều nội dung. ".repeat(40)}</p>
</article>
<footer>Copyright 2026</footer>
</body></html>`;

describe("DOMExtractor — readability tier (FE-08)", () => {
  it("extracts clean text via Readability, stripping nav/footer", () => {
    const outcome = extractArticle(docFromHtml(ARTICLE_HTML));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.article.fallbackLevel).toBe(0);
    expect(outcome.article.title).toBe("Readable Article");
    expect(outcome.article.textContent).toContain("Câu văn đọc được");
    expect(outcome.article.textContent).not.toContain("Home About Contact");
    expect(outcome.article.textContent).not.toContain("Copyright 2026");
  });

  it("never mutates the source document", () => {
    const doc = docFromHtml(ARTICLE_HTML);
    const before = doc.body.innerHTML;
    extractArticle(doc);
    expect(doc.body.innerHTML).toBe(before);
  });

  it("captures the byline when present", () => {
    const html = ARTICLE_HTML.replace("<article>", '<article><p class="byline">Trần Văn Đọc</p>');
    const outcome = extractArticle(docFromHtml(html));
    expect(outcome.ok).toBe(true);
    if (outcome.ok) expect(outcome.article.byline).toContain("Trần Văn Đọc");
  });
});

describe("DOMExtractor — density fallback tier", () => {
  it("falls back to the densest container when Readability fails", () => {
    // divs with direct text nodes (Readability-unfriendly structure).
    const html = `
    <html><head><title>Obfuscated</title></head><body>
      <div id="chrome">${"menu junk ".repeat(5)}</div>
      <div id="content">${"Nội dung chính của bài viết này rất dài. ".repeat(30)}</div>
    </body></html>`;
    const doc = docFromHtml(html);
    const outcome = extractArticle(doc);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.article.fallbackLevel).toBe(1);
    expect(outcome.article.textContent).toContain("Nội dung chính");

    const dense = findDensestContainer(doc);
    expect(dense).toContain("Nội dung chính");
  });

  it("findDensestContainer returns null without a qualifying container", () => {
    const doc = docFromHtml("<html><body><div>ngắn</div></body></html>");
    expect(findDensestContainer(doc)).toBeNull();
  });
});

describe("DOMExtractor — protected-page tier", () => {
  it("reports protected guidance under 150 characters", () => {
    const doc = docFromHtml(
      "<html><head><title>Paywall</title></head><body><div>Chỉ một dòng ngắn.</div></body></html>",
    );
    const outcome = extractArticle(doc);
    expect(outcome).toMatchObject({ ok: false, reason: "protected" });
    if (!outcome.ok) expect(outcome.message).toContain("bảo vệ");
  });

  it(`uses the ${PROTECTED_THRESHOLD_CHARS}-char gate on the density tier too`, () => {
    const html = `<html><body><div>${"gần đủ ".repeat(20)}</div></body></html>`; // 140 chars
    const outcome = extractArticle(docFromHtml(html));
    expect(outcome.ok).toBe(false);
  });
});

describe("DOMExtractor — payload cap", () => {
  it("caps the extracted text at the 102,400-byte page_content budget", () => {
    const longParagraph = `<p>${"Tiếng Việt dài. ".repeat(12_000)}</p>`;
    const doc = docFromHtml(`<html><head><title>Long</title></head><body><article>${longParagraph}</article></body></html>`);
    const outcome = extractArticle(doc);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.article.truncated).toBe(true);
    expect(utf8ByteLength(outcome.article.textContent)).toBeLessThanOrEqual(PAGE_CONTENT_BYTE_CAP);
  });
});

describe("DOMExtractor — cross-origin frame guard", () => {
  it("treats the top window as same-origin", () => {
    expect(isCrossOriginFrame(window)).toBe(false);
  });
});
