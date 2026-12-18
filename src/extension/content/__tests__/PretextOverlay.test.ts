/**
 * PretextOverlay pure-logic tests (BE-38) — bionic segmentation, font
 * shorthand, effective width/line height and paragraph eligibility. The
 * canvas-dependent painting path needs real Chromium (spike harness).
 */
import { describe, expect, it } from "vitest";
import {
  bionicItems,
  effectiveWidth,
  fontShorthand,
  isRenderableParagraph,
  lineHeightPx,
} from "@/extension/content/PretextOverlay";
import { DEFAULT_RERENDER_CONFIG } from "@/shared/services/rerenderConfig";
import type { RerenderConfig } from "@/shared/types/settings";

function config(partial: Partial<RerenderConfig> = {}): RerenderConfig {
  return { ...DEFAULT_RERENDER_CONFIG, ...partial };
}

describe("bionicItems (rich-inline segmentation)", () => {
  it("bolds the leading 40% of every word, keeps whitespace regular", () => {
    const fonts = { regular: "400 16px F", bold: "700 16px F" };
    const items = bionicItems("Bionic reading", fonts);
    expect(items).toEqual([
      { text: "Bio", font: "700 16px F" },
      { text: "nic", font: "400 16px F" },
      { text: " ", font: "400 16px F" },
      { text: "rea", font: "700 16px F" },
      { text: "ding", font: "400 16px F" },
    ]);
  });

  it("honors a custom ratio (the user-facing boldness knob)", () => {
    const fonts = { regular: "400 16px F", bold: "700 16px F" };
    const items = bionicItems("Word", fonts, 0.6);
    expect(items).toEqual([
      { text: "Wor", font: "700 16px F" },
      { text: "d", font: "400 16px F" },
    ]);
  });

  it("keeps Vietnamese diacritics intact in the slices", () => {
    const fonts = { regular: "400 16px F", bold: "700 16px F" };
    const items = bionicItems("đọc hiểu", fonts);
    expect(items.map((i) => i.text).join("")).toBe("đọc hiểu");
  });
});

describe("fontShorthand + layout knobs", () => {
  it("maps the OpenDyslexic family with a fallback stack", () => {
    expect(fontShorthand(config(), 400)).toBe('400 16px "OpenDyslexic", Verdana, Arial, sans-serif');
    expect(fontShorthand(config(), 700)).toBe('700 16px "OpenDyslexic", Verdana, Arial, sans-serif');
  });

  it("maps system families", () => {
    expect(fontShorthand(config({ font_family: "system_sans" }), 400)).toBe(
      "400 16px system-ui, 'Segoe UI', Arial, sans-serif",
    );
    expect(fontShorthand(config({ font_family: "system_serif" }), 400)).toBe(
      "400 16px Georgia, 'Times New Roman', serif",
    );
  });

  it("caps the measure width at the host box and floors at 80px", () => {
    expect(effectiveWidth(config({ column_width: 640 }), 500)).toBe(500);
    expect(effectiveWidth(config({ column_width: 400 }), 700)).toBe(400);
    expect(effectiveWidth(config({ column_width: 800 }), 40)).toBe(80);
  });

  it("derives line height from font size × multiplier", () => {
    expect(lineHeightPx(config({ font_size: 16, line_height: 1.5 }))).toBe(24);
    expect(lineHeightPx(config({ font_size: 20, line_height: 2 }))).toBe(40);
  });
});

describe("isRenderableParagraph (eligibility heuristic)", () => {
  it("accepts a visible paragraph with enough prose", () => {
    const el = document.createElement("p");
    el.textContent = "Một đoạn văn đủ dài để đáng re-render với pretext overlay engine.";
    el.getBoundingClientRect = () =>
      ({ width: 600, height: 48, top: 0, left: 0, right: 600, bottom: 48 } as DOMRect);
    expect(isRenderableParagraph(el)).toBe(true);
  });

  it("rejects short labels and collapsed elements", () => {
    const label = document.createElement("p");
    label.textContent = "OK";
    label.getBoundingClientRect = () =>
      ({ width: 600, height: 20, top: 0, left: 0, right: 600, bottom: 20 } as DOMRect);
    expect(isRenderableParagraph(label)).toBe(false);

    const hidden = document.createElement("p");
    hidden.textContent = "Một đoạn văn đủ dài để đáng re-render với pretext overlay engine.";
    hidden.getBoundingClientRect = () =>
      ({ width: 0, height: 0, top: 0, left: 0, right: 0, bottom: 0 } as DOMRect);
    expect(isRenderableParagraph(hidden)).toBe(false);
  });

  it("rejects content inside the ReadHead overlay root", () => {
    const host = document.createElement("readhead-overlay-root");
    const p = document.createElement("p");
    p.textContent = "Một đoạn văn đủ dài để đáng re-render với pretext overlay engine.";
    host.appendChild(p);
    document.body.appendChild(host);
    try {
      expect(isRenderableParagraph(p)).toBe(false);
    } finally {
      host.remove();
    }
  });
});
