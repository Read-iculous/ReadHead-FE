/**
 * Docs tests (FE-22) — content copy accuracy is NOT unit-testable (spec:
 * manual review), so this suite covers the mechanical contracts:
 * real-time search (incl. Vietnamese diacritic-insensitivity), zero-result
 * empty state, the version-drift banner rule (MAJOR drift only), highlight
 * splitting, and the layout rendering smoke with the vi/en switcher.
 */
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, describe, expect, it } from "vitest";
import { DOC_ARTICLES } from "@/web/docs/articles";
import { highlightParts, isMajorDrift, searchArticles } from "@/web/docs/docSearch";
import { DocsLayout } from "@/web/pages/docs/DocsLayout";
import { DocsIndexPage } from "@/web/pages/docs/DocsIndexPage";

afterEach(cleanup);

function renderDocs(initialPath = "/docs"): ReturnType<typeof render> {
  return render(
    <MemoryRouter initialEntries={[initialPath]}>
      <Routes>
        <Route path="/docs" element={<DocsLayout />}>
          <Route index element={<DocsIndexPage />} />
          <Route path=":articleId" element={<DocsIndexPage />} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe("searchArticles", () => {
  it("finds the BYOK guide via 'OpenAI key' and accessibility via 'Dyslexia'", () => {
    const openAi = searchArticles(DOC_ARTICLES, "OpenAI key", "en");
    expect(openAi[0]?.article.id).toBe("byok-setup");
    const dyslexia = searchArticles(DOC_ARTICLES, "Dyslexia", "en");
    expect(dyslexia[0]?.article.id).toBe("accessibility");
  });

  it("is diacritic-insensitive for Vietnamese queries", () => {
    const hits = searchArticles(DOC_ARTICLES, "cai dat", "vi");
    expect(hits[0]?.article.id).toBe("installation");
  });

  it("covers the 7 core features in the daily-use guide (F-L10 regression guard)", () => {
    const queries = ["menu nổi", "hint chip", "gaze", "dwell", "quiz", "ghi chú", "chat"];
    for (const q of queries) {
      const hits = searchArticles(DOC_ARTICLES, q, "vi");
      expect(hits.some((h) => h.article.id === "using-extension")).toBe(true);
    }
  });

  it("returns no hits for an unrelated query (empty state path)", () => {
    expect(searchArticles(DOC_ARTICLES, "zzzqqqxxx", "en")).toHaveLength(0);
  });
});

describe("highlightParts", () => {
  it("splits text around the query with exactly one highlighted part", () => {
    const parts = highlightParts("Get an OpenAI API key", "openai");
    expect(parts.filter((part) => part.highlighted).map((part) => part.text)).toEqual(["OpenAI"]);
  });

  it("returns a single plain part when the query is absent", () => {
    expect(highlightParts("plain text", "zzz")).toEqual([{ text: "plain text", highlighted: false }]);
  });
});

describe("isMajorDrift", () => {
  it("warns only when the extension MAJOR is ahead of the docs stamp", () => {
    expect(isMajorDrift("0.1", "1.0.0")).toBe(true);
    expect(isMajorDrift("0.1", "0.9.9")).toBe(false); // minor/patch drift — no warn
    expect(isMajorDrift("0.1", "0.1.0")).toBe(false);
    expect(isMajorDrift("0.1", "garbage")).toBe(false);
  });
});

describe("DocsLayout rendering", () => {
  it("renders the article list and the vi (default) language switcher", async () => {
    renderDocs();
    expect(screen.getByText("Trung tâm trợ giúp")).toBeTruthy();
    expect(screen.getAllByText("Cài đặt extension ReadHead").length).toBeGreaterThan(0);
    expect(screen.getByLabelText("Tìm kiếm tài liệu")).toBeTruthy();
  });

  it("switches to English and back (BR-38 both languages)", async () => {
    const user = userEvent.setup();
    renderDocs();
    await user.click(screen.getByRole("button", { name: "English" }));
    expect(screen.getByText("Help Center")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Tiếng Việt" }));
    expect(screen.getByText("Trung tâm trợ giúp")).toBeTruthy();
  });

  it("shows search results with highlighted terms and navigates", async () => {
    const user = userEvent.setup();
    renderDocs();
    await user.type(screen.getByLabelText("Tìm kiếm tài liệu"), "OpenAI");
    expect(await screen.findByText("Xem bài viết →")).toBeTruthy();
    // Highlighted <mark> exists in the results list.
    expect(document.querySelectorAll("mark").length).toBeGreaterThan(0);
  });

  it("renders the zero-result empty state — never a blank pane", async () => {
    const user = userEvent.setup();
    renderDocs();
    await user.type(screen.getByLabelText("Tìm kiếm tài liệu"), "zzzqqqxxx");
    expect(await screen.findByText("Không có bài nào khớp từ khóa")).toBeTruthy();
  });

  it("shows the version-drift banner for a major-ahead extension and dismisses it", async () => {
    const user = userEvent.setup();
    sessionStorage.clear();
    renderDocs("/docs?ext_version=1.2.0");
    expect(screen.getByRole("status")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Đã hiểu" }));
    expect(screen.queryByRole("status")).toBeNull();
    sessionStorage.clear();
  });

  it("keeps the drift banner dismissed for the session and warns again on a NEW version (F04-C5)", async () => {
    const user = userEvent.setup();
    sessionStorage.clear();
    renderDocs("/docs?ext_version=1.2.0");
    await user.click(screen.getByRole("button", { name: "Đã hiểu" }));
    cleanup();
    // same version, different URL → still quiet
    renderDocs("/docs/byok-setup?ext_version=1.2.0");
    expect(screen.queryByRole("status")).toBeNull();
    cleanup();
    // a NEW extension version warns again
    renderDocs("/docs?ext_version=2.0.0");
    expect(screen.getByRole("status")).toBeTruthy();
    sessionStorage.clear();
  });

  it("shows NO banner for patch/minor drift", () => {
    renderDocs("/docs?ext_version=0.1.9");
    expect(screen.queryByRole("status")).toBeNull();
  });
});
