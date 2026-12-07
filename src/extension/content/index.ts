import { contentText } from "./labels";
import { readingSeconds, consumeReadingSeconds } from "./readingTime";
import { locateText } from "./textAnchor";
import { Readability } from "@mozilla/readability";
import {
  onReadingAvailabilityChange,
  readingEnabled,
} from "./readingExperience";
import type { PageContent, Result } from "@/shared/types/messages";
import { truncateUtf8, utf8Size } from "@/shared/services/utf8";

const root = document.createElement("readhead-overlay-root");
root.style.cssText =
  "all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483647";
const shadow = root.attachShadow({ mode: "closed" });
const style = document.createElement("style");
style.textContent =
  ":host{color-scheme:light} .bubble{position:fixed;display:flex;flex-wrap:wrap;max-width:calc(100vw - 16px);gap:3px;padding:5px;background:#fff;color:#172338;border:1px solid #e4e9f1;border-radius:12px;box-shadow:0 8px 30px #0003;pointer-events:auto;font:12px system-ui}.bubble[hidden]{display:none}button{background:transparent;color:inherit;border:0;border-radius:7px;padding:8px;cursor:pointer;font:inherit}button:hover,button:focus-visible{background:#eff5ff;outline:2px solid #93c5fd}";
const bubble = document.createElement("div");
bubble.className = "bubble";
bubble.setAttribute("role", "toolbar");
bubble.setAttribute("aria-label", "Thao tác đọc với ReadHead");
bubble.hidden = true;
onReadingAvailabilityChange(() => {
  if (!readingEnabled()) bubble.hidden = true;
  for (const button of bubble.querySelectorAll("button"))
    button.textContent = contentText(button.dataset.label || "");
});
shadow.append(style, bubble);
document.documentElement.append(root);
let capturedText = "";
let capturedUrl = "";
let messageTimer: ReturnType<typeof setTimeout> | undefined;

for (const [task, label] of [
  ["explain", "Giải thích"],
  ["summarize", "Tóm tắt"],
  ["translate", "Dịch"],
  ["chat", "Hỏi AI"],
  ["highlight", "Lưu đoạn"],
] as const) {
  const button = document.createElement("button");
  button.dataset.label = label;
  button.textContent = contentText(label);
  button.addEventListener("pointerdown", (event) => event.preventDefault());
  button.addEventListener("click", () => {
    if (!capturedText || capturedUrl !== location.href) return;
    const message = {
      type: "READHEAD_ACTION",
      task: task === "highlight" ? "chat" : task,
      ...(task === "highlight" ? { intent: "highlight" } : {}),
      text: capturedText,
      pageUrl: capturedUrl,
    };
    try {
      void chrome.runtime
        .sendMessage(message)
        .then((result: Result<null>) => {
          bubble.hidden = true;
          if (!result?.ok) showFailure();
        })
        .catch(showFailure);
    } catch {
      showFailure();
    }
  });
  bubble.append(button);
}
function showFailure() {
  bubble.hidden = false;
  bubble.textContent =
    "ReadHead vừa cập nhật hoặc chưa sẵn sàng. Tải lại trang và mở Side Panel.";
  clearTimeout(messageTimer);
  messageTimer = setTimeout(() => {
    bubble.hidden = true;
  }, 5000);
}
function selectionChanged(event: Event) {
  if (event.composedPath().includes(root)) return;
  bubble.hidden = true;
  if (!readingEnabled()) return;
  if (bubble.children.length === 0) return;
  const selection = window.getSelection();
  const parent = selection?.anchorNode?.parentElement;
  if (
    !selection ||
    selection.isCollapsed ||
    !selection.rangeCount ||
    parent?.closest(
      'input,textarea,[contenteditable]:not([contenteditable="false"]),[role="textbox"]',
    )
  )
    return;
  const text = selection.toString().trim();
  if (text.split(/\s+/).length < 2) return;
  capturedText = truncateUtf8(text, 10000);
  capturedUrl = location.href;
  const rect = selection.getRangeAt(0).getBoundingClientRect();
  bubble.title =
    capturedText === text ? "" : "Đã rút gọn phần chọn về 10.000 byte";
  bubble.hidden = false;
  bubble.style.left = `${Math.max(8, Math.min(rect.left, innerWidth - bubble.offsetWidth - 8))}px`;
  bubble.style.top = `${Math.max(8, Math.min(rect.bottom + 8, innerHeight - bubble.offsetHeight - 8))}px`;
}
document.addEventListener("mouseup", selectionChanged);
document.addEventListener("keyup", selectionChanged);
document.addEventListener(
  "scroll",
  () => {
    bubble.hidden = true;
  },
  { passive: true },
);
window.addEventListener("popstate", () => {
  bubble.hidden = true;
});
window.addEventListener("hashchange", () => {
  bubble.hidden = true;
});

chrome.runtime.onMessage.addListener(
  (message: unknown, sender, respond: (value: Result<PageContent>) => void) => {
    if (
      sender.id !== chrome.runtime.id ||
      !sender.url?.startsWith(`chrome-extension://${chrome.runtime.id}/`) ||
      !message ||
      typeof message !== "object" ||
      !("type" in message) ||
      ![
        "EXTRACT_PAGE_CONTENT",
        "REVEAL_CITATION",
        "READING_TIME",
        "CONSUME_READING_TIME",
      ].includes(String(message.type))
    )
      return false;
    if (!readingEnabled()) {
      respond({ ok: false, error: "ReadHead đang tắt hoặc trang bị chặn." });
      return false;
    }
    if (message.type === "CONSUME_READING_TIME") {
      if (
        "seconds" in message &&
        Number.isInteger(message.seconds) &&
        Number(message.seconds) >= 0 &&
        "pageUrl" in message &&
        message.pageUrl === location.href
      )
        consumeReadingSeconds(Number(message.seconds));
      respond({ ok: true, value: null as unknown as PageContent });
      return false;
    }
    if (message.type === "READING_TIME") {
      respond({ ok: true, value: readingSeconds() as unknown as PageContent });
      return false;
    }
    if (message.type === "REVEAL_CITATION") {
      const value = message as { pageUrl?: string; text?: string };
      const range =
        value.pageUrl === location.href && typeof value.text === "string"
          ? locateText(value.text)
          : null;
      if (!range) {
        respond({
          ok: false,
          error:
            "Không tìm được vị trí duy nhất của đoạn này trên trang hiện tại.",
        });
        return false;
      }
      range.startContainer.parentElement?.scrollIntoView({
        behavior: "smooth",
        block: "center",
      });
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
      respond({ ok: true, value: null as unknown as PageContent });
      return false;
    }
    try {
      const article = new Readability(
        document.cloneNode(true) as Document,
      ).parse();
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
      if (!raw) {
        respond({
          ok: false,
          error:
            "Chưa tìm thấy nội dung bài viết. Hãy chọn đoạn văn trên trang.",
        });
        return false;
      }
      respond({
        ok: true,
        value: {
          url: location.href,
          title: article?.title || document.title,
          text: truncateUtf8(raw, 102400),
          selection: truncateUtf8(
            window.getSelection()?.toString().trim() || "",
            10000,
          ),
          truncated: utf8Size(raw) > 102400,
        },
      });
    } catch {
      respond({
        ok: false,
        error:
          "Không trích xuất được trang. Hãy tải lại trang và chọn đoạn văn.",
      });
    }
    return false;
  },
);
