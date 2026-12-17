/**
 * HighlightManager tests (FE-19) — anchor + context-hash matching, overlap
 * split/merge, pristine-text removal, dynamic re-hydration observer, and the
 * stale-anchor ("highlight no longer on page") state.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  HighlightManager,
  MARK_CLASS,
  type HighlightAnchor,
} from "../HighlightManager";
import type { HighlightItem } from "@/shared/types/highlights";

function highlightItem(partial: Partial<HighlightItem> = {}): HighlightItem {
  return {
    id: "h-1",
    page_url: "https://example.test/article",
    highlighted_text: "target passage",
    user_note: null,
    color: "yellow",
    version: 1,
    is_deleted: false,
    created_at: "2026-12-08T00:00:00Z",
    updated_at: "2026-12-08T00:00:00Z",
    ...partial,
  };
}

function makeRange(doc: Document, textNode: Text, start: number, end: number): Range {
  const range = doc.createRange();
  range.setStart(textNode, start);
  range.setEnd(textNode, end);
  return range;
}

let manager: HighlightManager;

beforeEach(() => {
  document.body.innerHTML = "";
  manager = new HighlightManager(document);
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("mark application + pristine removal", () => {
  it("wraps the range in <mark> with id + color and never alters text content", () => {
    const p = document.createElement("p");
    p.textContent = "before target passage after";
    document.body.appendChild(p);
    const textNode = p.firstChild as Text;
    const textBefore = p.textContent;

    const mark = manager.applyMark("h-1", makeRange(document, textNode, 7, 21), "green");
    expect(mark).toBeTruthy();
    expect(p.textContent).toBe(textBefore);
    expect(mark?.className).toBe(MARK_CLASS);
    expect(mark?.dataset.highlightId).toBe("h-1");
    expect(mark?.dataset.rhColor).toBe("green");
    expect(mark?.textContent).toBe("target passage");

    manager.removeHighlight("h-1");
    expect(document.querySelectorAll("mark").length).toBe(0);
    expect(p.textContent).toBe(textBefore); // pristine restoration
  });

  it("recolors existing marks via setColor", () => {
    const p = document.createElement("p");
    p.textContent = "target passage";
    document.body.appendChild(p);
    manager.applyMark("h-1", makeRange(document, p.firstChild as Text, 0, 14), "yellow");
    manager.setColor("h-1", "pink");
    const mark = document.querySelector<HTMLElement>("mark");
    expect(mark?.dataset.rhColor).toBe("pink");
    expect(mark?.style.backgroundColor).toContain("244, 114, 182");
  });
});

describe("overlap split/merge", () => {
  it("splits the ancestor mark when a new highlight partially overlaps", () => {
    const p = document.createElement("p");
    p.textContent = "alpha bravo charlie delta";
    document.body.appendChild(p);
    const textNode = p.firstChild as Text;

    // First highlight covers "bravo charlie".
    manager.applyMark("h-1", makeRange(document, textNode, 6, 19), "yellow");
    // Second highlight covers "charlie delta" — partial overlap with h-1.
    const range = manager.findRange("charlie delta", null);
    expect(range).toBeTruthy();
    const mark2 = manager.applyMark("h-2", range!.range, "blue");
    expect(mark2).toBeTruthy();

    // The tree stays flat, no duplicated text.
    expect(p.textContent).toBe("alpha bravo charlie delta");
    const marks = [...document.querySelectorAll("mark")];
    const h2Text = marks
      .filter((m) => m.dataset.highlightId === "h-2")
      .map((m) => m.textContent)
      .join("");
    expect(h2Text).toBe("charlie delta");
    // h-1 kept only its non-overlapping part (split, not nested).
    const h1Text = marks
      .filter((m) => m.dataset.highlightId === "h-1")
      .map((m) => m.textContent)
      .join("");
    expect(h1Text).toBe("bravo ");
  });

  it("merges adjacent same-id marks and unwraps nested same-id artifacts", () => {
    const p = document.createElement("p");
    p.textContent = "aaabbb";
    document.body.appendChild(p);
    const textNode = p.firstChild as Text;
    manager.applyMark("h-1", makeRange(document, textNode, 0, 3), "yellow");
    manager.applyMark("h-1", makeRange(document, p.lastChild as Text, 0, 3), "yellow");
    const marks = document.querySelectorAll("mark");
    // Adjacent same-id marks merge into ONE continuous mark.
    expect(marks.length).toBe(1);
    expect(marks[0]?.textContent).toBe("aaabbb");
  });
});

describe("anchor + context-hash matching", () => {
  it("finds a range after DOM rebuild using the stored context anchor", () => {
    const p = document.createElement("p");
    p.textContent = "The intro sentence. A unique prefix and target passage plus a suffix tail.";
    document.body.appendChild(p);
    const textNode = p.firstChild as Text;

    const range = makeRange(document, textNode, 40, 54); // "target passage"
    const anchor = manager.captureAnchor("h-1", range);
    expect(anchor.id).toBe("h-1");
    expect(anchor.prefix.length).toBeLessThanOrEqual(32);
    expect(anchor.suffix.length).toBeLessThanOrEqual(32);

    // Simulate an SPA re-render: fresh DOM, same text.
    const manager2 = new HighlightManager(document);
    const found = manager2.findRange("target passage", anchor);
    expect(found).toBeTruthy();
    expect(found!.range.toString()).toBe("target passage");
    // Context scoring boosted the match (score > base 1).
    expect(found!.score).toBeGreaterThan(1);
  });

  it("prefers the context-matching occurrence among repeated snippets", () => {
    const p = document.createElement("p");
    p.textContent = "first target passage middle second target passage end";
    document.body.appendChild(p);
    // Anchor around the SECOND occurrence (text immediately before it).
    const anchor: HighlightAnchor = {
      id: "h-9",
      prefix: "middle second",
      suffix: "end",
    };
    const found = manager.findRange("target passage", anchor);
    expect(found?.range.toString()).toBe("target passage");
    // The chosen range must lie in the SECOND half of the paragraph.
    const fullText = p.textContent ?? "";
    const startNodeText = found!.range.startContainer.textContent ?? "";
    const absStart = fullText.indexOf(startNodeText) + found!.range.startOffset;
    expect(absStart).toBeGreaterThan(20);
  });

  it("matches across whitespace reformatting (normalized snippet)", () => {
    const p = document.createElement("p");
    p.textContent = "intro   target\n  passage   outro";
    document.body.appendChild(p);
    const found = manager.findRange("target passage", null);
    expect(found).toBeTruthy();
    expect(found!.range.toString().replace(/\s+/g, " ").trim()).toBe("target passage");
  });

  // F-HYD-1 (real-stack E2E 2026-12-17): a LEADING whitespace text node
  // ("<body>\n<article>") used to push an extra normToRaw entry and shift
  // EVERY re-hydrated range one character left (mark covered the previous
  // element's last char and missed the snippet's last char).
  it("keeps hydration boundaries exact when the document text starts with whitespace", () => {
    document.body.appendChild(document.createTextNode("\n"));
    const h2 = document.createElement("h2");
    h2.textContent = "Tiêu đề bài A";
    const p = document.createElement("p");
    p.textContent = "kim chỉ delete C03 xóa từ popover.";
    document.body.append(h2, p);
    const applied = manager.applyHighlight(
      highlightItem({ highlighted_text: "kim chỉ delete C03" }),
      null,
    );
    expect(applied).toBe(true);
    const mark = document.querySelector<HTMLElement>("mark");
    expect(mark?.textContent).toBe("kim chỉ delete C03"); // no "A" prefix, no missing last char
    expect(p.textContent).toBe("kim chỉ delete C03 xóa từ popover.");
  });
});

describe("stale anchor (highlight no longer on page)", () => {
  it("does NOT force-apply and reports the id as missing", () => {
    const p = document.createElement("p");
    p.textContent = "the article changed completely";
    document.body.appendChild(p);
    const applied = manager.applyHighlight(
      highlightItem({ highlighted_text: "vanished passage" }),
      { id: "h-1", prefix: "old prefix", suffix: "old suffix" },
    );
    expect(applied).toBe(false);
    expect(manager.isMissing("h-1")).toBe(true);
    expect(manager.getMissingIds()).toContain("h-1");
    expect(document.querySelectorAll("mark").length).toBe(0);
  });

  it("re-applies on a later successful findRange (missing cleared)", () => {
    const p = document.createElement("p");
    p.textContent = "placeholder";
    document.body.appendChild(p);
    manager.applyHighlight(highlightItem(), { id: "h-1", prefix: "", suffix: "" });
    expect(manager.isMissing("h-1")).toBe(true);

    // The passage appears (lazy content load) → re-hydration succeeds.
    p.textContent = "now the target passage exists";
    const applied = manager.applyHighlight(highlightItem(), { id: "h-1", prefix: "", suffix: "" });
    expect(applied).toBe(true);
    expect(manager.isMissing("h-1")).toBe(false);
  });
});

describe("dynamic re-hydration observer (300ms debounce)", () => {
  it("coalesces DOM mutations and resolves once after the quiet period", async () => {
    vi.useFakeTimers();
    try {
      const resolve = vi.fn();
      const stop = manager.startRehydrationObserver(resolve, 300);
      const div = document.createElement("div");
      document.body.appendChild(div); // mutation 1
      div.textContent = "late ad banner"; // mutation 2
      div.remove(); // mutation 3 — all inside one quiet window
      await vi.advanceTimersByTimeAsync(299);
      expect(resolve).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(10);
      expect(resolve).toHaveBeenCalledTimes(1);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it("re-fires after new mutations following a resolved window", async () => {
    vi.useFakeTimers();
    try {
      const resolve = vi.fn();
      const stop = manager.startRehydrationObserver(resolve, 300);
      document.body.appendChild(document.createElement("section"));
      await vi.advanceTimersByTimeAsync(300);
      expect(resolve).toHaveBeenCalledTimes(1);
      document.body.appendChild(document.createElement("aside"));
      await vi.advanceTimersByTimeAsync(300);
      expect(resolve).toHaveBeenCalledTimes(2);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("overlay safety", () => {
  it("never marks inside ReadHead's own overlay", () => {
    const host = document.createElement("readhead-overlay-root");
    const inner = document.createElement("div");
    inner.textContent = "target passage";
    host.appendChild(inner);
    document.body.appendChild(host);
    const textNode = inner.firstChild as Text;
    const mark = manager.applyMark("h-1", makeRange(document, textNode, 0, 14), "yellow");
    expect(mark).toBeNull();
    expect(host.querySelector("mark")).toBeNull();
  });
});
