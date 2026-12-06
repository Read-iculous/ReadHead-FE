import { setContentLanguage, contentText } from "./labels";
import { setReadingTracker } from "./readingTime";
import type {
  ProactiveHint,
  ReadingPreferences,
} from "../background/readingExperience";
import type { Result } from "@/shared/types/messages";
import { hasSensitiveText } from "@/shared/services/readingPolicy";
import {
  clearSavedHighlights,
  refreshSavedHighlights,
} from "./savedHighlights";

const typography = document.createElement("style");
document.documentElement.append(typography);
const originalStyles = new Map<
  HTMLElement,
  {
    fontSize: string;
    lineHeight: string;
    family: string;
    spacing: string;
    color: string;
    background: string;
  }
>();
const boldNodes: { span: HTMLElement; original: string }[] = [];
let preferences: ReadingPreferences = {
  enabled: false,
  accessibility: null,
  proactiveEnabled: false,
  dwellThreshold: 45,
};
let pageUrl = location.href;
let monitor: ReturnType<typeof setInterval> | undefined;
const availabilityListeners = new Set<() => void>();
export function onReadingAvailabilityChange(listener: () => void) {
  availabilityListeners.add(listener);
  return () => {
    availabilityListeners.delete(listener);
  };
}
let lastActivity = Date.now();
let currentParagraph: Element | null = null;
let dwell = 0;
let cooldown = 0;
let dismissedParagraphs = 0;
let checking = false;
const seen = new Set<string>();
const hintRoot = document.createElement("readhead-hint");
const shadow = hintRoot.attachShadow({ mode: "closed" });
const hintStyle = document.createElement("style");
hintStyle.textContent =
  ":host{all:initial} .hint{position:fixed;z-index:2147483646;bottom:22px;right:22px;box-sizing:border-box;width:min(310px,calc(100vw - 36px));padding:17px;background:#fff;color:#172338;border:1px solid #dce5f2;border-radius:15px;box-shadow:0 12px 45px #19314b22;font:13px/1.8 system-ui} .hint[hidden]{display:none} strong{font-size:11px;color:#426aaa} p{margin:9px 0} button{font:600 11px system-ui;cursor:pointer;background:#eff5ff;color:#285ca8;border:0;border-radius:7px;padding:9px 11px;margin-right:6px} .dismiss{position:absolute;top:8px;right:6px;background:none;color:#63748b} small{display:block;color:#63748b;font-size:10px} button:focus-visible{outline:2px solid #2563eb;outline-offset:2px}";
const hint = document.createElement("div");
hint.className = "hint";
hint.hidden = true;
hint.setAttribute("role", "status");
shadow.append(hintStyle, hint);
document.documentElement.append(hintRoot);

