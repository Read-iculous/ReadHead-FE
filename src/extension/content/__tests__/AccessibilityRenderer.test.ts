/**
 * AccessibilityRenderer tests (FE-09) — spec L419: bionic text-node
 * traversal & interactive-element skip rules, WeakMap restoration
 * fidelity, line-height preset enforcement, plus the edge-case matrix
 * (self-heal, overflow guard, idempotence, VDOM-safe topology).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  A11Y_ATTR,
  AccessibilityRenderer,
  BIONIC_REST_ATTR,
  BIONIC_SKIP_ATTR,
  buildAccessibilityStyles,
  buildBionicFragments,
  collectTargets,
  estimateWords,
  fixationLength,
  INCREMENTAL_WORD_THRESHOLD,
  isBlacklistedHost,
  isCanvasOrIframeFirst,
  LINE_HEIGHT_PRESETS,
  STYLE_ELEMENT_ID,
} from "@/extension/content/AccessibilityRenderer";
import type { AccessibilityProfile } from "@/shared/types/settings";

/** BE-35 contract defaults (all enhancements off, standard spacing). */
const DEFAULT_ACCESSIBILITY_PROFILE: AccessibilityProfile = {
  dyslexia_font: false,
  font_size_delta: 0,
  line_spacing: 1,
  bionic_reading: false,
  high_contrast: false,
};

const profile = (over: Partial<AccessibilityProfile> = {}): AccessibilityProfile => ({
  ...DEFAULT_ACCESSIBILITY_PROFILE,
  ...over,
});

function setBody(html: string): void {
  document.body.innerHTML = html;
}

beforeEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  document.documentElement.removeAttribute(A11Y_ATTR);
  document.getElementById(STYLE_ELEMENT_ID)?.remove();
});

// ---------------------------------------------------------------------------
// Pure helpers
// ---------------------------------------------------------------------------

describe("bionic fixation math (FE-09)", () => {
  it("bolds the first 40% of eligible words", () => {
    // ceil(11 * 0.4) = ceil(4.4) = 5 → "Intel" of "Intelligent".
    expect(fixationLength("Intelligent")).toBe(5);
    expect(buildBionicFragments("Intelligent")![0]).toEqual({ text: "Intel", bold: true });  });

  it("uses Math.ceil so short words still fixate one character", () => {
    // ceil(3 * 0.4) = 2 — "Int" style short-word fixation.
    expect(fixationLength("abc")).toBe(2);
    // Words of ≤ 2 characters are never fixated (readability parity).
    expect(fixationLength("ab")).toBe(0);
    expect(fixationLength("a")).toBe(0);
    // Numbers-only tokens carry no fixation benefit.
    expect(fixationLength("12345")).toBe(0);
  });

  it("splits text into bold/plain fragments and flags no-op text", () => {
    expect(buildBionicFragments("Intelligent Reading")).toEqual([
      { text: "Intel", bold: true }, // ceil(11 * 0.4) = 5
      { text: "ligent", bold: false },
      { text: " ", bold: false },
      { text: "Rea", bold: true }, // ceil(7 * 0.4) = 3
      { text: "ding", bold: false },
    ]);
    // Whitespace-only and fixation-free inputs skip DOM work entirely.
    expect(buildBionicFragments("   ")).toBeNull();
    expect(buildBionicFragments("ab cd 42 77")).toBeNull();
  });
});

