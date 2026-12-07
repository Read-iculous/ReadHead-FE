/**
 * FE-36: messenger-style in-page chat bubble ("bubble" display mode).
 *
 * Runs inside the content script in a closed shadow root — no Tailwind is
 * available there, so the panel carries its own scoped CSS. Streaming goes
 * through the background service worker over a Port (content scripts cannot
 * open SSE connections to the API origin in MV3). The conversation is
 * ephemeral by design: like Privacy Mode on the side panel, nothing is
 * persisted server-side; history lives only in this panel's memory.
 */
import { contentText } from "./labels";
import { extractArticle, revealLocally } from "./pageContent";
import { activeTabContext } from "@/shared/services/extension";
import { hasSensitiveText } from "@/shared/services/readingPolicy";
import { truncateUtf8, utf8Size } from "@/shared/services/utf8";
import { getDisplayMode, onDisplayModeChange } from "@/shared/services/displayMode";
import { onReadingAvailabilityChange, readingEnabled } from "./readingExperience";
import type { Citation, StreamRequest } from "@/shared/types/api";

interface BubbleTurn {
  role: "user" | "assistant";
  text: string;
  citations: Citation[];
  status: "done" | "streaming" | "error" | "interrupted";
  error?: string;
}

const STYLE = `
:host{all:initial}
*{box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
.fab{position:fixed;right:18px;bottom:18px;width:52px;height:52px;border-radius:50%;
  border:0;cursor:pointer;pointer-events:auto;background:#2563eb;color:#fff;
  box-shadow:0 6px 20px #1e3a8a55;display:flex;align-items:center;justify-content:center}
.fab:hover{background:#1d4ed8}
.fab svg{width:24px;height:24px;fill:none;stroke:currentColor;stroke-width:2;
  stroke-linecap:round;stroke-linejoin:round}
.panel{position:fixed;right:18px;bottom:80px;width:min(360px,calc(100vw - 36px));
  height:min(520px,calc(100vh - 110px));display:flex;flex-direction:column;
  pointer-events:auto;background:#fff;color:#172338;border:1px solid #e4e9f1;
  border-radius:16px;box-shadow:0 12px 40px #0f172a33;overflow:hidden}
.panel[hidden]{display:none}
.head{display:flex;align-items:center;gap:8px;padding:10px 14px;background:#2563eb;color:#fff}
.head strong{flex:1;font-size:13px;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.head button{background:transparent;border:0;color:#fff;cursor:pointer;font-size:16px;
  padding:2px 6px;border-radius:6px}
.head button:hover{background:#ffffff33}
.msgs{flex:1;overflow-y:auto;padding:12px;display:flex;flex-direction:column;gap:8px;background:#f6f8fc}
.msg{max-width:85%;padding:8px 11px;border-radius:14px;font-size:13px;line-height:1.5;
  white-space:pre-wrap;word-break:break-word}
.msg.user{align-self:flex-end;background:#2563eb;color:#fff;border-bottom-right-radius:4px}
.msg.assistant{align-self:flex-start;background:#fff;border:1px solid #e4e9f1;border-bottom-left-radius:4px}
.msg.error{align-self:stretch;background:#fef2f2;color:#b91c1c;border:1px solid #fecaca;font-size:12px}
.msg .cite{display:inline-block;margin:3px 4px 0 0;padding:2px 7px;font-size:11px;
  background:#eff5ff;color:#1d4ed8;border-radius:999px;border:0;cursor:pointer}
.msg .cite:hover{text-decoration:underline}
.composer{display:flex;gap:6px;padding:10px;border-top:1px solid #e4e9f1;background:#fff}
.composer textarea{flex:1;resize:none;height:44px;max-height:96px;padding:8px 10px;
  font-size:13px;color:inherit;border:1px solid #d7dfea;border-radius:10px;outline:none}
.composer textarea:focus{border-color:#2563eb}
.composer button{border:0;border-radius:10px;padding:0 14px;cursor:pointer;font-size:13px;
  background:#2563eb;color:#fff;font-weight:600}
.composer button:disabled{opacity:.5;cursor:not-allowed}
.composer .stop{background:#fee2e2;color:#b91c1c}
.hint{padding:0 12px 8px;font-size:11px;color:#64748b;background:#fff}
`;

