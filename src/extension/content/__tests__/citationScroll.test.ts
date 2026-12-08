/**
 * Citation scroll matcher tests (FE-12) — text-based paragraph matching for
 * the host-page scroll (pure function; jsdom DOM for the glue).
 */
import { describe, expect, it } from "vitest";
import { matchCitationTarget } from "@/extension/content/citationScroll";

function el(text: string): { textContent: string | null; element: HTMLElement } {
  const element = document.createElement("p");
  element.textContent = text;
  return { textContent: text, element };
}

describe("matchCitationTarget (FE-12)", () => {
  const candidates = [
    el("Giới thiệu về vật lý lượng tử."),
    el("Phương trình Schrödinger mô tả sự tiến hóa của trạng thái   lượng tử."),
    el("Kết luận."),
  ];

  it("matches the paragraph containing the snippet (whitespace-insensitive)", () => {
    const target = matchCitationTarget(candidates, "Schrödinger mô tả sự tiến hóa của trạng thái lượng tử");
    expect(target).toBe(candidates[1].element);
  });

  it("normalizes case and runs of whitespace on both sides", () => {
    const target = matchCitationTarget(candidates, "  GIỚI THIỆU   VỀ vật  lý  ");
    expect(target).toBe(candidates[0].element);
  });

  it("never matches when the snippet is absent (no wrong-element scroll)", () => {
    expect(matchCitationTarget(candidates, "đoạn không tồn tại trong trang")).toBeNull();
  });

  it("empty/blank snippets never match", () => {
    expect(matchCitationTarget(candidates, "   ")).toBeNull();
    expect(matchCitationTarget(candidates, "")).toBeNull();
  });
});
