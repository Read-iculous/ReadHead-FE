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
];