function articleParagraphs() {
  return Array.from(document.querySelectorAll<HTMLElement>("article p, main p"))
    .filter((node) => !node.closest('nav,aside,form,[contenteditable="true"]'))
    .slice(0, 250);
}
function restore() {
  clearSavedHighlights();
  for (const [node, original] of originalStyles) {
    node.style.fontSize = original.fontSize;
    node.style.lineHeight = original.lineHeight;
    node.style.fontFamily = original.family;
    node.style.letterSpacing = original.spacing;
    node.style.color = original.color;
    node.style.backgroundColor = original.background;
  }
  originalStyles.clear();
  for (const { span, original } of boldNodes)
    if (span.isConnected && span.textContent === original)
      span.replaceWith(document.createTextNode(original));
  boldNodes.length = 0;
}
function applyPreferencesInner(value: ReadingPreferences) {
  restore();
  preferences = value;
  setContentLanguage(value.uiLanguage);
  setReadingTracker(Boolean(value.trackingEnabled));
  if (value.enabled && monitor === undefined)
    monitor = setInterval(checkReadingExperience, 1000);
  if (!value.enabled && monitor !== undefined) {
    clearInterval(monitor);
    monitor = undefined;
  }
  for (const listener of availabilityListeners) listener();
  if (!value.enabled) {
    hint.hidden = true;
    return;
  }
  const profile = value.accessibility;
  if (!profile) return;
  typography.textContent = `@font-face{font-family:ReadHeadDyslexic;src:url("${chrome.runtime.getURL("fonts/OpenDyslexic-Regular.woff2")}") format("woff2");font-display:swap}`;
  for (const paragraph of articleParagraphs()) {
    const computed = getComputedStyle(paragraph);
    originalStyles.set(paragraph, {
      fontSize: paragraph.style.fontSize,
      lineHeight: paragraph.style.lineHeight,
      family: paragraph.style.fontFamily,
      spacing: paragraph.style.letterSpacing,
      color: paragraph.style.color,
      background: paragraph.style.backgroundColor,
    });
    if (profile.font_size_delta)
      paragraph.style.fontSize = `${Math.max(10, parseFloat(computed.fontSize) + profile.font_size_delta)}px`;
    paragraph.style.lineHeight = String(profile.line_spacing);
    if (profile.dyslexia_font) {
      paragraph.style.fontFamily = "ReadHeadDyslexic, Verdana, sans-serif";
      paragraph.style.letterSpacing = ".03em";
    }
    if (profile.high_contrast) {
      paragraph.style.color = "#000";
      paragraph.style.backgroundColor = "#fff";
    }
    if (profile.bionic_reading) {
      const walker = document.createTreeWalker(paragraph, NodeFilter.SHOW_TEXT);
      const nodes: Text[] = [];
      while (walker.nextNode()) {
        const node = walker.currentNode as Text;
        if (
          node.textContent?.trim() &&
          !node.parentElement?.closest("a,button,code,pre,script,style,mark")
        )
          nodes.push(node);
      }
      for (const node of nodes) {
        const original = node.textContent || "";
        const span = document.createElement("span");
        span.dataset.readheadBionic = "true";
        for (const part of original.split(/(\s+)/)) {
          if (/\p{L}/u.test(part) && part.length > 2) {
            const split = Math.ceil(part.length * 0.4);
            const strong = document.createElement("b");
            strong.textContent = part.slice(0, split);
            span.append(strong, document.createTextNode(part.slice(split)));
          } else span.append(document.createTextNode(part));
        }
        node.replaceWith(span);
        boldNodes.push({ span, original });
      }
    }
  }
  if (!value.proactiveEnabled) hint.hidden = true;
  if (!document.hidden) void refreshSavedHighlights();
}
async function refresh() {
  try {
    const result = (await chrome.runtime.sendMessage({
      type: "READING_PREFERENCES",
    })) as Result<ReadingPreferences>;
    if (result?.ok) applyPreferences(result.value);
  } catch {
    applyPreferences({
      enabled: false,
      accessibility: null,
      proactiveEnabled: false,
      dwellThreshold: 45,
    });
  }
}
export function readingEnabled() {
  return preferences.enabled;
}
const ownNode = (node: Node) =>
  node instanceof Element &&
  (node.tagName.toLowerCase().startsWith("readhead-") ||
    Boolean(
      node.closest(
        "readhead-overlay-root,readhead-highlight-editor,readhead-hint",
      ),
    ));
const observer = new MutationObserver((records) => {
  const relevant = records.some(
    (record) =>
      !ownNode(record.target) &&
      (record.type === "characterData" ||
        [...record.addedNodes, ...record.removedNodes].some(
          (node) => !ownNode(node),
        )),
  );
  if (!relevant) return;
  if (!preferences.enabled) return;
  clearTimeout(domTimer);
  domTimer = setTimeout(() => applyPreferences(preferences), 350);
});
let domTimer: ReturnType<typeof setTimeout> | undefined;
function observe() {
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
  });
}
function applyPreferences(value: ReadingPreferences) {
  observer.disconnect();
  try {
    applyPreferencesInner(value);
  } finally {
    observe();
  }
}
observe();
setInterval(() => {
  if (location.href !== pageUrl) {
    pageUrl = location.href;
    seen.clear();
    dwell = 0;
    hint.hidden = true;
    void refresh();
  }
}, 1000);
void refresh();
chrome.runtime.onMessage.addListener((message: unknown, sender) => {
  if (
    sender.id !== chrome.runtime.id ||
    !sender.url?.startsWith(`chrome-extension://${chrome.runtime.id}/`) ||
    !message ||
    typeof message !== "object"
  )
    return false;
  if ("type" in message && message.type === "READING_PREFERENCES_CHANGED")
    void refresh();
  return false;
});
for (const event of ["scroll", "pointerdown", "keydown"] as const)
  document.addEventListener(
    event,
    () => {
      if (preferences.proactiveEnabled) lastActivity = Date.now();
    },
    { passive: true },
  );
