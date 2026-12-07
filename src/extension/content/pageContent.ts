/** Shared article extraction and citation reveal for both content-script surfaces. */
import { Readability } from "@mozilla/readability";
import { locateText } from "./textAnchor";
import { truncateUtf8, utf8Size } from "@/shared/services/utf8";
import type { PageContent } from "@/shared/types/messages";

/** Extract the readable article from the live DOM (Readability, p-1..p-N). */
export function extractArticle(): PageContent {
  const article = new Readability(document.cloneNode(true) as Document).parse();
  const parsed = article?.content
    ? new DOMParser().parseFromString(article.content, "text/html")
    : null;
  const paragraphs = parsed
    ? Array.from(parsed.querySelectorAll("p,h1,h2,h3,li,blockquote,pre"))
        .map((node) => node.textContent?.trim())
        .filter(Boolean)
        .join("\n")
    : "";
  const raw =
    paragraphs ||
    article?.textContent?.trim() ||
    Array.from(document.querySelectorAll("article p, main p"))
      .map((node) => node.textContent?.trim())
      .filter(Boolean)
      .join("\n");
  if (!raw)
    throw new Error(
      "Chưa tìm thấy nội dung bài viết. Hãy chọn đoạn văn trên trang.",
    );
  return {
    url: location.href,
    title: article?.title || document.title || location.href,
    text: truncateUtf8(raw, 102400),
    selection: truncateUtf8(
      window.getSelection()?.toString().trim() || "",
      10000,
    ),
    truncated: utf8Size(raw) > 102400,
  };
}

/** Scroll to and select the unique occurrence of a citation snippet. */
export function revealLocally(pageUrl: string, text: string): boolean {
  if (pageUrl !== location.href) return false;
  const range = locateText(text);
  if (!range) return false;
  range.startContainer.parentElement?.scrollIntoView({
    behavior: "smooth",
    block: "center",
  });
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  return true;
}