describe("line-height preset enforcement (design-system §3.2)", () => {
  it("maps the BE 1..3 scale onto 1.5 / 1.75 / 2.0 — never ad-hoc values", () => {
    expect(LINE_HEIGHT_PRESETS[1]).toBe(1.5);
    expect(LINE_HEIGHT_PRESETS[2]).toBe(1.75);
    expect(LINE_HEIGHT_PRESETS[3]).toBe(2.0);
    expect(Object.values(LINE_HEIGHT_PRESETS)).toEqual([1.5, 1.75, 2.0]);
  });

  it("emits the preset and the dyslexic font stack with letter-spacing", () => {
    const css = buildAccessibilityStyles(profile({ dyslexia_font: true, line_spacing: 2 }), "https://ext/fonts/OpenDyslexic-Regular.woff2");
    expect(css).toContain("line-height: 1.75 !important");
    expect(css).toContain('font-family: "OpenDyslexic", Verdana, Arial, sans-serif !important');
    expect(css).toContain("letter-spacing: 0.05em !important");
    expect(css).toContain('url("https://ext/fonts/OpenDyslexic-Regular.woff2") format("woff2")');
    expect(css).toContain("font-display: swap");
  });

  it("never injects color or background declarations (dark-mode safety)", () => {
    const css = buildAccessibilityStyles(profile({ high_contrast: true }), "");
    expect(css).not.toMatch(/color\s*:/);
    expect(css).not.toMatch(/background/);
  });

  it("omits @font-face when no bundled URL is resolvable", () => {
    const css = buildAccessibilityStyles(profile(), "");
    expect(css).not.toContain("@font-face");
    // Font-size delta only when non-zero.
    expect(css).not.toContain("font-size");
    expect(buildAccessibilityStyles(profile({ font_size_delta: 4 }), "")).toContain(
      "font-size: calc(1em + 4px)",
    );
  });
});

// ---------------------------------------------------------------------------
// Bionic traversal & skip rules
// ---------------------------------------------------------------------------

describe("bionic traversal & interactive-element skips (FE-09)", () => {
  const ARTICLE = `
    <article>
      <p id="p1">Đoạn văn này có những từ đủ dài để fixate.</p>
      <p id="p2">Link bên trong <a href="#">từ anchor không bị đậm hóa</a> hết.</p>
      <p id="p3">Code như <code>const từ khóa</code> phải nguyên vẹn.</p>
      <p id="p4" contenteditable="true">Chỗ này user đang soạn thảo.</p>
      <div><button id="btn">Nút bấm từ ngữ</button></div>
    </article>`;

  it("fixates paragraphs while keeping links and code intact", () => {
    setBody(ARTICLE);
    const renderer = new AccessibilityRenderer({ getFontUrl: () => "" });
    renderer.apply(profile({ bionic_reading: true }));

    const p1 = document.getElementById("p1")!;
    expect(p1.querySelector("b")).not.toBeNull();
    expect(p1.querySelectorAll("b").length).toBeGreaterThan(2);

    // Anchor and code text nodes: untouched — no <b> inside them.
    expect(document.querySelector("a b")).toBeNull();
    expect(document.querySelector("code b")).toBeNull();
    expect(document.querySelector("button b")).toBeNull();

    // Editable field skipped entirely.
    expect(document.getElementById("p4")!.querySelector("b")).toBeNull();
    renderer.revert();
  });

  it("collectTargets scopes to article/main and falls back to bare <p>", () => {
    // With sections present, <p> outside them is NOT a target (scoped).
    setBody(`<article><p id="a">một</p><main><p id="b">hai</p></main></article><p id="c">ba</p>`);
    expect(collectTargets(document).map((t) => t.id)).toEqual(["a", "b"]);

    setBody(`<div><p id="solo">không có article</p></div>`);
    expect(collectTargets(document).map((t) => t.id)).toEqual(["solo"]);
  });
});

// ---------------------------------------------------------------------------
// WeakMap restoration fidelity & VDOM-safe topology
// ---------------------------------------------------------------------------

