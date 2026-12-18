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
            vi: "Chrome (hoặc trình duyệt Chromium) 120 trở lên. Node.js 20+ chỉ cần cho việc build từ mã nguồn — bản tải sẵn trong thư mục dist/ không cần Node.",
            en: "Chrome (or any Chromium browser) 120+. Node.js 20+ is only required to build from source — a prebuilt dist/ folder needs no Node.",
          },
        ],
      },
      {
        id: "install-steps",
        heading: { vi: "Các bước cài đặt (Load unpacked)", en: "Installation steps (Load unpacked)" },
        body: [
          {
            vi: "Extension đang phân phối dạng unpacked (Manifest V3). Sau khi build, thư mục dist/ chứa toàn bộ tiện ích.",
            en: "The extension ships unpacked (Manifest V3). After building, the dist/ folder contains the complete extension.",
          },
        ],
        steps: [
          { vi: "Chạy `npm install` rồi `npm run build` trong thư mục dự án.", en: "Run `npm install` then `npm run build` in the project folder." },
          { vi: "Mở chrome://extensions trong thanh địa chỉ.", en: "Open chrome://extensions in the address bar." },
          { vi: "Bật công tắc “Developer mode” (góc trên phải).", en: "Toggle “Developer mode” (top right)." },
          { vi: "Nhấn “Load unpacked” và chọn thư mục dist/ của dự án.", en: "Click “Load unpacked” and select the project's dist/ folder." },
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
            vi: "Mở popup → tạo hoặc kết nối hồ sơ (X-User-ID). Sau đó cấu hình BYOK key (xem hướng dẫn BYOK) hoặc dùng key của backend. Cài đặt chi tiết nằm trên web portal tại /settings.",
            en: "Open the popup → create or connect a profile (X-User-ID). Then configure a BYOK key (see the BYOK guide) or use the backend key. Detailed settings live on the web portal at /settings.",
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
          { vi: "Thay key mới qua vault trong extension — POST /api-keys là upsert last-write-wins, không có dialog xung đột.", en: "Replace it through the extension vault — POST /api-keys is a last-write-wins upsert with no conflict dialog." },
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
            vi: "OpenDyslexic là phông chữ có trọng lượng đáy chữ dày hơn, giúp người đọc giảm nhầm lẫn giữa các ký tự giống nhau (b/d, p/q). Bật trong popup → Trình bày lại trang → phông OpenDyslexic; thao tác re-render chạy cục bộ, không gửi nội dung đi đâu.",
            en: "OpenDyslexic is a typeface with heavier bottoms on each glyph, reducing letter-confusion (b/d, p/q) for dyslexic readers. Enable it in the popup → Re-render → OpenDyslexic font; the re-render is fully local — no content leaves the page.",
          },
        ],
      },
      {
        id: "bionic-reading",
        heading: { vi: "Bionic Reading", en: "Bionic Reading" },
        body: [
          {
            vi: "Bionic Reading in đậm phần đầu của mỗi từ, tạo “điểm neo thị giác” giúp mắt di chuyển theo cụm thay vì từng chữ cái — giảm mỏi mắt khi đọc dài. Hiệu quả khác nhau giữa các cá nhân; hãy thử nghiệm mức độ in đậm trong phần Trình bày lại trang.",
            en: "Bionic Reading bolds the leading part of each word, creating visual anchors so the eyes move in chunks instead of letter-by-letter — reducing fatigue on long reads. Effectiveness varies by person; experiment with the boldness level under Re-render.",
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
          { vi: "Alt+R — mở bubble hành động cho vùng chọn (bao gồm cả từ đơn).", en: "Alt+R — open the action bubble for the selection (single words included)." },
          { vi: "Ctrl+Shift+E — gửi vùng chọn vào Explain ngay lập tức.", en: "Ctrl+Shift+E — send the selection to Explain immediately." },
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
            vi: "Kiểm tra: backend đang chạy? `GET /health` trả 200? Cấu hình origin backend trong popup (nút răng cưa) đúng chưa?",
            en: "Check: is the backend running? Does `GET /health` return 200? Is the backend origin in the popup settings (gear icon) correct?",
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
        heading: { vi: "Mở Side Panel", en: "Open the Side Panel" },
        body: [
          {
            vi: "Có ba cách mở panel AI: bấm “Mở Side Panel” trong popup ReadHead; chuột phải trên trang → “Mở ReadHead Side Panel”; hoặc phím tắt Ctrl+Shift+Y (macOS: Command+Shift+Y).",
            en: "Three ways to open the AI panel: click “Mở Side Panel” in the ReadHead popup; right-click the page → “Mở ReadHead Side Panel”; or press Ctrl+Shift+Y (macOS: Command+Shift+Y).",
          },
        ],
      },
      {
        id: "selection-menu",
        heading: { vi: "Menu nổi khi bôi đen (5 nút)", en: "The selection menu (5 buttons)" },
        body: [
          {
            vi: "Bôi đen một đoạn từ hai từ trở lên trên bài viết → menu nổi xuất hiện với 5 nút: Giải thích, Tóm tắt, Dịch, Hỏi AI và Quiz (Quiz chỉ hiện khi bài đọc đủ điều kiện). Chọn một thao tác → ReadHead mở Side Panel và đưa đoạn chọn vào vùng ngữ cảnh → kiểm tra rồi bấm gửi.",
            en: "Select two or more words on the page → a floating menu appears with 5 buttons: Explain, Summarize, Translate, Ask AI, and Quiz (Quiz shows only when the article qualifies). Pick an action → ReadHead opens the Side Panel with your selection pinned as context → review and send.",
          },
          {
            vi: "Đoạn đang chọn hiển thị trong chip phía trên ô soạn thảo; bấm dấu X để bỏ đoạn và hỏi theo toàn bài. Menu không xuất hiện trong ô nhập liệu, vùng contenteditable, PDF viewer hoặc khi chỉ chọn một từ.",
            en: "The active selection shows as a chip above the composer; click X to drop it and ask about the whole page instead. The menu never appears inside input fields, contenteditable areas, the PDF viewer, or for a single-word selection.",
          },
        ],
      },
      {
        id: "chat-two-modes",
        heading: { vi: "Chat với AI — hai chế độ", en: "Chat with AI — two modes" },
        body: [
          {
            vi: "Chế độ TOÀN BÀI: mở Side Panel → bấm “Đọc nội dung trang này” → chọn tác vụ dưới composer (Hỏi AI, Giải thích, Tóm tắt, Dịch) → nhập câu hỏi nếu cần → gửi. Chip gợi ý chỉ chọn tác vụ, vẫn cần bấm Gửi.",
            en: "WHOLE-PAGE mode: open the Side Panel → click “Đọc nội dung trang này” → pick a task under the composer (Ask AI, Explain, Summarize, Translate) → optionally type a question → send. Suggestion chips only select the task; you still press Send.",
          },
          {
            vi: "Chế độ ĐOẠN CHỌN: bôi đen đoạn văn → chọn thao tác trên menu nổi → đoạn chọn được ghim vào ngữ cảnh, câu trả lời chỉ dựa trên đoạn đó. Enter gửi, Shift+Enter xuống dòng. Khi đang nhận câu trả lời có thể bấm Dừng phản hồi; nút + bắt đầu cuộc trò chuyện mới trong cùng ngữ cảnh.",
            en: "SELECTION mode: highlight a passage → pick an action in the floating menu → the selection is pinned as context and answers focus on it only. Enter sends, Shift+Enter adds a newline. While streaming you can press Stop; the + button starts a fresh conversation in the same context.",
          },
          {
            vi: "Mỗi tab có ngữ cảnh riêng. Khi URL thay đổi, panel tạo ngữ cảnh đọc mới — bấm “Đọc nội dung trang này” trước lần hỏi kế tiếp. Nếu mất kết nối, phần chữ đã nhận vẫn giữ; việc gửi lại là một lần gọi mới, không nối tiếp.",
            en: "Each tab keeps its own context. When the URL changes the panel starts a new reading context — click “Đọc nội dung trang này” again before asking. If the connection drops, received text is kept; resending is a brand-new call, not a resume.",
          },
        ],
      },
      {
        id: "notes-highlights",
        heading: { vi: "Đánh dấu & ghi chú", en: "Highlights & notes" },
        body: [
          {
            vi: "Bôi đen đoạn muốn lưu → “Lưu đoạn” trên menu nổi → thêm ghi chú, chọn màu → “Lưu ghi chú”. Trên Chrome hỗ trợ CSS Highlights, đoạn khớp chính xác trong một paragraph được tô màu lại ngay trên trang.",
            en: "Highlight the passage to keep → “Lưu đoạn” in the floating menu → add a note, pick a color → “Lưu ghi chú”. On Chrome with CSS Highlights support, the exact match inside one paragraph is re-highlighted on the page.",
          },
          {
            vi: "Ghi chú hỗ trợ sửa, đổi màu, xóa và lọc theo trang hiện tại trong thư viện. Nếu trang đã đổi nội dung, ghi chú vẫn xem được trong thư viện kể cả khi không tô lại được trên trang.",
            en: "Notes can be edited, recolored, deleted and filtered by current page in the library. If the page changed since, the note stays readable in the library even when it can no longer be re-highlighted on the page.",
          },
        ],
      },
      {
        id: "quiz-progress",
        heading: { vi: "Quiz & tiến độ học tập", en: "Quizzes & progress" },
        body: [
          {
            vi: "Kiểm tra mức độ hiểu bài bằng quiz tạo trực tiếp từ nội dung trang đang đọc, rồi theo dõi tiến độ theo tuần/tháng.",
            en: "Check comprehension with quizzes generated from the page you are reading, then track progress week over week.",
          },
        ],
        steps: [
          { vi: "Đọc nội dung trang (ít nhất 20 từ), mở tab Quiz trong Side Panel.", en: "Read the page (at least 20 words), open the Quiz tab in the Side Panel." },
          { vi: "Bấm “Tạo quiz từ bài đang đọc” — mỗi lần bấm là một yêu cầu AI mới.", en: "Click “Tạo quiz từ bài đang đọc” — every click is a new AI request." },
          { vi: "Chọn đáp án cho từng câu; chỉ nộp được khi chọn đủ, mỗi quiz chỉ có một lượt nộp.", en: "Pick an answer for each question; submission unlocks only when all are answered, and each quiz allows a single submission." },
          { vi: "Xem số câu đúng, đáp án và giải thích; mở lại bài đã nộp từ lịch sử bất cứ lúc nào.", en: "Review your score, answers and explanations; revisit submitted quizzes from history anytime." },
          { vi: "Mở tab Tiến độ để xem thống kê 7/30/90 ngày, điểm theo ngày và nguồn đọc.", en: "Open the Progress tab for 7/30/90-day stats, daily scores and reading sources." },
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
            vi: "Sau khi bạn lưu tùy chọn trải nghiệm đọc (Options → Trải nghiệm đọc), ReadHead có thể phát hiện đoạn bạn đang dừng đọc lâu (dwell) và hiện một chip gợi ý nhỏ. Bấm Giải thích trên chip để đưa đoạn vào panel — bạn vẫn bấm Gửi để chạy; bấm × để bỏ qua.",
            en: "Once you save reading-experience options (Options → Trải nghiệm đọc), ReadHead can detect paragraphs you dwell on and show a small hint chip. Click Giải thích on the chip to load the paragraph into the panel — you still press Send to run it; click × to dismiss.",
          },
          {
            vi: "Gợi ý có khoảng nghỉ giữa các lần, tối đa 2 lần mỗi ngày mỗi tên miền, tự dừng khi tab ẩn và tạm tắt trong Chế độ riêng tư. Tính năng có thể gửi đoạn văn đang dừng đọc tới nhà cung cấp AI.",
            en: "Hints are spaced out, capped at 2 per day per domain, stop when the tab is hidden, and pause in Privacy Mode. The feature may send the dwelled paragraph to the AI provider.",
          },
        ],
      },
      {
        id: "gaze-assistance",
        heading: { vi: "Hỗ trợ dõi mắt (gaze — tùy chọn)", en: "Gaze assistance (optional)" },
        body: [
          {
            vi: "Nếu bật, ReadHead dùng webcam để ước lượng điểm nhìn và map gaze vào từng đoạn văn — giúp phát hiện đoạn khó qua mẫu nhìn (dwell, đọc lại). Cần đồng ý (consent) và hiệu chỉnh 13 điểm trước khi dùng; mọi xử lý chạy ngay trên máy, không lưu video hay ảnh.",
            en: "When enabled, ReadHead uses the webcam to estimate where you look and maps gaze to paragraphs — detecting difficult spots from your reading pattern (dwell, re-reads). It requires consent and a 13-point calibration first; everything runs locally, no video or images are stored.",
          },
          {
            vi: "Kết quả là chip gợi ý thủ công kiểu “Giải thích đoạn này đơn giản hơn?” — AI không bao giờ tự gọi mà không có bạn bấm. Có thể tắt bất cứ lúc nào trong cài đặt; camera tắt theo. Hoạt động bình thường với Chế độ riêng tư.",
            en: "The output is a manual hint chip like “Giải thích đoạn này đơn giản hơn?” — AI is never called without your click. You can turn it off anytime in settings; the camera follows the toggle. Works normally with Privacy Mode.",
          },
        ],
      },
    ],
  },
  {
    id: "explain-ask",
    title: { vi: "Giải thích & Hỏi AI (kèm ví dụ)", en: "Explain & Ask AI (with examples)" },
    summary: {
      vi: "Cách dùng Giải thích theo 3 mức độ, cách đặt câu hỏi bám vào bài để nhận câu trả lời có trích dẫn — mỗi loại đều có ví dụ câu trả lời thật.",
      en: "Using Explain at three depths and asking grounded questions that return cited answers — with worked examples of real replies.",
    },
    keywords: [
      "giải thích", "explain", "hỏi ai", "ask ai", "prompt", "câu hỏi", "mức giải thích", "explanation level",
      "trích dẫn", "citation", "grounding", "persona", "chat", "eli5", "vi du", "vidu",
    ],
    version: DOCS_VERSION,
    sections: [
      {
        id: "explain-three-levels",
        heading: { vi: "Giải thích — một đoạn, ba mức độ", en: "Explain — one passage, three depths" },
        body: [
          {
            vi: "Bôi đen đoạn khó (từ hai từ trở lên) → bấm “Giải thích” trên menu nổi → Side Panel mở với đoạn chọn được ghim trong chip ngữ cảnh phía trên ô soạn thảo → bấm Gửi. Câu trả lời luôn có trích dẫn [p-số] — số thứ tự đoạn trong bài — để bạn đối chiếu nguồn.",
            en: "Select a hard passage (two words or more) → “Giải thích” in the floating menu → the Side Panel opens with your selection pinned in the context chip above the composer → press Send. Every answer carries a [p-n] citation — the paragraph's index in the article — so you can check the source.",
          },
          {
            vi: "Độ sâu của câu trả lời theo setting “Mức giải thích” (Cài đặt → AI → Mức giải thích). Không cần diễn đạt lại yêu cầu: đổi mức, hỏi lại đúng câu cũ là nhận được bản mới.",
            en: "Answer depth follows the “Explanation level” setting (Settings → AI → Explanation level). No need to rephrase: change the level, repeat the same question, get a fresh answer.",
          },
        ],
        steps: [
          { vi: "Mức Đơn giản (ELI5) — ví dụ trả lời cho đoạn về hạ gradient: “Máy học giống làm bài thi thử: mỗi lần nộp, nó đo xem mình sai bao nhiêu (đây là hàm mất mát), rồi chỉnh nhẹ theo hướng làm điểm cao hơn. Chỉnh đi chỉnh lại mãi tới khi gần làm sai được ít nhất — đó là lúc nó đã học xong.”", en: "Simple (ELI5) — example reply for a gradient-descent passage: “The machine learns like taking practice exams: each round it measures how wrong it was (the loss function), then nudges itself toward a higher score. It keeps nudging until its errors bottom out — that's when it has finished learning.”" },
          { vi: "Mức Chuẩn — ví dụ: “Mô hình lặp lại hai bước: (1) đo sai số dự đoán bằng hàm mất mát; (2) điều chỉnh tham số theo chiều dốc nhất làm sai số giảm (hạ gradient). Hai bước này lặp cho tới khi sai số gần như không giảm nữa — tức mô hình hội tụ.”", en: "Standard — example: “The model repeats two steps: (1) measure prediction error with a loss function; (2) adjust parameters in the steepest error-reducing direction (gradient descent). The loop runs until the error barely improves — the model has converged.”" },
          { vi: "Mức Chuyên sâu — ví dụ: “Thủ tục tối thiểu hóa L(θ) theo gradient descent: θ ← θ − η∇L(θ), η là tốc độ học. Điểm hội tụ thỏa ∥∇L∥ ≈ 0; trong ví dụ bài viết, epoch dừng khi cải thiện marginal dưới ngưỡng sớm.”", en: "Expert — example: “L(θ) is minimized via gradient descent: θ ← θ − η∇L(θ), η being the learning rate. Convergence satisfies ∥∇L∥ ≈ 0; in the article's example, training halts when the marginal improvement drops below an early-stop threshold.”" },
        ],
        image: {
          src: "/docs-img/side-panel-explain.png",
          alt: { vi: "Side Panel với đoạn chọn được ghim và câu trả lời Giải thích có trích dẫn [p-3]", en: "Side Panel with a pinned selection and an Explain answer citing [p-3]" },
          caption: {
            vi: "Câu trả lời Giải thích: đoạn chọn ghim trong chip phía trên, trích dẫn [p-3] dẫn về đoạn nguồn.",
            en: "An Explain answer: the pinned selection chip on top, the [p-3] citation pointing back to the source paragraph.",
          },
        },
      },
      {
        id: "ask-good-prompts",
        heading: { vi: "Đặt câu hỏi tốt — ví dụ so sánh", en: "Asking well — compared examples" },
        body: [
          {
            vi: "AI bị ràng buộc: chỉ trả lời từ nội dung trang (kèm trích dẫn), không bịa kiến thức ngoài. Vì vậy câu hỏi hiệu quả là câu hỏi bám vào bài. Ví dụ trên một bài báo về biến đổi khí hậu:",
            en: "The AI is constrained: it answers only from the page (with citations) and never invents off-page knowledge. Effective questions stay close to the text. On a climate article:",
          },
        ],
        steps: [
          { vi: "Tốt — hỏi cấu trúc: “Bài này đưa ra mấy luận điểm chính? Liệt kê kèm số đoạn.” → nhận danh sách đánh số, mỗi mục trích [p-2], [p-5]…", en: "Good — structure: “How many main claims does the article make? List them with paragraph numbers.” → a numbered list citing [p-2], [p-5]…" },
          { vi: "Tốt — hỏi bằng chứng: “Tuyên bố về mực nước biển ở đoạn 4 dựa trên số liệu nào?” → câu trả lời trích đúng con số trong bài và nêu đoạn chứa nó.", en: "Good — evidence: “What data backs the sea-level claim in paragraph 4?” → the reply quotes the exact figures and where they appear." },
          { vi: "Tốt — hỏi thuật ngữ: “‘Giải nhiệt’ ở đoạn 7 nghĩa là gì trong ngữ cảnh bài này?” → định nghĩa theo đúng cách bài dùng từ, kèm câu gốc.", en: "Good — terminology: “What does 'thermal release' mean in this article's context?” → a definition matching the article's usage, with the original sentence." },
          { vi: "Kém hiệu quả — quá rộng: “Khoa học khí hậu gồm những gì?” → AI phải nói rằng câu hỏi nằm ngoài nội dung trang, rồi gợi ý cách hỏi lại bám vào bài.", en: "Weak — too broad: “What is climate science about?” → the AI says the question exceeds the page's content and suggests a grounded rephrasing." },
        ],
        warning: {
          vi: "Chỉ chọn MỘT từ thì menu nổi không hiện — bôi đen ít nhất hai từ. Muốn hỏi về cả bài, bỏ chip ghim (dấu ×) trước khi gửi; câu trả lời khi đó dựa trên toàn trang đã được đọc.",
          en: "A single-word selection never shows the floating menu — select at least two words. To ask about the whole article, drop the pin (the × on the chip) before sending; the answer then draws on the entire read page.",
        },
      },
      {
        id: "multi-turn-example",
        heading: { vi: "Hội thoại nhiều lượt — ví dụ một phiên học", en: "Multi-turn chat — an example study session" },
        body: [
          {
            vi: "Ngữ cảnh giữ nguyên giữa các lượt trong cùng hội thoại — bạn viết tiếp tự nhiên mà không cần dán lại nội dung. Ví dụ một phiên ôn bài kinh tế vĩ mô:",
            en: "Context persists across turns in one conversation — continue naturally without re-pasting anything. Example session reviewing a macroeconomics article:",
          },
        ],
        steps: [
          { vi: "Lượt 1 — “Tóm tắt 3 luận điểm chính của bài.” → nhận danh sách có trích dẫn.", en: "Turn 1 — “Summarize the article's 3 main claims.” → a cited list." },
          { vi: "Lượt 2 — “Luận điểm thứ hai: tác giả dùng số liệu nào, từ nguồn nào?” → câu trả lời đi sâu đúng mục đó, vẫn nhớ hai lượt trước.", en: "Turn 2 — “For the second claim: what data and sources does the author use?” → a focused answer that still remembers the earlier turns." },
          { vi: "Lượt 3 — “Đặt 2 câu hỏi trắc nghiệm kiểm tra mình hiểu luận điểm đó chưa, chưa đưa đáp án vội.” → nhận đề luyện tập ngay trong panel.", en: "Turn 3 — “Quiz me with 2 multiple-choice questions on that claim, hold the answers.” → practice questions right in the panel." },
          { vi: "Muốn đổi chủ đề hẳn (sang bài khác trong cùng tab), bấm nút + để mở hội thoại mới — tránh trộn ngữ cảnh hai bài.", en: "To switch topics entirely (another article in the same tab), press + for a fresh conversation — never mix two articles' contexts." },
        ],
      },
      {
        id: "tab-context-rules",
        heading: { vi: "Luật ngữ cảnh theo tab — ví dụ thực tế", en: "Per-tab context rules — real examples" },
        body: [
          {
            vi: "Mỗi tab có ngữ cảnh riêng, không trộn lẫn. Ví dụ: tab A mở bài về protein, tab B mở bài về cardio — hỏi trong tab B sẽ KHÔNG thấy nội dung tab A, kể cả khi bạn vừa hỏi tab A ngay trước đó.",
            en: "Each tab owns its context; nothing crosses over. Example: tab A holds a nutrition article, tab B a cardio article — asking in tab B never sees tab A's content, even if you asked in tab A a second ago.",
          },
          {
            vi: "Khi URL trong tab thay đổi (bấm sang bài khác, hoặc trang reload), ngữ cảnh đọc cũ bị bỏ — panel tạo ngữ cảnh mới. Ví dụ: đang hỏi bài 1, bạn click link sang bài 2 trong cùng tab → câu hỏi kế tiếp cần bấm “Đọc nội dung trang này” trước để nạp bài 2, nếu không AI sẽ trả lời theo trang hiện tại và báo rõ nội dung đã đổi.",
            en: "When the tab's URL changes (navigating to another article, or a reload), the old reading context is dropped — the panel starts a new one. Example: mid-discussion of article 1, you click through to article 2 in the same tab → press “Đọc nội dung trang này” again before the next question, otherwise the AI answers from the current page and says the content changed.",
          },
        ],
      },
    ],
  },
  {
    id: "summary-translate",
    title: { vi: "Tóm tắt & Dịch (kèm ví dụ)", en: "Summarize & Translate (with examples)" },
    summary: {
      vi: "Tóm tắt cả bài hay từng đoạn chọn; dịch sang ngôn ngữ đích của bạn giữ nguyên thuật ngữ — kèm ví dụ đầu vào và đầu ra cho từng tác vụ.",
      en: "Summarize the whole page or a selection; translate into your target language keeping technical terms — with input/output examples for each task.",
    },
    keywords: [
      "tóm tắt", "tom tat", "summary", "dịch", "dich", "translate", "translation", "target language",
      "ngôn ngữ", "ngon ngu", "condense", "rut gon", "vi du", "example",
    ],
    version: DOCS_VERSION,
    sections: [
      {
        id: "summarize-whole-vs-selection",
        heading: { vi: "Tóm tắt — toàn bài hay đoạn chọn", en: "Summarize — whole page or selection" },
        body: [
          {
            vi: "Hai cách tóm tắt: (1) mở Side Panel → “Đọc nội dung trang này” → chọn tác vụ Tóm tắt dưới composer → Gửi — tóm tắt toàn bài; (2) bôi đen vài đoạn dày đặc → “Tóm tắt” trên menu nổi — chỉ tóm đúng đoạn chọn. Kết quả luôn giữ luận điểm của tác giả, có trích dẫn, không pha kiến thức ngoài.",
            en: "Two ways: (1) open the Side Panel → “Đọc nội dung trang này” → pick Summarize under the composer → Send — summarizes the whole page; (2) select a few dense paragraphs → “Tóm tắt” in the floating menu — condenses just the selection. Results keep the author's points, carry citations, and never mix in outside knowledge.",
          },
          {
            vi: "Ví dụ đầu vào — 3 đoạn (~600 từ) mô tả quy trình chế biến cà phê đặc sản: thu hoạch chọn lọc, sơ chế ướt 36 giờ, rang ở hai mức nhiệt. Ví dụ đầu ra: “Bài mô tả 3 giai đoạn: (1) thu hoạch chọn lọc quả chín đều [p-1]; (2) lên men ướt 36 giờ tạo hương axit sáng [p-2]; (3) rang thử hai profile nhiệt, profile chậm giữ được hương trái cây [p-3].”",
            en: "Input example — 3 paragraphs (~600 words) on specialty coffee processing: selective picking, 36-hour wet fermentation, two roast profiles. Output example: “The article covers 3 stages: (1) selective picking of evenly ripe cherries [p-1]; (2) 36-hour wet fermentation for bright acidity [p-2]; (3) two roast profiles tested — the slow profile preserving fruit notes [p-3].”",
          },
          {
            vi: "Mẹo: với bài dài, tóm tắt toàn bài trước để lấy khung, rồi bôi đen từng phần khó và tóm tắt riêng để đào sâu — hai lớp tóm tắt giúp bạn nắm cả tổng thể lẫn chi tiết.",
            en: "Tip: for long articles, summarize the whole page first for the skeleton, then select and summarize each hard section separately — two layers give you both the overview and the details.",
          },
        ],
      },
      {
        id: "translate-examples",
        heading: { vi: "Dịch — ví dụ giữ thuật ngữ", en: "Translate — a term-preserving example" },
        body: [
          {
            vi: "Ngôn ngữ đích theo setting (Cài đặt → AI → Ngôn ngữ dịch; mặc định tiếng Việt). Dịch được cả đoạn chọn lẫn toàn bài. AI giữ nguyên thuật ngữ chuyên môn khi phép dịch làm mất nghĩa, và ghi chú khi một từ gốc có nhiều cách hiểu.",
            en: "The target language follows your setting (Settings → AI → Target language; Vietnamese by default). Translate a selection or the whole page. Technical terms survive when a translation would lose meaning, and ambiguous source words get a note.",
          },
          {
            vi: "Ví dụ — câu gốc tiếng Anh trong bài y khoa: “The cohort exhibited attenuated cortisol reactivity.” Bản dịch: “Nhóm nghiên cứu thể hiện phản ứng cortisol suy giảm.” — kèm ghi chú: “attenuated dịch là ‘suy giảm’; trong ngữ cảnh sinh lý có thể hiểu là ‘yếu đi’, thuật ngữ cortisol giữ nguyên do là hormone.”",
            en: "Example — an English sentence from a medical article: “The cohort exhibited attenuated cortisol reactivity.” Translation: “Nhóm nghiên cứu thể hiện phản ứng cortisol suy giảm.” — with a note: “'attenuated' rendered as ‘suy giảm’; physiologically it can read as ‘weakened’; cortisol stays untranslated as a hormone name.”",
          },
        ],
        steps: [
          { vi: "Bôi đen câu/đoạn cần dịch → “Dịch” trên menu nổi → Gửi trong Side Panel.", en: "Select the sentence/passage → “Dịch” in the floating menu → Send in the Side Panel." },
          { vi: "Muốn dịch cả bài: bỏ chip ghim trước khi gửi, hoặc dùng tác vụ Dịch dưới composer sau khi “Đọc nội dung trang này”.", en: "For the whole article: drop the pin before sending, or use the Translate task under the composer after “Đọc nội dung trang này”." },
          { vi: "Đổi ngôn ngữ đích vĩnh viễn: Cài đặt → AI → Ngôn ngữ dịch — chọn trong số vi, en, ja, zh, ko, fr, de, es.", en: "Change the target language permanently: Settings → AI → Target language — vi, en, ja, zh, ko, fr, de, es." },
        ],
        image: {
          src: "/docs-img/summary-translate.png",
          alt: { vi: "Side Panel hiển thị câu trả lời Tóm tắt có trích dẫn và bản dịch giữ thuật ngữ", en: "Side Panel showing a cited Summarize answer and a term-preserving translation" },
          caption: {
            vi: "Trái: tóm tắt đoạn chọn với trích dẫn [p-2]. Phải: bản dịch giữ nguyên thuật ngữ chuyên môn.",
            en: "Left: a selection summary citing [p-2]. Right: a translation preserving technical terms.",
          },
        },
      },
    ],
  },
  {
    id: "highlights-notes",
    title: { vi: "Đánh dấu & ghi chú (kèm ví dụ)", en: "Highlights & notes (with examples)" },
    summary: {
      vi: "Lưu đoạn văn với ghi chú cá nhân, hệ màu theo chủ đề, đồng bộ qua tài khoản — kèm một quy trình học thực tế từ đầu đến cuối.",
      en: "Save passages with personal notes, color-code by theme, sync across devices — with a complete end-to-end study flow.",
    },
    keywords: [
      "đánh dấu", "danh dau", "highlight", "ghi chú", "ghi chu", "note", "màu", "mau", "color",
      "thư viện", "thu vien", "library", "sync", "đồng bộ", "dong bo", "study flow", "on thi", "ôn tập",
    ],
    version: DOCS_VERSION,
    sections: [
      {
        id: "create-a-highlight",
        heading: { vi: "Tạo ghi chú đánh dấu — từng bước", en: "Creating a highlight — step by step" },
        body: [
          {
            vi: "Đoạn chọn được tô màu lại ngay trên trang (Chrome hỗ trợ CSS Highlights) — khớp chính xác vị trí trong paragraph, không tô lan sang đoạn khác.",
            en: "The passage is re-highlighted on the page (Chrome with CSS Highlights support) — matching the exact position inside its paragraph, never bleeding into neighbors.",
          },
        ],
        steps: [
          { vi: "Bôi đen đoạn muốn lưu → bấm “Lưu đoạn” trên menu nổi.", en: "Select the passage → “Lưu đoạn” in the floating menu." },
          { vi: "Cửa sổ ghi chú mở: đoạn gốc đã nằm sẵn; gõ ghi chú của bạn vào ô trống.", en: "The note editor opens: the passage is pre-filled; type your note in the empty field." },
          { vi: "Chọn màu (vàng, xanh lá, xanh dương, đỏ, tím) → “Lưu ghi chú”.", en: "Pick a color (yellow, green, blue, red, purple) → “Lưu ghi chú”." },
          { vi: "Xem lại trên trang: đoạn được tô màu; di chuột vào để thấy ghi chú.", en: "Verify on the page: the passage is colored; hover to read the note." },
        ],
        image: {
          src: "/docs-img/note-editor.png",
          alt: { vi: "Cửa sổ lưu ghi chú với đoạn gốc, ô ghi chú và các nút chọn màu", en: "The note editor with the source passage, the note field and color swatches" },
          caption: {
            vi: "Cửa sổ ghi chú: đoạn gốc trên, ghi chú cá nhân dưới, chọn màu trước khi lưu.",
            en: "The note editor: source passage on top, your note below, color chosen before saving.",
          },
        },
      },
      {
        id: "note-crafting",
        heading: { vi: "Viết ghi chú hiệu quả — ví dụ tốt và xấu", en: "Writing useful notes — good vs. weak examples" },
        body: [
          {
            vi: "Ghi chú tốt là ghi chú bạn viết lại bằng từ ngữ của chính mình — buộc não xử lý nội dung, không chỉ chép. Ví dụ với đoạn gốc “Hội chứng metabolic là cụm gồm béo bụng, kháng insulin, tăng huyết áp và rối loạn lipid”:",
            en: "A good note restates the idea in your own words — forcing your brain to process it, not just copy. For the source passage “Metabolic syndrome is a cluster of abdominal obesity, insulin resistance, hypertension and dyslipidemia”:",
          },
        ],
        steps: [
          { vi: "Ghi chú tốt: “= 4 vấn đề đi cùng nhau: mỡ bụng + tế bào nghe insulin kém + cao huyết áp + mỡ máu rối. Nhớ: 4 con vịt bay cùng đàn, thiếu 1 là chưa đủ chẩn đoán.” — diễn đạt lại + mẹo nhớ.", en: "Good: “= 4 problems that travel together: belly fat + cells ignoring insulin + high BP + messed-up blood fats. Mnemonic: 4 ducks, one flock — missing one means no diagnosis.” — restated + a memory hook." },
          { vi: "Ghi chú kém: “Metabolic syndrome là cụm các yếu tố” — chỉ chép lại vài từ trong đoạn, đọc lại không nhớ thêm gì.", en: "Weak: “Metabolic syndrome is a cluster of factors” — just echoes the passage; re-reading adds nothing." },
        ],
      },
      {
        id: "color-system",
        heading: { vi: "Hệ màu theo chủ đề — ví dụ một quy trình", en: "A color system by theme — an example" },
        body: [
          {
            vi: "Gán nghĩa cho màu ngay từ đầu và giữ nhất quán trong mọi bài — khi quay lại sau 2 tuần, màu cho biết ngay đoạn đó thuộc loại gì. Ví dụ một hệ thống hay dùng:",
            en: "Assign meaning to each color up front and keep it consistent across articles — two weeks later the color still tells you what kind of passage it is. A proven scheme:",
          },
        ],
        steps: [
          { vi: "Vàng = định nghĩa/thuật ngữ cần thuộc.", en: "Yellow = definitions/terms to memorize." },
          { vi: "Xanh lá = bằng chứng, số liệu, ví dụ minh họa.", en: "Green = evidence, data, worked examples." },
          { vi: "Xanh dương = ý chính của tác giả / luận điểm.", en: "Blue = the author's key claims." },
          { vi: "Đỏ = chỗ mình chưa hiểu, cần hỏi AI hoặc đọc lại.", en: "Red = what I don't understand yet — ask the AI or re-read." },
          { vi: "Tím = ý tưởng liên kết sang tài liệu/experience khác của riêng tôi.", en: "Purple = my own connections to other material or experiences." },
        ],
      },
      {
        id: "library-and-sync",
        heading: { vi: "Thư viện & đồng bộ — ôn tập từ ghi chú", en: "The library & sync — studying from notes" },
        body: [
          {
            vi: "Mọi ghi chú đồng bộ qua tài khoản: tạo trên laptop, mở trên điện thoại qua trang “Đánh dấu” của portal. Trong thư viện, lọc theo trang hiện tại để chỉ xem ghi chú của bài đang học; sửa nội dung, đổi màu hoặc xóa ngay tại chỗ.",
            en: "Every note syncs through your account: created on the laptop, readable on the phone via the portal's “Đánh dấu” page. In the library, filter by current page to see just that article's notes; edit, recolor or delete in place.",
          },
          {
            vi: "Ví dụ ôn tập: cuối tuần mở thư viện → lọc các ghi chú màu vàng (định nghĩa) của tuần → tự kiểm tra: đọc ghi chú, thử diễn đạt lại định nghĩa, mở link trang gốc nếu quên. Nếu bài gốc đã đổi nội dung, ghi chú vẫn còn trong thư viện — chỉ hiệu ứng tô màu trên trang mất đi.",
            en: "Example review: on the weekend open the library → filter the week's yellow notes (definitions) → self-test: read each note, restate the definition, open the source link when stuck. If the source article changed, notes stay in the library — only the on-page highlight effect is lost.",
          },
        ],
        image: {
          src: "/docs-img/highlights-library.png",
          alt: { vi: "Trang Đánh dấu của portal với danh sách ghi chú, bộ lọc trang và các màu", en: "The portal's Highlights page with the note list, page filter and colors" },
          caption: {
            vi: "Thư viện ghi chú trên portal: tìm kiếm, lọc theo trang, sửa và đổi màu tại chỗ.",
            en: "The portal's note library: search, filter by page, edit and recolor in place.",
          },
        },
      },
    ],
  },
  {
    id: "quiz-progress",
    title: { vi: "Quiz hiểu bài & tiến độ (kèm ví dụ)", en: "Comprehension quizzes & progress (with examples)" },
    summary: {
      vi: "Ba cách tạo quiz, ví dụ đầy đủ một câu hỏi từ đề tới giải thích có trích dẫn, và cách điểm số vẽ vào thống kê tiến độ.",
      en: "Three ways to generate a quiz, a full example question from prompt to cited explanation, and how scores flow into progress stats.",
    },
    keywords: [
      "quiz", "trắc nghiệm", "trac nghiem", "kiểm tra", "kiem tra", "hiểu bài", "hieu bai", "comprehension",
      "điểm", "diem", "score", "tiến độ", "tien do", "progress", "giải thích", "giai thich", "câu hỏi", "cau hoi",
    ],
    version: DOCS_VERSION,
    sections: [
      {
        id: "quiz-generate",
        heading: { vi: "Ba cách tạo quiz", en: "Three ways to generate a quiz" },
        body: [
          {
            vi: "Quiz luôn được tạo chỉ từ nội dung trang đang đọc — AI không thêm kiến thức ngoài, và mỗi câu có giải thích trích dẫn đoạn nguồn. Bài đủ điều kiện khi trang có ít nhất 20 từ nội dung đọc được.",
            en: "Quizzes are generated strictly from the page you are reading — the AI adds nothing external, and every explanation cites its source paragraph. A page qualifies once it has at least 20 words of readable content.",
          },
        ],
        steps: [
          { vi: "Cách 1 — Side Panel: mở tab Quiz → “Tạo quiz từ bài đang đọc”. Mỗi lần bấm là một lần gọi AI mới.", en: "Way 1 — Side Panel: open the Quiz tab → “Tạo quiz từ bài đang đọc”. Every click is a fresh AI call." },
          { vi: "Cách 2 — menu nổi: bôi đen phần muốn kiểm tra → nút Quiz → quiz chỉ bao quanh đoạn đó.", en: "Way 2 — floating menu: select the part to test → the Quiz button → the quiz covers just that passage." },
          { vi: "Cách 3 — tự động: bật “Tự tạo quiz khi đọc” trong Cài đặt (mặc định tắt) để quiz tự xuất hiện sau khi bạn đọc 200–300 từ đầu bài; hoặc dùng chip gợi ý cuối bài (xem trang Gợi ý chủ động).", en: "Way 3 — automatic: enable “Tự tạo quiz khi đọc” in Settings (off by default) to get a quiz after you read the first 200–300 words; or use the end-of-article prompt chip (see the Proactive hints page)." },
        ],
        image: {
          src: "/docs-img/quiz-card.png",
          alt: { vi: "Card quiz trong Side Panel với câu hỏi trắc nghiệm và các lựa chọn", en: "The quiz card in the Side Panel with a multiple-choice question and options" },
          caption: {
            vi: "Card quiz: chọn đủ đáp án cho mọi câu thì nút Nộp mới mở.",
            en: "The quiz card: the Submit button unlocks only when every question is answered.",
          },
        },
      },
      {
        id: "example-question",
        heading: { vi: "Ví dụ đầy đủ một câu hỏi", en: "A complete example question" },
        body: [
          {
            vi: "Ví dụ tạo quiz từ một bài về giấc ngủ — đây là toàn bộ vòng đời một câu, từ đề tới giải thích:",
            en: "Example generated from a sleep article — the full lifecycle of one question, from prompt to explanation:",
          },
        ],
        steps: [
          { vi: "Câu hỏi: “Theo bài viết, cơ chế nào giải thích vì sao thiếu ngủ làm giảm hình thành ký ức dài hạn?” — A. Giảm sản sinh hormone tăng trưởng; B. Suy yếu bước củng cố ký ức trong giai đoạn ngủ sâu; C. Tăng cortisol gây mất tế bào hải mã; D. Thiếu giấc mơ làm rối trí nhớ ngắn hạn.", en: "Question: “According to the article, which mechanism explains why sleep deprivation impairs long-term memory formation?” — A. Reduced growth-hormone output; B. A weakened consolidation step during deep sleep; C. Cortisol spikes killing hippocampal cells; D. Dreamlessness scrambling short-term memory." },
          { vi: "Chọn B → nộp bài → đúng. Giải thích hiện kèm [p-7]: “Bài nêu ở đoạn 7 rằng giai đoạn ngủ sâu là lúc não ‘phát lại’ ký ức trong ngày để chuyển vào lưu trữ dài hạn; thiếu ngủ sâu thì bước này bị bỏ.” — mọi chi tiết trong giải thích đều bám đúng đoạn 7, không thêm sách vở ngoài.", en: "Pick B → submit → correct. The explanation cites [p-7]: “Paragraph 7 states deep sleep is when the brain ‘replays’ the day's memories into long-term storage; without it the step is skipped.” — everything in the explanation stays anchored to paragraph 7, no outside textbook material." },
          { vi: "Mở đối chiếu: quay lại bài, đoạn 7 được đánh dấu để bạn đọc lại ngay ngữ cảnh gốc.", en: "Verify: back on the article, paragraph 7 is marked so you can re-read the original context immediately." },
        ],
        warning: {
          vi: "Mỗi quiz chỉ nộp MỘT lần — xem đáp án là kết thúc. Muốn luyện lại, tạo quiz mới (một lần gọi AI mới, câu hỏi có thể khác).",
          en: "Each quiz allows exactly ONE submission — revealing answers ends it. To practice again, generate a fresh quiz (a new AI call; questions may differ).",
        },
      },
      {
        id: "scores-and-progress",
        heading: { vi: "Điểm số & thống kê tiến độ", en: "Scores & progress statistics" },
        body: [
          {
            vi: "Sau khi nộp: số câu đúng, từng đáp án và giải thích lưu vào lịch sử (trừ khi đang bật Chế độ riêng tư — xem cảnh báo). Tab Tiến độ trong Side Panel vẽ biểu đồ điểm theo ngày với ba cửa sổ 7/30/90 ngày, kèm nguồn đọc nào tạo ra quiz nào.",
            en: "After submitting: your score, every answer and explanation are stored in history (unless Privacy Mode is on — see the warning). The Progress tab in the Side Panel plots daily scores over 7/30/90-day windows, with the reading source behind each quiz.",
          },
          {
            vi: "Ví dụ dùng thống kê: sau 2 tuần bạn thấy điểm quiz về bài kinh tế luôn dưới 60% nhưng bài công nghệ đạt trên 90% → học lại phần yếu: tóm tắt từng đoạn bài kinh tế, bôi đen đỏ những chỗ chưa hiểu, hỏi AI, rồi tạo quiz riêng cho các đoạn đó.",
            en: "Example use: after two weeks you see economics quizzes consistently under 60% while tech quizzes score above 90% → target the weak spot: summarize each economics paragraph, mark red what you don't get, ask the AI, then generate quizzes for just those passages.",
          },
        ],
        image: {
          src: "/docs-img/quiz-progress.png",
          alt: { vi: "Tab Tiến độ với biểu đồ điểm quiz theo ngày và nguồn đọc", en: "The Progress tab with daily quiz scores and reading sources" },
          caption: {
            vi: "Biểu đồ tiến độ: điểm theo ngày, lọc 7/30/90 ngày, nguồn đọc tạo ra từng quiz.",
            en: "The progress chart: daily scores, 7/30/90-day filters, and the source behind each quiz.",
          },
        },
        warning: {
          vi: "Quiz tạo trong Chế độ riêng tư chỉ tồn tại 30 phút, không lưu lịch sử và không góp vào thống kê tiến độ.",
          en: "Quizzes created in Privacy Mode live only 30 minutes, never enter history, and never feed progress statistics.",
        },
      },
    ],
  },
  {
    id: "proactive-hints",
    title: { vi: "Gợi ý chủ động (kèm ví dụ)", en: "Proactive hints (with examples)" },
    summary: {
      vi: "Hai chip gợi ý trong khi đọc — phát hiện đoạn khó (dwell) và chip kiểm tra hiểu bài cuối bài — cách chúng hoạt động, ví dụ, và mọi cách tắt.",
      en: "The two in-reading chips — difficulty detection (dwell) and the end-of-article comprehension prompt — how they work, worked examples, and every way to turn them off.",
    },
    keywords: [
      "gợi ý", "goi y", "hint", "chip", "dwell", "chủ động", "chu dong", "proactive", "cuối bài", "cuoi bai",
      "kiểm tra hiểu bài", "quiz prompt", "tắt gợi ý", "tat goi y", "độ nhạy", "do nhay", "sensitivity",
    ],
    version: DOCS_VERSION,
    sections: [
      {
        id: "dwell-chip",
        heading: { vi: "Chip phát hiện đoạn khó (dwell)", en: "The difficulty-detection chip (dwell)" },
        body: [
          {
            vi: "Khi bạn dừng đọc lâu ở một đoạn (không cuộn, không gõ), ReadHead đo thời gian dừng cục bộ trên máy và so với ngưỡng “Độ nhạy gợi ý” trong Cài đặt: Thấp 45 giây, Trung bình 25 giây (mặc định), Cao 15 giây. Vượt ngưỡng → chip nhỏ xuất hiện góc dưới phải.",
            en: "When you stall on a paragraph (no scrolling, no typing), ReadHead measures the dwell time locally and compares it with your “Assistance sensitivity” setting: Low 45s, Medium 25s (default), High 15s. Past the threshold a small chip appears bottom-right.",
          },
          {
            vi: "Ví dụ: bạn đọc một đoạn về đạo hàm ngập trong ký hiệu toán, dừng đúng 26 giây với ngưỡng Trung bình → chip hiện “Đoạn này khó? Giải thích giúp bạn” → bấm chip → đoạn được ghim vào Side Panel, sẵn sàng bấm Gửi. Không bấm gì → chip tự ẩn, và sẽ không hỏi lại đoạn đó nữa.",
            en: "Example: you hit a derivatives paragraph full of symbols and stall 26 seconds on Medium sensitivity → a chip offers “Đoạn này khó? Giải thích giúp bạn” → click it → the passage is pinned into the Side Panel, ready for Send. Ignore it → the chip hides itself and never re-asks about that paragraph.",
          },
          {
            vi: "Giới hạn chống phiền: tối đa 2 chip mỗi ngày mỗi tên miền, có khoảng nghỉ giữa các lần, tự dừng khi tab ẩn hoặc trang nằm trong danh sách chặn.",
            en: "Anti-nuisance limits: at most 2 chips per day per domain, spaced between appearances, stopping when the tab is hidden or the site is blacklisted.",
          },
        ],
        image: {
          src: "/docs-img/dwell-chip.png",
          alt: { vi: "Chip gợi ý dwell ở góc dưới phải trang với nút Giải thích và nút ×", en: "The dwell hint chip bottom-right with its Explain button and ×" },
          caption: {
            vi: "Chip dwell: xuất hiện khi bạn dừng đọc quá ngưỡng; × để bỏ qua.",
            en: "The dwell chip: appears once you stall past the threshold; × dismisses.",
          },
        },
      },
      {
        id: "quiz-end-chip",
        heading: { vi: "Chip cuối bài — “Bạn đã đọc gần hết bài”", en: "The end-of-article chip — “You are near the end”" },
        body: [
          {
            vi: "Khi bạn cuộn tới 92% một bài dài (từ 300 từ trở lên), chip góc dưới trái hỏi: “Bạn đã đọc gần hết bài — kiểm tra mức độ hiểu bài?” với nút “Kiểm tra”. Đây là cách chủ động để tạo quiz đúng lúc bạn vừa hoàn thành bài — thông tin còn mới nhất trong đầu.",
            en: "When you scroll past 92% of a long article (300+ words), a chip bottom-left asks: “Bạn đã đọc gần hết bài — kiểm tra mức độ hiểu bài?” with a “Kiểm tra” button. It offers a quiz at the exact moment you finish — while the material is freshest.",
          },
          {
            vi: "Ví dụ luồng đầy đủ: đọc một bài dài về đầu tư → tới cuối bài chip hiện ra → bấm “Kiểm tra” → quiz 4 câu được tạo từ chính bài đó, quiz hiện trong Side Panel (và cả bubble nếu bạn dùng) → nộp bài đạt 3/4 → câu sai có giải thích [p-12] dẫn về đoạn nói về rủi ro tập trung → đọc lại đoạn đó → chip không bao giờ hỏi lại bài này nữa (một lần mỗi bài).",
            en: "Example full loop: read a long investing article → near the end the chip appears → “Kiểm tra” → a 4-question quiz generated from that very article, shown in the Side Panel (and the bubble if you use it) → submit, scoring 3/4 → the wrong one explains itself with [p-12] pointing at the concentration-risk paragraph → re-read it → the chip never returns for this article (one prompt per article).",
          },
        ],
        steps: [
          { vi: "Nút “Kiểm tra” — tạo quiz ngay (một lần gọi AI, dùng chung cho cả panel và bubble).", en: "“Kiểm tra” — generates the quiz at once (a single AI call shared by panel and bubble)." },
          { vi: "Nút × trên chip — tắt cho bài này; không hiện lại kể cả khi cuộn lên xuống.", en: "The chip's × — dismisses it for this article; scrolling more never brings it back." },
          { vi: "Phím Esc — tắt chip tương tự nút ×.", en: "The Esc key — dismisses just like ×." },
        ],
        image: {
          src: "/docs-img/quiz-end-chip.png",
          alt: { vi: "Chip gợi ý cuối bài ở góc dưới trái với nhãn và hai nút", en: "The end-of-article chip bottom-left with its label and two buttons" },
          caption: {
            vi: "Chip cuối bài: nhãn tiếng Việt, nút “Kiểm tra” tạo quiz, nút × tắt cho bài này.",
            en: "The end-of-article chip: Vietnamese label, “Kiểm tra” generates the quiz, × dismisses for this article.",
          },
        },
      },
      {
        id: "proactive-controls",
        heading: { vi: "Mọi cách kiểm soát gợi ý", en: "Every way to control the hints" },
        body: [
          {
            vi: "Cả hai chip đều là “gợi ý chủ động” — bị kiểm soát bởi các công tắc trong Cài đặt (trang web portal → Cài đặt người dùng). Thay đổi có hiệu lực ngay: chip đang hiện biến mất lập tức, không cần tải lại trang.",
            en: "Both chips are “proactive hints” — governed by switches in Settings (web portal → Cài đặt người dùng). Changes apply instantly: a visible chip vanishes at once, no reload needed.",
          },
        ],
        steps: [
          { vi: "Tắt riêng chip cuối bài: Cài đặt → Hỗ trợ chủ động & theo dõi đọc → tắt “Gợi ý kiểm tra hiểu bài cuối bài”. Chip dwell và các gợi ý khác vẫn hoạt động bình thường.", en: "Turn off just the end-of-article chip: Settings → Proactive assistance & reading tracking → disable “Gợi ý kiểm tra hiểu bài cuối bài”. The dwell chip and other hints keep working." },
          { vi: "Tắt mọi gợi ý chủ động: tắt công tắc mẹ “Gợi ý chủ động” — toàn bộ chip (dwell lẫn cuối bài) dừng theo; hàng “Gợi ý kiểm tra hiểu bài cuối bài” chuyển thành xám vì không còn nghĩa.", en: "Silence all proactive hints: switch off the “Gợi ý chủ động” master — every chip (dwell and end-of-article) stops; the end-of-article row grays out as it no longer applies." },
          { vi: "Giảm tần suất: kéo “Độ nhạy gợi ý” về Thấp (45 giây) — chip dwell chỉ hiện khi bạn thực sự kẹt lâu.", en: "Dial the frequency down: set “Độ nhạy gợi ý” to Low (45s) — the dwell chip only appears when you are truly stuck." },
          { vi: "Chặn theo trang: thêm tên miền vào “Danh sách miền chặn” (Cài đặt → Riêng tư) — không chip nào, không ghi chú đánh dấu, không ghi lịch sử trên trang đó.", en: "Block per-site: add the hostname to “Danh sách miền chặn” (Settings → Privacy) — no chips, no highlights, no reading history on that site." },
        ],
        image: {
          src: "/docs-img/settings-proactive.png",
          alt: { vi: "Section Hỗ trợ chủ động trong trang Cài đặt với các công tắc", en: "The Proactive assistance section in Settings with its switches" },
          caption: {
            vi: "Cài đặt gợi ý chủ động: công tắc mẹ “Gợi ý chủ động”, hàng con “Gợi ý kiểm tra hiểu bài cuối bài”, “Độ nhạy gợi ý”.",
            en: "Proactive settings: the “Gợi ý chủ động” master, the “Gợi ý kiểm tra hiểu bài cuối bài” sub-row, and “Độ nhạy gợi ý”.",
          },
        },
      },
      {
        id: "privacy-boundaries",
        heading: { vi: "Ranh giới riêng tư của gợi ý", en: "The hints' privacy boundaries" },
        body: [
          {
            vi: "Việc ĐO thời gian đọc chạy hoàn toàn cục bộ — không có dữ liệu nào rời máy. Chỉ khi BẠN bấm chip, đoạn văn liên quan mới được gửi tới nhà cung cấp AI để tạo gợi ý/quiz. Chưa từng bấm chip = chưa từng gửi gì.",
            en: "The dwell MEASUREMENT is fully local — nothing leaves your machine. Only when YOU click a chip is the relevant paragraph sent to the AI provider to build the hint/quiz. Never clicked = never sent.",
          },
          {
            vi: "Chế độ riêng tư: mọi chip tự tắt (không đo, không hiện). Tắt “Theo dõi thời gian đọc (dwell)” chỉ ngừng ĐO — chip cuối bài vẫn hoạt động vì nó chỉ dựa vào vị trí cuộn.",
            en: "Privacy Mode: every chip switches off (no measuring, no showing). Turning off “Theo dõi thời gian đọc (dwell)” only stops the MEASUREMENT — the end-of-article chip still works since it relies on scroll position alone.",
          },
        ],
        warning: {
          vi: "Nếu bạn ngại nội dung trang gửi tới AI, không bấm chip — hoặc bật Chế độ riêng tư để mọi gợi ý im hẳn.",
          en: "If sending page content to the AI bothers you, don't click the chips — or enable Privacy Mode to silence every hint.",
        },
      },
    ],
  },
];
