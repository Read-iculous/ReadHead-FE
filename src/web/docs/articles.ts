/**
 * Static docs content (FE-22) — bundled with the SPA build (zero backend
 * dependency, CSP-compliant, CDN-cacheable). This bundle IS the offline
 * fallback: the portal never dead-links help content, and the extension
 * links here for the authoritative guides.
 *
 * Version stamp `0.1` mirrors the extension's current 0.1.0 line — the
 * version-drift banner compares MAJOR versions only.
 */
import type { DocArticle } from "./types";

export const DOCS_VERSION = "0.1";

export const DOC_ARTICLES: DocArticle[] = [
  {
    id: "installation",
    title: { vi: "Cài đặt extension ReadHead", en: "Installing the ReadHead extension" },
    summary: {
      vi: "Hướng dẫn từng bước cài đặt bản unpacked qua Chrome Extensions.",
      en: "Step-by-step walkthrough for installing the unpacked extension via Chrome Extensions.",
    },
    keywords: ["install", "unpacked", "chrome extensions", "developer mode", "cai dat", "load unpacked"],
    version: DOCS_VERSION,
    sections: [
      {
        id: "requirements",
        heading: { vi: "Yêu cầu", en: "Requirements" },
        body: [
          {
            vi: "Chrome (hoặc trình duyệt Chromium) 116 trở lên. Node.js 22.12+ chỉ cần cho việc build từ mã nguồn — bản build sẵn trong thư mục dist-extension/ không cần Node.",
            en: "Chrome (or any Chromium browser) 116+. Node.js 22.12+ is only required to build from source — a prebuilt dist-extension/ folder needs no Node.",
          },
        ],
      },
      {
        id: "install-steps",
        heading: { vi: "Các bước cài đặt (Load unpacked)", en: "Installation steps (Load unpacked)" },
        body: [
          {
            vi: "Extension đang phân phối dạng unpacked (Manifest V3). Sau khi build, thư mục dist-extension/ chứa toàn bộ tiện ích.",
            en: "The extension ships unpacked (Manifest V3). After building, the dist-extension/ folder contains the complete extension.",
          },
        ],
        steps: [
          { vi: "Chạy `npm ci` rồi `npm run build` trong thư mục ReadHead-FE.", en: "Run `npm ci` then `npm run build` in the ReadHead-FE folder." },
          { vi: "Mở chrome://extensions trong thanh địa chỉ.", en: "Open chrome://extensions in the address bar." },
          { vi: "Bật công tắc “Developer mode” (góc trên phải).", en: "Toggle “Developer mode” (top right)." },
          { vi: "Nhấn “Load unpacked” và chọn thư mục dist-extension/ (thư mục chứa manifest.json).", en: "Click “Load unpacked” and select the dist-extension/ folder (the one containing manifest.json)." },
          { vi: "Ghim biểu tượng ReadHead lên thanh công cụ để truy cập nhanh.", en: "Pin the ReadHead icon to the toolbar for quick access." },
        ],
        warning: {
          vi: "Không chạy đồng thời hai bản sao của extension trong cùng profile — trạng thái sync có thể xung đột.",
          en: "Do not run two copies of the extension in the same profile simultaneously — sync state may conflict.",
        },
      },
      {
        id: "first-run",
        heading: { vi: "Chạy lần đầu", en: "First run" },
        body: [
          {
            vi: "Mở khung chat ReadHead (Ctrl+Shift+Y hoặc biểu tượng ReadHead trên trang) → trình hướng dẫn lần đầu hiện ra: đăng nhập qua web portal, hoặc chọn “Người dùng mới” để tạo hồ sơ / “Đã có hồ sơ” để kết nối hồ sơ cũ (kèm địa chỉ máy chủ nếu dùng backend chung). Sau đó thêm API key trên web portal tại /settings → “API key của bạn” (xem hướng dẫn BYOK). Popup của extension chỉ có công tắc bật/tắt và nút mở trang chủ.",
            en: "Open the ReadHead chat (Ctrl+Shift+Y or the ReadHead icon on the page) → the first-run wizard appears: sign in through the web portal, or pick “Người dùng mới” to create a profile / “Đã có hồ sơ” to connect an existing one (with the server address if you use a shared backend). Then add an API key on the web portal at /settings → “Your API key” (see the BYOK guide). The extension popup only holds the on/off switch and the home-page button.",
          },
        ],
        links: [
          { label: { vi: "Hướng dẫn BYOK →", en: "BYOK guide →" }, href: "/docs/byok-setup" },
        ],
      },
    ],
  },
  {
    id: "byok-setup",
    title: { vi: "BYOK — dùng API key của riêng bạn", en: "BYOK — bring your own API key" },
    summary: {
      vi: "Lấy API key miễn phí từ Google AI Studio, OpenAI Platform, Anthropic Console và cấu hình an toàn.",
      en: "Obtain API keys from Google AI Studio, OpenAI Platform and the Anthropic Console, and configure them safely.",
    },
    keywords: ["byok", "api key", "openai", "gemini", "claude", "google ai studio", "anthropic", "vault", "key compromise", "roi key"],
    version: DOCS_VERSION,
    sections: [
      {
        id: "byok-intro",
        heading: { vi: "Nguyên tắc bảo mật", en: "Security principles" },
        body: [
          {
            vi: "Key của bạn được gửi trực tiếp tới vault mã hóa của backend và không bao giờ được ghi log, lưu cookie thường hay hiển thị lại toàn văn. ReadHead hỗ trợ ba provider: Gemini (Google), OpenAI và Claude (Anthropic).",
            en: "Your key is transmitted straight to the backend's encrypted vault and is never logged, stored in plain cookies, or echoed back in full. ReadHead supports three providers: Gemini (Google), OpenAI and Claude (Anthropic).",
          },
        ],
        warning: {
          vi: "Không bao giờ dán API key vào trang web lạ, file ghi chú đồng bộ hay screenshot. Key trong ảnh chụp màn hình = key đã lộ.",
          en: "Never paste an API key into an unfamiliar website, a synced notes file, or a screenshot. A key in a screenshot is a leaked key.",
        },
      },
      {
        id: "google-ai-studio",
        heading: { vi: "Google AI Studio (Gemini) — miễn phí", en: "Google AI Studio (Gemini) — free tier" },
        body: [
          {
            vi: "Google cấp free tier hào phóng cho Gemini — lựa chọn tốt nhất để bắt đầu.",
            en: "Google grants a generous free tier for Gemini — the best starting choice.",
          },
        ],
        steps: [
          { vi: "Truy cập aistudio.google.com/app/apikey và đăng nhập tài khoản Google.", en: "Open aistudio.google.com/app/apikey and sign in with your Google account." },
          { vi: "Nhấn “Create API key”, chọn project (hoặc để mặc định).", en: "Click “Create API key” and pick a project (or keep the default)." },
          { vi: "Sao chép key ngay (chỉ hiển thị một lần) — định dạng bắt đầu bằng `AIza`.", en: "Copy the key immediately (it is shown only once) — it starts with `AIza`." },
        ],
        links: [{ label: { vi: "Mở Google AI Studio ↗", en: "Open Google AI Studio ↗" }, href: "https://aistudio.google.com/app/apikey", external: true }],
      },
      {
        id: "openai-platform",
        heading: { vi: "OpenAI Platform", en: "OpenAI Platform" },
        body: [
          {
            vi: "OpenAI yêu cầu nạp tín dụng trả trước (pre-paid) — không có free tier dùng được cho API.",
            en: "OpenAI requires pre-paid credits — there is no usable free tier for the API.",
          },
        ],
        steps: [
          { vi: "Truy cập platform.openai.com/api-keys và đăng nhập.", en: "Open platform.openai.com/api-keys and sign in." },
          { vi: "Đảm bảo project đã có credit (mục Billing).", en: "Make sure the project has credit (Billing section)." },
          { vi: "“Create new secret key” — key bắt đầu bằng `sk-`, chỉ hiển thị một lần.", en: "“Create new secret key” — the key starts with `sk-` and is shown only once." },
        ],
        links: [{ label: { vi: "Mở OpenAI Platform ↗", en: "Open OpenAI Platform ↗" }, href: "https://platform.openai.com/api-keys", external: true }],
      },
      {
        id: "anthropic-console",
        heading: { vi: "Anthropic Console (Claude)", en: "Anthropic Console (Claude)" },
        body: [
          {
            vi: "Anthropic yêu cầu nạp tín dụng cho API (không có free tier dùng được).",
            en: "Anthropic requires pre-paid credits for the API (no usable free tier).",
          },
        ],
        steps: [
          { vi: "Truy cập console.anthropic.com/settings/keys.", en: "Open console.anthropic.com/settings/keys." },
          { vi: "“Create Key”, đặt tên gợi nhớ (ví dụ readhead-extension).", en: "“Create Key” and give it a memorable name (e.g. readhead-extension)." },
          { vi: "Sao chép key — định dạng bắt đầu bằng `sk-ant-`.", en: "Copy the key — it starts with `sk-ant-`." },
        ],
        links: [{ label: { vi: "Mở Anthropic Console ↗", en: "Open Anthropic Console ↗" }, href: "https://console.anthropic.com/settings/keys", external: true }],
      },
      {
        id: "key-compromise",
        heading: { vi: "Key bị lộ — xử lý khẩn cấp", en: "Key compromise — emergency response" },
        body: [
          {
            vi: "Nếu key từng được chia sẻ công khai (repo, screenshot, log): xử lý theo thứ tự dưới đây. Vault của ReadHead KHÔNG thể thu hồi key phía provider — bạn phải tự thu hồi tại console của provider.",
            en: "If a key was ever shared publicly (repo, screenshot, log): act in this order. The ReadHead vault CANNOT revoke provider-side keys — revocation happens at the provider's own console.",
          },
        ],
        steps: [
          { vi: "Thu hồi key đã lộ tại console của provider (Google/OpenAI/Anthropic).", en: "Revoke the leaked key at the provider's console (Google/OpenAI/Anthropic)." },
          { vi: "Tạo key thay thế mới tại cùng console.", en: "Generate a replacement key at the same console." },
          { vi: "Thay key mới trên web portal (/settings → API key của bạn) — POST /api-keys là upsert last-write-wins, không có dialog xung đột.", en: "Replace it on the web portal (/settings → Your API key) — POST /api-keys is a last-write-wins upsert with no conflict dialog." },
          { vi: "Tùy chọn: DELETE /api-keys/{provider} để xóa hẳn mục đã lộ — xóa key của provider đang active sẽ đặt lại default provider.", en: "Optionally DELETE /api-keys/{provider} to remove the compromised entry — deleting the active provider's key resets the default provider." },
        ],
        warning: {
          vi: "Thu hồi ở bước 1 là bắt buộc: xóa key trong vault chỉ làm ReadHead ngừng dùng key — key vẫn hợp lệ ở phía provider cho đến khi bị thu hồi.",
          en: "Step 1 is mandatory: deleting the key in the vault only stops ReadHead from using it — the key remains valid provider-side until revoked.",
        },
      },
    ],
  },
  {
    id: "accessibility",
    title: { vi: "Trợ năng & phím tắt", en: "Accessibility & keyboard shortcuts" },
    summary: {
      vi: "OpenDyslexic, Bionic Reading và toàn bộ phím tắt điều khiển không cần chuột.",
      en: "OpenDyslexic, Bionic Reading and every keyboard shortcut for mouse-free control.",
    },
    keywords: ["dyslexia", "opendyslexic", "bionic reading", "keyboard", "shortcuts", "accessibility", "hotkey", "phim tat"],
    version: DOCS_VERSION,
    sections: [
      {
        id: "opendyslexic",
        heading: { vi: "OpenDyslexic", en: "OpenDyslexic" },
        body: [
          {
            vi: "OpenDyslexic là phông chữ có trọng lượng đáy chữ dày hơn, giúp người đọc giảm nhầm lẫn giữa các ký tự giống nhau (b/d, p/q). Bật trên web portal: /settings → “Re-render trang (thử nghiệm)” → OpenDyslexic; thao tác re-render chạy cục bộ, không gửi nội dung đi đâu.",
            en: "OpenDyslexic is a typeface with heavier bottoms on each glyph, reducing letter-confusion (b/d, p/q) for dyslexic readers. Enable it on the web portal: /settings → “Page re-render (experimental)” → OpenDyslexic; the re-render is fully local — no content leaves the page.",
          },
        ],
      },
      {
        id: "bionic-reading",
        heading: { vi: "Bionic Reading", en: "Bionic Reading" },
        body: [
          {
            vi: "Bionic Reading in đậm phần đầu của mỗi từ, tạo “điểm neo thị giác” giúp mắt di chuyển theo cụm thay vì từng chữ cái — giảm mỏi mắt khi đọc dài. Hiệu quả khác nhau giữa các cá nhân; hãy bật/tắt để thử trong phần “Re-render trang (thử nghiệm)” trên /settings của web portal.",
            en: "Bionic Reading bolds the leading part of each word, creating visual anchors so the eyes move in chunks instead of letter-by-letter — reducing fatigue on long reads. Effectiveness varies by person; toggle it to try under “Page re-render (experimental)” in the web portal's /settings.",
          },
        ],
      },
      {
        id: "shortcuts",
        heading: { vi: "Phím tắt", en: "Keyboard shortcuts" },
        body: [
          {
            vi: "Toàn bộ luồng chính đều có phím tắt; các phím trong trang nhường bindings của trang web khi xung đột.",
            en: "Every core flow has a shortcut; in-page hotkeys yield to the host site's bindings on conflict.",
          },
        ],
        steps: [
          { vi: "Ctrl+Shift+Y (macOS: Cmd+Shift+Y) — mở/đóng Side Panel.", en: "Ctrl+Shift+Y (macOS: Cmd+Shift+Y) — open/close the Side Panel." },
          { vi: "Alt+R hoặc Ctrl+Shift+E — mở menu hành động cho vùng chọn (bao gồm cả từ đơn).", en: "Alt+R or Ctrl+Shift+E — open the action menu for the selection (single words included)." },
          { vi: "Escape — đóng bubble/popover và trả focus về vị trí trước đó.", en: "Escape — close the bubble/popover and restore the previous focus." },
        ],
      },
    ],
  },
  {
    id: "troubleshooting",
    title: { vi: "Xử lý sự cố", en: "Troubleshooting" },
    summary: {
      vi: "Lỗi mạng, CSP của trang web, và cách các tính năng riêng tư hoạt động.",
      en: "Network errors, host-page CSP, and how privacy features behave.",
    },
    keywords: ["troubleshooting", "network", "csp", "privacy mode", "blacklist", "loi", "offline", "su co"],
    version: DOCS_VERSION,
    sections: [
      {
        id: "network-errors",
        heading: { vi: "Lỗi mạng / không kết nối được backend", en: "Network errors / backend unreachable" },
        body: [
          {
            vi: "Extension kết nối backend mặc định tại localhost:8000. Khi không tới được, các hành động tạo mới (chat, highlight, quiz) sẽ bị chặn với thông báo rõ ràng — chúng không bao giờ được xếp hàng âm thầm. Chỉnh sửa và xóa highlight/ghi chú vẫn được xếp hàng offline và tự đồng bộ khi có mạng.",
            en: "The extension talks to the backend at localhost:8000 by default. When unreachable, explicit creation actions (chat, highlight, quiz) are blocked with a clear message — they are never silently queued. Edits and deletes of highlights/notes ARE queued offline and sync automatically once back online.",
          },
          {
            vi: "Kiểm tra: backend đang chạy? `GET /api/v1/health` trả 200? Địa chỉ máy chủ của hồ sơ (nhập khi tạo hoặc kết nối hồ sơ; để trống thì dùng địa chỉ cấu hình lúc build) có đúng không?",
            en: "Check: is the backend running? Does `GET /api/v1/health` return 200? Is the profile's server address correct (entered when creating or connecting the profile; left empty, it uses the address configured at build time)?",
          },
        ],
      },
      {
        id: "csp-blocks",
        heading: { vi: "Trang web chặn / hiển thị lạ", en: "Site blocks / odd rendering" },
        body: [
          {
            vi: "Content script chạy trong context isolation — CSP của trang web không chặn extension, và script của trang không đọc được nội dung trong overlay closed shadow DOM của ReadHead. Nếu trang hiển thị lỗi lạ sau khi bật re-render, tắt re-render cho trang đó; việc tắt luôn khôi phục DOM gốc nguyên trạng.",
            en: "Content scripts run in an isolated world — the host page's CSP cannot block the extension, and the page's own scripts cannot read inside ReadHead's closed shadow-DOM overlay. If a page misbehaves after enabling re-render, turn it off for that site; disabling always restores the pristine host DOM.",
          },
        ],
      },
      {
        id: "privacy-features",
        heading: { vi: "Các tính năng riêng tư", en: "Privacy features" },
        body: [
          {
            vi: "Privacy Mode: lịch sử đọc KHÔNG được ghi (backend trả về “bỏ qua theo chính sách”, không phải lỗi), message chat là tạm thời (không sync), quiz Privacy chỉ sống 30 phút, và widget feedback bị ẩn. Domain blacklist: thêm hostname (không phải URL) vào danh sách chặn để không ghi gì trên trang đó.",
            en: "Privacy Mode: reading history is NOT logged (the backend reports a policy skip, not an error), chat messages are ephemeral (never synced), Privacy-Mode quizzes live only 30 minutes, and the feedback widget hides itself. Domain blacklist: add hostnames (not URLs) to stop all logging on those sites.",
          },
        ],
        warning: {
          vi: "Nội dung mà bạn chủ động sao chép RA KHỎI extension (copy vào email, trình soạn thảo khác…) nằm ngoài tầm bảo vệ của ReadHead.",
          en: "Content you actively copy OUT of the extension (into email, another editor…) is outside ReadHead's protection boundary.",
        },
      },
    ],
  },
  {
    id: "using-extension",
    title: { vi: "Sử dụng extension hằng ngày", en: "Using the extension day to day" },
    summary: {
      vi: "Menu nổi khi bôi đen, chat với AI theo toàn bài hoặc theo đoạn, ghi chú đánh dấu, quiz & tiến độ, gợi ý khi đọc và hỗ trợ dõi mắt.",
      en: "The selection menu, page-vs-selection chat, notes & highlights, quizzes & progress, reading hints, and webcam-based gaze assistance.",
    },
    keywords: [
      "su dung", "menu nổi", "bubble", "hint", "gợi ý", "gaze", "dwell", "dõi mắt",
      "quiz", "ghi chú", "highlight", "chat", "side panel", "bôi đen", "daily use",
    ],
    version: DOCS_VERSION,
    sections: [
      {
        id: "open-panel",
        heading: { vi: "Mở khung chat", en: "Open the chat" },
        body: [
          {
            vi: "Khung chat có hai kiểu hiển thị, chọn ở web portal /settings → “Kiểu trình bày extension”: bubble nổi ngay trên trang (mặc định) hoặc Side Panel cạnh cửa sổ. Nút trên đầu khung chat chuyển nhanh giữa hai kiểu.",
            en: "The chat has two presentation styles, chosen on the web portal at /settings → “Extension presentation”: a bubble floating on the page (default) or the Side Panel beside the window. A button in the chat header switches between them.",
          },
          {
            vi: "Mở Side Panel bằng phím tắt Ctrl+Shift+Y (macOS: Command+Shift+Y) hoặc chuột phải trên trang → “Open ReadHead Side Panel”. Popup ReadHead không có nút mở panel — chỉ có công tắc bật/tắt và nút mở trang chủ.",
            en: "Open the Side Panel with Ctrl+Shift+Y (macOS: Command+Shift+Y) or right-click the page → “Open ReadHead Side Panel”. The ReadHead popup has no panel button — only the on/off switch and the home-page button.",
          },
        ],
      },
      {
        id: "selection-menu",
        heading: { vi: "Menu nổi khi bôi đen", en: "The selection menu" },
        body: [
          {
            vi: "Bôi đen một đoạn từ hai từ trở lên trên bài viết → menu nổi xuất hiện với các nút Giải thích, Tóm tắt, Dịch, Hỏi AI, Quiz và nút Đánh dấu (biểu tượng bút).",
            en: "Select two or more words on the page → a floating menu appears with Explain, Summarize, Translate, Ask AI, Quiz and the Highlight button (pen icon).",
          },
          {
            vi: "Giải thích, Tóm tắt và Dịch chạy ngay và hiện kết quả trong một thông báo nhỏ trên trang, không cần mở khung chat. Hỏi AI mở khung chat và chép đoạn chọn vào ô soạn thảo để bạn hỏi tiếp rồi bấm Gửi. Quiz tạo một bài kiểm tra ngắn từ đoạn chọn (cần ít nhất 20 từ; ngắn hơn thì nút bị mờ kèm gợi ý).",
            en: "Explain, Summarize and Translate run right away and show the result in a small notice on the page — no chat needed. Ask AI opens the chat and copies the selection into the composer so you can add your question and press Send. Quiz builds a short quiz from the selection (at least 20 words; shorter selections grey the button out with a hint).",
          },
          {
            vi: "Menu không xuất hiện trong ô nhập liệu, vùng contenteditable, PDF viewer hoặc khi nhấp đúp chọn một từ (dùng Alt+R để mở menu cho một từ).",
            en: "The menu never appears inside input fields, contenteditable areas or the PDF viewer, nor for a double-clicked single word (press Alt+R to open it for one word).",
          },
        ],
      },
      {
        id: "chat-two-modes",
        heading: { vi: "Chat với AI", en: "Chat with AI" },
        body: [
          {
            vi: "Khung chat tự đọc nội dung trang đang mở: chỉ cần gõ câu hỏi vào ô “Hỏi về bài đọc…” rồi bấm Gửi. Muốn hỏi về một đoạn cụ thể, bôi đen đoạn đó → Hỏi AI trên menu nổi; đoạn chọn được chép vào ô soạn thảo.",
            en: "The chat reads the open page by itself: just type into “Hỏi về bài đọc…” and press Send. To ask about a specific passage, select it → Ask AI in the floating menu; the selection is copied into the composer.",
          },
          {
            vi: "Enter gửi, Shift+Enter xuống dòng; khi đang gõ tiếng Việt có dấu, Enter chỉ chốt chữ chứ không gửi. Trong lúc AI trả lời, nút Gửi tạm khóa (vẫn gõ trước được câu tiếp theo) và nút “Dừng stream” trên đầu khung chat dừng câu trả lời. Nút “Xóa hội thoại của tab này” bắt đầu lại từ đầu.",
            en: "Enter sends, Shift+Enter adds a newline; while an input method is composing (e.g. Vietnamese accents) Enter only commits the word. While the AI answers, Send is locked (you can still type ahead) and the “Dừng stream” button in the chat header stops the answer. “Xóa hội thoại của tab này” starts over.",
          },
          {
            vi: "Mỗi tab có ngữ cảnh riêng, và mỗi trang trong một tab có hội thoại riêng: theo liên kết sang bài khác sẽ bắt đầu hội thoại mới, quay lại trang cũ thì hội thoại cũ hiện lại. Nếu mất kết nối, phần chữ đã nhận vẫn giữ; bấm Thử lại để gửi lại đúng câu hỏi đó (một lần gọi mới, không nối tiếp).",
            en: "Each tab keeps its own context, and each page within a tab has its own conversation: following a link to another article starts a new one, and going back brings the old one back. If the connection drops, received text is kept; press Retry to resend that same question (a brand-new call, not a resume).",
          },
        ],
      },
      {
        id: "notes-highlights",
        heading: { vi: "Đánh dấu & ghi chú", en: "Highlights & notes" },
        body: [
          {
            vi: "Bôi đen đoạn muốn lưu → nút Đánh dấu (biểu tượng bút) trên menu nổi → đoạn được tô màu ngay trên trang và một ô nhỏ hiện ra để chọn màu, viết ghi chú hoặc xóa. Ghi chú tự lưu khi bạn ngừng gõ hoặc đóng ô. Bấm vào đoạn đã tô để mở lại ô này.",
            en: "Select the passage to keep → the Highlight button (pen icon) in the floating menu → the passage is colored on the page and a small popover lets you pick a color, write a note or delete it. Notes save automatically when you stop typing or close the popover. Click a highlighted passage to reopen it.",
          },
          {
            vi: "Toàn bộ đánh dấu và ghi chú xem, sửa, xóa được ở trang Highlights của web portal. Nếu trang đã đổi nội dung, ghi chú vẫn xem được ở đó kể cả khi không tô lại được trên trang.",
            en: "Every highlight and note can be viewed, edited and deleted on the web portal's Highlights page. If the page changed since, the note stays readable there even when it can no longer be re-highlighted on the page.",
          },
        ],
      },
      {
        id: "quiz-progress",
        heading: { vi: "Quiz & tiến độ học tập", en: "Quizzes & progress" },
        body: [
          {
            vi: "Kiểm tra mức độ hiểu bài bằng quiz tạo từ cả bài đang đọc hoặc từ một đoạn chọn, rồi theo dõi kết quả trên web portal.",
            en: "Check comprehension with quizzes generated from the whole article or from a selected passage, then follow your results on the web portal.",
          },
        ],
        steps: [
          { vi: "Cả bài: trong khung chat bấm “Kiểm tra độ hiểu bài” → “Tạo bài kiểm tra” (bài cần ít nhất 300 từ). Mỗi lần bấm tạo là một yêu cầu AI mới.", en: "Whole article: in the chat press “Kiểm tra độ hiểu bài” → “Tạo bài kiểm tra” (the article needs at least 300 words). Every generate click is a new AI request." },
          { vi: "Một đoạn: bôi đen ít nhất 20 từ → nút Quiz trên menu nổi; bài kiểm tra hiện ngay trên trang.", en: "A passage: select at least 20 words → the Quiz button in the floating menu; the quiz appears right on the page." },
          { vi: "Chọn đáp án cho từng câu; câu chưa chọn sẽ được đánh dấu khi nộp, mỗi quiz chỉ có một lượt nộp.", en: "Pick an answer for each question; unanswered ones are flagged on submit, and each quiz allows a single submission." },
          { vi: "Xem số câu đúng, đáp án và giải thích; mở lại bài cũ qua “Xem lịch sử bài kiểm tra”.", en: "Review your score, answers and explanations; reopen past quizzes via “Xem lịch sử bài kiểm tra”." },
          { vi: "Xem thống kê và lịch sử quiz đầy đủ ở trang Quiz và Dashboard của web portal.", en: "See full quiz stats and history on the web portal's Quiz and Dashboard pages." },
        ],
        warning: {
          vi: "Quiz tạo trong Chế độ riêng tư chỉ tồn tại 30 phút và không xuất hiện trong lịch sử.",
          en: "Quizzes created in Privacy Mode live only 30 minutes and never appear in history.",
        },
      },
      {
        id: "reading-hints",
        heading: { vi: "Gợi ý khi đọc (phát hiện đoạn khó)", en: "Reading hints (difficulty detection)" },
        body: [
          {
            vi: "Khi bật “Gợi ý chủ động” trên web portal (/settings → “Hỗ trợ chủ động & theo dõi đọc”), ReadHead phát hiện đoạn bạn dừng đọc lâu (dwell) và hiện một chip nhỏ “Đơn giản hóa đoạn này”. Bấm chip để giải thích đoạn đó ngay trên trang; bấm × để bỏ qua.",
            en: "When “Proactive assistance” is on in the web portal (/settings → “Proactive assistance & reading tracking”), ReadHead detects paragraphs you dwell on and shows a small “Simplify this passage” chip. Click it to explain that paragraph right on the page; click × to dismiss.",
          },
          {
            vi: "Gợi ý cách nhau ít nhất 90 giây, tối đa 3 lần mỗi phiên đọc; sau khi bỏ qua, gợi ý tạm nghỉ 5 phút. Gợi ý tự dừng khi tab ẩn, khi mất mạng và trong Chế độ riêng tư. Chỉ khi bạn bấm chip, đoạn văn mới được gửi tới nhà cung cấp AI.",
            en: "Hints are at least 90 seconds apart, capped at 3 per reading session, and pause for 5 minutes after a dismissal. They stop when the tab is hidden, when offline and in Privacy Mode. The paragraph is sent to the AI provider only when you click the chip.",
          },
        ],
      },
      {
        id: "gaze-assistance",
        heading: { vi: "Hỗ trợ dõi mắt (gaze — đang thử nghiệm)", en: "Gaze assistance (experimental)" },
        body: [
          {
            vi: "Gaze là hướng mở rộng đang thử nghiệm: dùng webcam để ước lượng điểm nhìn và phát hiện đoạn khó qua mẫu nhìn (dwell, đọc lại), xử lý hoàn toàn trên máy, không lưu video hay ảnh.",
            en: "Gaze is an experimental extension: it would use the webcam to estimate where you look and spot difficult passages from your reading pattern (dwell, re-reads), fully on-device, with no video or images stored.",
          },
          {
            vi: "Bản extension hiện tại CHƯA dùng camera. Công tắc “Camera gaze” trên web portal (/settings) chỉ lưu lựa chọn của bạn và hỏi đồng ý trước khi bật; khi Chế độ riêng tư đang bật, gaze được coi là tạm dừng.",
            en: "The current extension does NOT use the camera yet. The “Camera gaze” switch on the web portal (/settings) only stores your choice and asks for consent before turning on; while Privacy Mode is on, gaze counts as paused.",
          },
        ],
      },
    ],
  },
];