describe("restoration fidelity (WeakMap + data-rh markers)", () => {
  it("reverts to byte-identical text with zero remaining artifacts", () => {
    setBody(`<article><p>Không gian đọc trước khi biến đổi.</p></article>`);
    const p = document.querySelector("p")!;
    const originalHtml = p.innerHTML;
    const originalText = p.textContent;

    const renderer = new AccessibilityRenderer({ getFontUrl: () => "" });
    renderer.apply(profile({ bionic_reading: true }));
    expect(p.querySelectorAll("b").length).toBeGreaterThan(0);
    expect(p.textContent).toBe(originalText); // visual text preserved mid-flight

    renderer.revert();
    expect(p.innerHTML).toBe(originalHtml);
    expect(document.querySelector(`[${BIONIC_REST_ATTR}]`)).toBeNull();
    expect(document.getElementById(STYLE_ELEMENT_ID)).toBeNull();
    expect(document.documentElement.hasAttribute(A11Y_ATTR)).toBe(false);
  });

  it("keeps the original Text node connected — React refs stay valid", () => {
    setBody(`<article><p>Simulate a framework holding a node reference.</p></article>`);
    const p = document.querySelector("p")!;
    const reactRef = p.firstChild as Text; // what React would hold

    const renderer = new AccessibilityRenderer({ getFontUrl: () => "" });
    renderer.apply(profile({ bionic_reading: true }));
    // The anchored node is still IN the tree at the same parent — no
    // removeChild hazards for the reconciliation engine.
    expect(reactRef.isConnected).toBe(true);
    expect(reactRef.parentNode).toBe(p);

    renderer.revert();
    expect(reactRef.isConnected).toBe(true);
    expect(reactRef.textContent).toBe("Simulate a framework holding a node reference.");
  });

  it("is idempotent — repeated applies never duplicate fixation", () => {
    setBody(`<article><p>Nội dung lặp lại nhiều lần để kiểm tra.</p></article>`);
    const renderer = new AccessibilityRenderer({ getFontUrl: () => "" });
    const p = { bionic_reading: true } as AccessibilityProfile;
    renderer.apply(profile(p));
    renderer.apply(profile(p));
    renderer.apply(profile(p));
    const text = document.querySelector("p")!.textContent;
    expect(text).toBe("Nội dung lặp lại nhiều lần để kiểm tra.");
    // Exactly one wrapper per originally-fixated text node.
    expect(document.querySelectorAll(`[${BIONIC_REST_ATTR}]`).length).toBe(1);
    renderer.revert();
  });

  it("re-applying a changed profile switches cleanly without stacking", () => {
    setBody(`<article><p>Chuyển đổi profile liên tục không được chồng lớp.</p></article>`);
    const renderer = new AccessibilityRenderer({ getFontUrl: () => "" });
    renderer.apply(profile({ bionic_reading: true }));
    renderer.apply(profile({ bionic_reading: false, dyslexia_font: true }));
    expect(document.querySelectorAll(`[${BIONIC_REST_ATTR}]`).length).toBe(0);
    expect(document.querySelector("p")!.textContent).toBe(
      "Chuyển đổi profile liên tục không được chồng lớp.",
    );
    expect(renderer.appliedProfile?.dyslexia_font).toBe(true);
    renderer.revert();
  });
});

// ---------------------------------------------------------------------------
// Self-heal (extension-update orphans)
// ---------------------------------------------------------------------------

describe("selfHeal — data-rh-* orphan recovery", () => {
  it("merges orphaned wrappers back into plain text at boot", () => {
    // Simulate a previous generation's leftovers (WeakMap long gone).
    setBody(`
      <article>
        <p><span data-rh-bionic-rest=""><b>Or</b>phaned <b>fix</b>ation text</span> kept</p>
      </article>`);
    const renderer = new AccessibilityRenderer({ getFontUrl: () => "" });
    renderer.selfHeal();

    expect(document.querySelector(`[${BIONIC_REST_ATTR}]`)).toBeNull();
    expect(document.querySelector("p")!.textContent).toBe("Orphaned fixation text kept");
  });

  it("strips stale style elements and the html attribute", () => {
    setBody(`<p>x</p>`);
    const stale = document.createElement("style");
    stale.id = STYLE_ELEMENT_ID;
    document.documentElement.appendChild(stale);
    document.documentElement.setAttribute(A11Y_ATTR, "1");

    new AccessibilityRenderer({ getFontUrl: () => "" }).selfHeal();

    expect(document.getElementById(STYLE_ELEMENT_ID)).toBeNull();
    expect(document.documentElement.hasAttribute(A11Y_ATTR)).toBe(false);
  });

  it("a healed page can be re-applied and reverted cleanly", () => {
    setBody(`<article><p>Vòng đời update rồi apply lại phải sạch.</p></article>`);
    const renderer = new AccessibilityRenderer({ getFontUrl: () => "" });
    renderer.selfHeal();
    renderer.apply(profile({ bionic_reading: true }));
    expect(document.querySelector("b")).not.toBeNull();
    renderer.revert();
    expect(document.querySelector("p")!.textContent).toBe(
      "Vòng đời update rồi apply lại phải sạch.",
    );
  });
});

// ---------------------------------------------------------------------------
// Overflow guard & incremental threshold & gates
// ---------------------------------------------------------------------------