document.addEventListener("visibilitychange", () => {
  currentParagraph = null;
  dwell = 0;
  if (!document.hidden) lastActivity = Date.now();
  if (!document.hidden && preferences.enabled) void refreshSavedHighlights();
});

function showHint(value: ProactiveHint, paragraph: string) {
  if (!value.has_suggestion || !value.hint) return;
  hint.replaceChildren();
  const title = document.createElement("strong");
  title.textContent = contentText("MỘT GỢI Ý NHỎ TỪ READHEAD");
  const text = document.createElement("p");
  text.textContent = value.hint;
  const explain = document.createElement("button");
  explain.textContent = contentText("Giải thích đoạn này");
  explain.addEventListener("click", () => {
    hint.hidden = true;
    void chrome.runtime
      .sendMessage({
        type: "READHEAD_ACTION",
        task: "explain",
        text: paragraph.slice(0, 9000),
        pageUrl: location.href,
      })
      .catch(() => undefined);
  });
  const dismiss = document.createElement("button");
  dismiss.className = "dismiss";
  dismiss.textContent = "×";
  dismiss.setAttribute("aria-label", contentText("Bỏ qua gợi ý"));
  dismiss.addEventListener("click", () => {
    hint.hidden = true;
    cooldown = Date.now() + 300000;
    dismissedParagraphs = 3;
    void chrome.runtime
      .sendMessage({ type: "PROACTIVE_DISMISS" })
      .catch(() => undefined);
  });
  hint.append(title, text, explain, dismiss);
  if (value.insight) {
    const insight = document.createElement("small");
    insight.textContent = contentText(
      "Nguồn này có thể cần ôn thêm. Thử một bài quiz trong Side Panel nhé.",
    );
    hint.append(insight);
  }
  hint.hidden = false;
}
function checkReadingExperience() {
  if (location.href !== pageUrl) {
    restore();
    pageUrl = location.href;
    seen.clear();
    currentParagraph = null;
    dwell = 0;
    hint.hidden = true;
    void refresh();
  }
  if (
    !preferences.proactiveEnabled ||
    document.hidden ||
    Date.now() - lastActivity > 45000 ||
    Date.now() < cooldown ||
    checking ||
    !hint.hidden
  ) {
    dwell = 0;
    return;
  }
  const paragraph = articleParagraphs().find((node) => {
    const rect = node.getBoundingClientRect();
    return (
      rect.top < innerHeight * 0.55 &&
      rect.bottom > innerHeight * 0.35 &&
      rect.width > 100
    );
  });
  if (!paragraph) {
    dwell = 0;
    return;
  }
  if (paragraph !== currentParagraph) {
    currentParagraph = paragraph;
    dwell = 0;
    if (dismissedParagraphs > 0) dismissedParagraphs -= 1;
  }
  if (dismissedParagraphs > 0) return;
  const text = paragraph.textContent?.trim() || "";
  if (
    text.length < 80 ||
    text.length > 20000 ||
    hasSensitiveText(text) ||
    seen.has(text)
  )
    return;
  dwell += 1;
  if (dwell < preferences.dwellThreshold) return;
  checking = true;
  seen.add(text);
  if (seen.size > 200) seen.delete(seen.values().next().value!);
  const sourceUrl = pageUrl;
  void chrome.runtime
    .sendMessage({ type: "PROACTIVE_CHECK", paragraph: text, dwell })
    .then((result: Result<ProactiveHint>) => {
      if (
        result.ok &&
        sourceUrl === location.href &&
        preferences.proactiveEnabled &&
        !document.hidden
      )
        showHint(result.value, text);
    })
    .catch(() => undefined)
    .finally(() => {
      checking = false;
      cooldown = Date.now() + 300000;
    });
}
