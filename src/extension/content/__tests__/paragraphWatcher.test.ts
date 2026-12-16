/**
 * L7 — the proactive hint's active-paragraph resolver: landmark-less pages,
 * late-rendered prose and SPA navigations all get observed paragraphs.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_OBSERVED,
  MIN_PROSE_CHARS,
  ParagraphWatcher,
  collectProseParagraphs,
} from "@/extension/content/paragraphWatcher";

const PROSE = "Đây là một đoạn văn đủ dài để được coi là nội dung bài viết thật sự. ".repeat(2);

class FakeIntersectionObserver {
  static instances: FakeIntersectionObserver[] = [];
  readonly observed: Element[] = [];
  constructor(readonly callback: IntersectionObserverCallback) {
    FakeIntersectionObserver.instances.push(this);
  }
  observe(element: Element) {
    this.observed.push(element);
  }
  disconnect() {
    this.observed.length = 0;
  }
  unobserve() {}
  takeRecords() {
    return [];
  }
  fire(element: Element, ratio: number) {
    this.callback(
      [{ target: element, isIntersecting: true, intersectionRatio: ratio } as unknown as IntersectionObserverEntry],
      this as unknown as IntersectionObserver,
    );
  }
}

function paragraph(text: string): string {
  return `<p>${text}</p>`;
}

beforeEach(() => {
  FakeIntersectionObserver.instances = [];
  vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
  document.body.innerHTML = "";
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("collectProseParagraphs", () => {
  it("uses article/main paragraphs when they hold enough prose", () => {
    document.body.innerHTML = `<main>${paragraph(PROSE).repeat(3)}</main>${paragraph(PROSE)}`;
    expect(collectProseParagraphs(document)).toHaveLength(3);
  });

  it("falls back to prose paragraphs outside page chrome when there is no article/main", () => {
    document.body.innerHTML = `
      <nav>${paragraph(PROSE)}</nav>
      <div class="post">${paragraph(PROSE)}${paragraph(PROSE)}${paragraph("Ngắn")}</div>
      <footer>${paragraph(PROSE)}</footer>`;
    const found = collectProseParagraphs(document);
    expect(found).toHaveLength(2);
    expect(found.every((p) => (p.textContent ?? "").length >= MIN_PROSE_CHARS)).toBe(true);
    expect(found.some((p) => p.closest("nav, footer"))).toBe(false);
  });

  it("caps the candidate list", () => {
    document.body.innerHTML = `<div>${paragraph(PROSE).repeat(MAX_OBSERVED + 10)}</div>`;
    expect(collectProseParagraphs(document)).toHaveLength(MAX_OBSERVED);
  });
});

describe("ParagraphWatcher", () => {
  it("reports the most visible paragraph to the tracker", () => {
    document.body.innerHTML = `<article>${paragraph(PROSE).repeat(3)}</article>`;
    const onActive = vi.fn();
    const watcher = new ParagraphWatcher({ onActive });
    watcher.start();
    const io = FakeIntersectionObserver.instances[0];
    expect(io.observed).toHaveLength(3);
    io.fire(io.observed[1], 0.75);
    expect(onActive).toHaveBeenCalledWith(io.observed[1].textContent, io.observed[1]);
  });

  it("picks up prose rendered AFTER start (debounced re-scan)", async () => {
    const watcher = new ParagraphWatcher({ onActive: vi.fn(), rescanDelayMs: 10 });
    watcher.start();
    const io = FakeIntersectionObserver.instances[0];
    expect(io.observed).toHaveLength(0);

    const late = document.createElement("div");
    late.innerHTML = paragraph(PROSE).repeat(2);
    document.body.appendChild(late);
    await vi.waitFor(() => expect(io.observed).toHaveLength(2));

    // Further growth only observes the NEW paragraphs.
    late.insertAdjacentHTML("beforeend", paragraph(PROSE));
    await vi.waitFor(() => expect(io.observed).toHaveLength(3));
    watcher.stop();
  });

  it("reset() observes the new page's paragraphs after an SPA navigation", () => {
    document.body.innerHTML = `<article>${paragraph(PROSE).repeat(3)}</article>`;
    const watcher = new ParagraphWatcher({ onActive: vi.fn() });
    watcher.start();
    const io = FakeIntersectionObserver.instances[0];

    document.body.innerHTML = `<section>${paragraph(PROSE).repeat(2)}</section>`;
    watcher.reset();
    expect(io.observed).toHaveLength(2);
    expect(io.observed.every((p) => p.isConnected)).toBe(true);
    watcher.stop();
  });

  it("start() is idempotent and stop() releases the observers", () => {
    const watcher = new ParagraphWatcher({ onActive: vi.fn() });
    watcher.start();
    watcher.start();
    expect(FakeIntersectionObserver.instances).toHaveLength(1);
    watcher.stop();
    expect(watcher.running).toBe(false);
    watcher.start(); // re-activation after the master switch comes back ON
    expect(FakeIntersectionObserver.instances).toHaveLength(2);
    watcher.stop();
  });

  it("is a no-op where IntersectionObserver is unavailable", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const watcher = new ParagraphWatcher({ onActive: vi.fn() });
    watcher.start();
    expect(watcher.running).toBe(false);
  });
});