describe("overflow guard (tight-layout fallback)", () => {
  it("reverts bionic inside a container that grows beyond its box", () => {
    setBody(`<article><div id="tight" style="width:100px"><p>Từ dài enough để tràn.</p></div></article>`);
    const container = document.getElementById("tight")!;
    // Probe timeline within one apply: call 1 = "before" (100px), call 2 =
    // "after" — bolding pushed the content to 140px against a 100px box.
    let calls = 0;
    const renderer = new AccessibilityRenderer({
      getFontUrl: () => "",
      measureOverflow: () => (calls += 1) <= 1 ? 100 : 140,
    });
    renderer.apply(profile({ bionic_reading: true }));

    expect(container.hasAttribute(BIONIC_SKIP_ATTR)).toBe(true);
    expect(container.querySelector("b")).toBeNull();
    expect(container.querySelector("p")!.textContent).toBe("Từ dài enough để tràn.");
    renderer.revert();
  });

  it("skips nothing when the probe reports no layout (before === 0)", () => {
    setBody(`<article><p>Bình thường không đo được layout.</p></article>`);
    const renderer = new AccessibilityRenderer({
      getFontUrl: () => "",
      measureOverflow: () => 0,
    });
    renderer.apply(profile({ bionic_reading: true }));
    expect(document.querySelector("b")).not.toBeNull();
    expect(document.querySelector(`[${BIONIC_SKIP_ATTR}]`)).toBeNull();
    renderer.revert();
  });
});

describe("incremental threshold (>10,000 words)", () => {
  it("switches to the idle-drain path above the threshold", () => {
    setBody(`<article><p>${"tiếng ".repeat(12_000)}</p></article>`);
    expect(estimateWords(document)).toBeGreaterThan(INCREMENTAL_WORD_THRESHOLD);

    const idleTasks: Array<() => void> = [];
    const renderer = new AccessibilityRenderer({
      getFontUrl: () => "",
      scheduleIdle: (task) => idleTasks.push(task),
    });
    renderer.apply(profile({ bionic_reading: true }));
    // No synchronous blocking: nothing fixed until the idle drain runs.
    expect(document.querySelector("b")).toBeNull();
    idleTasks.forEach((task) => task());
    expect(document.querySelector("b")).not.toBeNull();
    renderer.revert();
    expect(document.querySelector("p")!.textContent?.trim().split(/\s+/).length).toBeGreaterThan(11_000);
  });

  it("stays synchronous for normal-sized articles", () => {
    setBody(`<article><p>${"tiếng ".repeat(100)}</p></article>`);
    expect(estimateWords(document)).toBeLessThan(INCREMENTAL_WORD_THRESHOLD);
    const idleTasks: Array<() => void> = [];
    const renderer = new AccessibilityRenderer({
      getFontUrl: () => "",
      scheduleIdle: (task) => idleTasks.push(task),
    });
    renderer.apply(profile({ bionic_reading: true }));
    expect(document.querySelector("b")).not.toBeNull(); // applied immediately
    expect(idleTasks).toHaveLength(0);
    renderer.revert();
  });
});

describe("page-type gates", () => {
  it("treats ordinary articles as injectable", () => {
    setBody(`<main><p>prose</p></main>`);
    expect(isCanvasOrIframeFirst(document)).toBe(false);
  });

  it("flags canvas/iframe-first surfaces (≥ 60% overlay area)", () => {
    setBody(`<main><canvas id="big"></canvas></main>`);
    const canvas = document.getElementById("big")!;
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
      width: 1000, height: 800, top: 0, left: 0, right: 1000, bottom: 800,
      x: 0, y: 0, toJSON: () => undefined,
    } as DOMRect);
    const main = document.querySelector("main")!;
    vi.spyOn(main, "getBoundingClientRect").mockReturnValue({
      width: 1000, height: 800, top: 0, left: 0, right: 1000, bottom: 800,
      x: 0, y: 0, toJSON: () => undefined,
    } as DOMRect);
    expect(isCanvasOrIframeFirst(document)).toBe(true);
  });

  it("matches blacklisted hostnames with *.wildcards", () => {
    expect(isBlacklistedHost("paywall.example", ["paywall.example"])).toBe(true);
    expect(isBlacklistedHost("cdn.ads.example", ["*.ads.example"])).toBe(true);
    expect(isBlacklistedHost("not-ads.example", ["*.ads.example"])).toBe(false);
    expect(isBlacklistedHost("other.example", [])).toBe(false);
  });
});