const FAB_ICON =
  '<svg viewBox="0 0 24 24"><path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z"/></svg>';

export function initBubbleChat(): void {
  // A floating widget only makes sense in the top frame; iframes already
  // participate through extraction and citation reveal.
  if (window.top !== window) return;

  const host = document.createElement("readhead-chat-root");
  host.style.cssText =
    "all:initial;position:fixed;inset:0;pointer-events:none;z-index:2147483646";
  const shadow = host.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = STYLE;
  shadow.append(style);

  const fab = document.createElement("button");
  fab.className = "fab";
  fab.title = contentText("Trò chuyện với ReadHead");
  fab.setAttribute("aria-label", fab.title);
  fab.innerHTML = FAB_ICON;
  fab.hidden = true;

  const panel = document.createElement("div");
  panel.className = "panel";
  panel.hidden = true;

  const head = document.createElement("div");
  head.className = "head";
  const title = document.createElement("strong");
  const close = document.createElement("button");
  close.textContent = "✕";
  close.title = contentText("Đóng");
  close.setAttribute("aria-label", contentText("Đóng"));
  head.append(title, close);

  const msgs = document.createElement("div");
  msgs.className = "msgs";

  const composer = document.createElement("div");
  composer.className = "composer";
  const input = document.createElement("textarea");
  input.placeholder = contentText("Hỏi về bài đọc…");
  input.maxLength = 4000;
  const send = document.createElement("button");
  send.textContent = contentText("Gửi");
  composer.append(input, send);

  const hint = document.createElement("div");
  hint.className = "hint";
  hint.textContent = contentText(
    "Hội thoại tạm thời, không lưu lịch sử. Enter để gửi, Shift+Enter xuống dòng.",
  );

  panel.append(head, msgs, composer, hint);
  shadow.append(fab, panel);
  document.documentElement.append(host);

  const turns: BubbleTurn[] = [];
  let open = false;
  let streaming = false;
  let port: chrome.runtime.Port | null = null;

  function render() {
    msgs.textContent = "";
    if (turns.length === 0) {
      const welcome = document.createElement("div");
      welcome.className = "msg assistant";
      welcome.textContent = contentText(
        "Hãy đọc trang hoặc bôi đen một đoạn, rồi đặt câu hỏi.",
      );
      msgs.append(welcome);
      return;
    }
    for (const turn of turns) {
      const node = document.createElement("div");
      node.className = `msg ${turn.role === "user" ? "user" : "assistant"}`;
      node.textContent = turn.text || (turn.status === "streaming" ? "…" : "");
      for (const [index, citation] of turn.citations.entries()) {
        const chip = document.createElement("button");
        chip.className = "cite";
        chip.textContent = `${contentText("Nguồn")} ${index + 1}`;
        chip.title = citation.text_snippet;
        chip.addEventListener("click", () => {
          revealLocally(location.href, citation.text_snippet);
        });
        node.append(chip);
      }
      if (turn.status === "error" && turn.error)
        node.textContent = `${turn.text}\n⚠ ${turn.error}`;
      msgs.append(node);
    }
    msgs.scrollTop = msgs.scrollHeight;
  }

  function setStreaming(value: boolean) {
    streaming = value;
    send.textContent = value
      ? contentText("Dừng")
      : contentText("Gửi");
    send.className = value ? "stop" : "";
    input.disabled = value;
  }

  function abort() {
    port?.postMessage({ type: "RH_BUBBLE_STREAM_ABORT" });
  }

  async function submit() {
    if (streaming) {
      abort();
      return;
    }
    const prompt = input.value.trim();
    if (!prompt) return;
    input.value = "";
    const selection = truncateUtf8(
      window.getSelection()?.toString().trim() || "",
      10000,
    );
    if (hasSensitiveText([selection, prompt].join("\n"))) {
      turns.push({
        role: "assistant",
        text: contentText(
          "Phát hiện chuỗi có thể là thông tin xác thực hoặc số thẻ. Hãy kiểm tra kỹ trước khi gửi.",
        ),
        citations: [],
        status: "error",
      });
      render();
      return;
    }
    let context;
    let pageText = "";
    try {
      context = await activeTabContext();
      const article = extractArticle();
      pageText = selection ? "" : article.text;
      if (!context.title) context.title = article.title;
      if (context.url !== location.href)
        throw new Error(contentText("Trang đã thay đổi. Hãy thử lại."));
    } catch (failure) {
      turns.push({
        role: "assistant",
        text: "",
        citations: [],
        status: "error",
        error:
          failure instanceof Error
            ? failure.message
            : contentText("Không đọc được trang."),
      });
      render();
      return;
    }
    const history = turns
      .filter((turn) => turn.status === "done" && turn.text)
      .slice(-10)
      .map((turn) => ({ role: turn.role, content: turn.text }));
    while (utf8Size(JSON.stringify(history)) > 15000) history.shift();
    const request: StreamRequest = {
      task: "chat",
      page_url: context.url,
      page_title: context.title,
      reading_session_id: context.readingSessionId,
      tab_id: context.tabId,
      selected_text: selection,
      page_content: pageText,
      user_prompt: truncateUtf8(prompt, 2000),
      content_type: "html_article",
      ephemeral_history: history,
    };
    const userTurn: BubbleTurn = {
      role: "user",
      text: prompt,
      citations: [],
      status: "done",
    };
    const assistantTurn: BubbleTurn = {
      role: "assistant",
      text: "",
      citations: [],
      status: "streaming",
    };
    turns.push(userTurn, assistantTurn);
    render();
    setStreaming(true);
    port = chrome.runtime.connect({ name: "RH_BUBBLE_STREAM" });
    port.onMessage.addListener((message: unknown) => {
      if (!message || typeof message !== "object" || !("event" in message))
        return;
      const event = (
        message as { event: { type: string; data: Record<string, unknown> } }
      ).event;
      if (event.type === "token")
        assistantTurn.text += String(event.data.content ?? "");
      if (event.type === "citation")
        assistantTurn.citations.push(event.data as unknown as Citation);
      if (event.type === "done") assistantTurn.status = "done";
      if (event.type === "error") {
        assistantTurn.status = "error";
        assistantTurn.error = String(event.data.detail ?? "Lỗi không xác định.");
      }
      render();
    });
    const finish = (status: BubbleTurn["status"], error?: string) => {
      if (assistantTurn.status === "streaming") {
        assistantTurn.status = status;
        if (error) assistantTurn.error = error;
      }
      setStreaming(false);
      port = null;
      render();
    };
    port.onDisconnect.addListener(() =>
      finish(
        "interrupted",
        contentText("Kết nối bị gián đoạn. Nội dung đã nhận được giữ lại."),
      ),
    );
    port.postMessage({ type: "RH_BUBBLE_STREAM_START", request });
  }

  function setOpen(value: boolean) {
    open = value;
    panel.hidden = !value;
    if (value) {
      title.textContent = document.title || location.hostname;
      render();
      input.focus();
    }
  }

  fab.addEventListener("click", () => setOpen(!open));
  close.addEventListener("click", () => setOpen(false));
  send.addEventListener("click", () => void submit());
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      void submit();
    }
  });

  // Visibility = display mode "bubble" × reading availability (domain gate,
  // extension toggle). Same contract as the selection toolbar.
  let available = readingEnabled();
  let currentMode: "sidepanel" | "bubble" = "sidepanel";
  const syncVisibility = () => {
    const show = available && currentMode === "bubble";
    fab.hidden = !show;
    if (!show) {
      panel.hidden = true;
      open = false;
    }
  };
  onReadingAvailabilityChange(() => {
    available = readingEnabled();
    syncVisibility();
  });
  void getDisplayMode().then((value) => {
    currentMode = value;
    syncVisibility();
  });
  onDisplayModeChange((value) => {
    currentMode = value;
    syncVisibility();
  });
  // Popup self-diagnosis: lets the switch report WHY the FAB is not visible
  // on the active tab (stale content script after reload, blocked domain,
  // power off) instead of the user staring at a missing button.
  chrome.runtime.onMessage.addListener(
    (message: unknown, _sender, respond: (value: unknown) => void) => {
      if (
        message &&
        typeof message === "object" &&
        (message as { type?: string }).type === "RH_BUBBLE_PING"
      ) {
        respond({ ok: true, value: { mode: currentMode, available } });
      }
      return false;
    },
  );
}
