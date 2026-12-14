/**
 * Pure-logic tests for the FE-40 spike (no canvas — the pretext-dependent
 * harness itself only runs in real Chromium via `npm run spike:pretext`).
 */
import { describe, expect, it } from "vitest";
import { SPIKE_ARTICLES, SPIKE_LINE_HEIGHT, SPIKE_WIDTH, articleWordCount, wordCount } from "../articles";
import { BIONIC_RATIO, bionicItems } from "../bionic";

describe("spike articles (FE-40)", () => {
  it("has exactly the 5 gate articles including a long Vietnamese one and an RTL one", () => {
    expect(SPIKE_ARTICLES).toHaveLength(5);
    expect(SPIKE_ARTICLES.map((a) => a.id)).toEqual(["medium", "wikipedia", "nytimes", "vietnamese", "arabic"]);
    expect(SPIKE_ARTICLES.find((a) => a.id === "arabic")?.direction).toBe("rtl");
    expect(SPIKE_ARTICLES.find((a) => a.id === "arabic")?.locale).toBe("ar");
  });

  it("provides enough volume for a meaningful ms/1000-words measurement (>2000 words total)", () => {
    const total = SPIKE_ARTICLES.reduce((sum, a) => sum + articleWordCount(a), 0);
    expect(total).toBeGreaterThan(2000);
    // Long Vietnamese article really is long.
    expect(articleWordCount(SPIKE_ARTICLES.find((a) => a.id === "vietnamese")!)).toBeGreaterThan(300);
  });

  it("declares a named font (never a generic family) and consistent layout constants", () => {
    for (const article of SPIKE_ARTICLES) {
      expect(article.font).toMatch(/^16px [A-Z]/);
      expect(article.font).not.toContain("system-ui");
      expect(article.font).not.toContain("sans-serif");
    }
    expect(SPIKE_WIDTH).toBeGreaterThan(0);
    expect(SPIKE_LINE_HEIGHT).toBeGreaterThan(SPIKE_WIDTH / 1000);
  });

  it("wordCount handles whitespace-only and multi-space text", () => {
    expect(wordCount("")).toBe(0);
    expect(wordCount("   ")).toBe(0);
    expect(wordCount("một  hai\tba")).toBe(3);
  });
});

describe("bionicItems (FE-40 rich-inline segmentation)", () => {
  const fonts = { regular: "400 16px Georgia", bold: "700 16px Georgia" };

  it("bolds ~40% of each word and keeps the rest regular", () => {
    const items = bionicItems("reader", fonts);
    expect(items).toEqual([
      { text: "rea", font: fonts.bold },
      { text: "der", font: fonts.regular },
    ]);
  });

  it("preserves whitespace runs as regular items", () => {
    const items = bionicItems("a  b", fonts);
    expect(items).toEqual([
      { text: "a", font: fonts.bold },
      { text: "  ", font: fonts.regular },
      { text: "b", font: fonts.bold },
    ]);
  });

  it("single-char words go fully bold; the prefix cut never drops below 1 char", () => {
    expect(bionicItems("a", fonts)).toEqual([{ text: "a", font: fonts.bold }]);
    expect(bionicItems("hi", fonts)).toEqual([
      { text: "h", font: fonts.bold },
      { text: "i", font: fonts.regular },
    ]);
  });

  it("round-trips: concatenating item texts restores the input exactly", () => {
    const text = "Việt Nam đọc   nhanh hơn, không mất nội dung!";
    const joined = bionicItems(text, fonts)
      .map((item) => item.text)
      .join("");
    expect(joined).toBe(text);
  });

  it("uses the documented 0.4 bionic ratio", () => {
    expect(BIONIC_RATIO).toBe(0.4);
  });
});
