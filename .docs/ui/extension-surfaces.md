# Extension Surfaces Specification — ReadHead-FE (Spec v2, 2026-12-07)

> **REWRITTEN theo [FE Spec v2](fe-spec-v2.md)** do owner phê duyệt. Cấu trúc cũ (Side Panel 4 tab Đọc/Thư viện/Quiz/Tiến độ, Options 5 tab, Popup 4 toggles) **bị thay thế hoàn toàn**. Bản này là nguồn chuẩn cho bề mặt extension.
>
> **Logic nền giữ nguyên** từ các tài liệu: mã lỗi + handling (`../api/backend-contract.md` §3), SSE contract (`../api/sse-streaming.md`), auth (`../technical/auth-flow.md`), state (`../technical/state-management.md`), gaze (`../features/gaze-adaptive-assistance.md`).
>
> **Lưu ý BE hiện tại:** backend local đang chạy **X-User-ID mode** (`DEV_USER_ID_AUTH_ENABLED=true` — không login/Bearer/OAuth, 49 API theo BE-35). Spec này nhắm tới **JWT mode (58 API, BE-35 — contracts sync `0de3e85`)** gồm OAuth Google/GitHub; khi triển khai phải bật JWT mode hoặc spec phải thích ứng dev mode. Xem `../api/extension-backend-contract.md` §header.

## 1. Tổng quan bề mặt extension (Spec v2)

```
┌──────────────────────────────────────────────────────────────────────────────┐
│ 1. ACTION POPUP (click icon toolbar)          — ĐƠN GIẢN HÓA                  │
│    - Master switch: Bật/Tắt extension (device-local)                          │
│    - Nút "Đi tới trang chủ" (mở Web Portal trên tab mới)                      │
├──────────────────────────────────────────────────────────────────────────────┤
│ 2. IN-PAGE CONTENT SCRIPT (trang web đang đọc)                                │
│    - TẮT extension → KHÔNG hiển thị bất cứ gì                                 │
│    - Floating action bubble (bôi đen): 5 action                               │
│    - Highlight popover (edit màu/note/xóa)                                    │
│    - Hint chips tự hiện (dwell + gaze, 1 hàng đợi)                            │
│    - TOAST kết quả nút nhanh — render 1 lần trên trang                        │
│    - CHAT SURFACE 2 chế độ: Bong bóng chat (đè nội dung) / Side panel         │
│      (web render nhỏ lại) — cả hai thu nhỏ được                               │
├──────────────────────────────────────────────────────────────────────────────┤
│ 3. ONBOARDING WIZARD (chạy 1 lần sau cài đặt, trên popup/in-page)              │
│    - Auth → BYOK (bắt buộc) → Default provider → Optional → Done              │
├──────────────────────────────────────────────────────────────────────────────┤
│ 4. PDF EXTRACTION PATH (context menu → pdfjs trong extension page)            │
└──────────────────────────────────────────────────────────────────────────────┘
```

> **Quyền hạn extension thay đổi lớn so với docs cũ:** mọi quản lý (settings, BYOK, highlights, conversations, quiz history, account, admin) nằm ở **Web Portal** (`ui/web-dashboard.md` Spec v2 — Trang cá nhân 7 sub-page + Admin). Extension chỉ còn: bật/tắt, hỏi đáp in-page, quiz nhanh, highlight tạo mới, hint chips, onboarding. **Options page đầy đủ KHÔNG còn tồn tại** — nút "Settings" trong extension deep-link sang Web Portal `/settings`.

---

## 2. Action Popup (ĐƠN GIẢN HÓA)

Popup chỉ có 2 thành phần (quyết định owner 2026-12-07 — bỏ 4 master toggles, sync status, usage badge của thiết kế cũ):

| Thành phần | Hành vi |
|---|---|
| **Master switch Bật/Tắt extension** | Device-local (`chrome.storage.local`, không sync). TẮT → toàn bộ in-page surfaces tháo gỡ (bubble, chips, popover, toast, chat surface), hủy AI request đang chạy không replay, typography host phục hồi nguyên trạng. BẬT → surfaces gắn lại theo trạng thái tab hiện tại |
| **Nút "Đi tới trang chủ"** | Mở Web Portal (trang chủ/hướng dẫn) trong tab mới. URL lấy từ config build (`VITE_WEB_PORTAL_URL`) |

Trạng thái loading/hydration: popup render skeleton ngắn trong khi đọc local state; không gọi network nào bắt buộc trước khi tương tác được (khác popup cũ). Nếu cần hiển thị trạng thái backend (ví dụ health), hiển thị dạng badge phụ, fail im lặng.

---

## 3. In-Page Content Script

### 3.1 Domain gate & lifecycle (giữ nguyên logic nền)
- Gate đánh giá **origin của từng frame** (không chỉ top page) trước blacklist; blacklist match → mọi surface ẩn, chat surface về trạng thái blocked *"ReadHead is disabled on this domain (Privacy Blacklist)"* (`400 DOMAIN_BLOCKED_BY_PRIVACY` semantics — không có inline override).
- Thêm domain vào blacklist → chip/bubble/popover trên tab đang mở biến mất **ngay lập tức** (re-evaluate không chờ navigation).
- SPA navigation đổi URL → dismiss bubble/toast đang mở, invalidate extraction/context (`reading_session_id` mới — xem §4.1).
- `Extension context invalidated` (extension update) → banner *"ReadHead was updated — reload this page"* (FE-06).
- Shadow DOM (`mode: closed`) cho mọi UI; không sửa DOM host ngoài `<mark>` highlight đã confirm.

### 3.2 Floating Action Bubble (bôi đen)
Giữ nguyên spec cũ (`git history` của file này): đúng **5 action** — `Explain`, `Summarize`, `Translate` (theo `target_language` setting), `Ask AI`, `Highlight` (tạo ngay qua `POST /reading/highlights`, không dispatch). `simplify` KHÔNG có trên bubble (chỉ qua dwell chip). Các edge case giữ nguyên: selection >10.000 byte → truncate + warning chip; bỏ qua selection trong input/textarea/contenteditable; iframe same-process hoạt động, cross-origin qua background origin gate; PDF viewer không hỗ trợ (dùng PDF path §6); double-click 1 từ không mở bubble; SPA đổi URL dismiss bubble.

### 3.3 Toast render — kết quả nút nhanh hiển thị trực tiếp trên trang *(MỚI)*
- **Hành vi:** bấm `Explain`/`Summarize`/`Translate` → kết quả **render dạng toast trong trang** (Shadow DOM, góc màn hình, có progress khi đang stream), **chỉ hiển thị 1 lần duy nhất**. Toast có: nút đóng, nút **"Xem trong hội thoại"** (mở chat surface đúng session), feedback thumbs (cùng rules §4.4).
- **Lưu vết:** toast KHÔNG phải nơi lưu trữ — kết quả luôn được ghi vào **session chat của trang** (như một turn hội thoại bình thường, do `/ai/stream` trả về). Đóng toast không mất dữ liệu; muốn xem lại → mở chat surface.
- **`Ask AI`:** KHÔNG toast — mở chat surface với text bôi đen làm context (cần composer để user gõ câu hỏi).
- **Toast stack:** tối đa 1 toast hiển thị cùng lúc; toast mới thay toast cũ; toast tự ẩn sau khi user scroll-away hoặc đóng. Stream đang chạy không bị hủy khi toast đóng (turn vẫn chạy vào session chat, tương tự background-tab rule).
- Message schema bubble → surface giữ nguyên docs cũ (`READHEAD_ACTION` + `tabId`, dispatch trực tiếp từ content script, panel lọc theo tabId).

### 3.4 Highlight Popover
Giữ nguyên spec cũ toàn bộ: gắn vào `<mark>` sau khi server confirm (201); edit `PATCH /reading/highlights/{id}` optimistic + `409 SYNC_CONFLICT` → conflict modal; stale anchor → trạng thái "highlight no longer on page" (muted, edit/delete only); overlap merge không malform DOM; giới hạn 200 highlight/trang (`422` trên bài thứ 201, counter warning khi gần giới hạn); Privacy Mode label; offline → toast, KHÔNG queue outbox (`ADR-07`), không để `<mark>` ma.

### 3.5 Hint chips tự hiện (dwell + gaze — 1 hàng đợi chung)
- **Dwell chip** (Feature G): đọc lâu bất thường → `POST /ai/proactive-suggest` → chip "Simplify this passage" (`simplify`). Backend sensitivity 45/25/15s theo low/medium/high; client giữ inactivity guard + cooldown 90s/đoạn; tối đa 3 gợi ý/bài/phiên. Insight chip (`suggested_action: "quiz"`) chỉ khi `personalization_consent` ON, cap 2/domain/24h — FE chỉ render + dismiss (gọi `POST /ai/proactive/dismiss` 1 lần, lỗi bỏ qua im lặng).
- **Gaze chip** (Feature — `../features/gaze-adaptive-assistance.md`): ONNX local phát hiện đoạn khó (dwell rate, regression, fixation density) → chip "Giải thích đoạn này đơn giản hơn?". Frame camera KHÔNG RỜI máy (P-01); **tự hiện chip nhưng người dùng BẤM mới gọi AI (P-04)**. Privacy Mode/domain blacklist → engine pause ngay, buffer xóa.
- **1 hàng đợi chung:** không bao giờ 2 chip cùng lúc; gaze chip ưu tiên cao hơn dwell chip (tín hiệu mạnh hơn). Bấm chip → preflight sensitive → `/ai/stream` → kết quả render **toast** (§3.3) + lưu vào session chat.
- Bật/tắt cả 2 nguồn: Web Portal → Setting người dùng (5c — dwell toggle + ngưỡng; gaze toggle + độ nhạy + calibration).

### 3.6 Chat surface — 2 chế độ trình bày *(MỚI — thay kiến trúc Side Panel duy nhất)*
Cùng một bộ component chat, hai cách gắn vào trang, chọn bằng setting **"Kiểu trình bày"** (Web Portal 5c):

| | **Bong bóng chat** (mặc định?) | **Side panel** |
|---|---|---|
| Vị trí | Overlay nổi trên trang (Shadow DOM, góc phải/dưới) | `chrome.sidePanel` — web render nhỏ lại, KHÔNG đè nội dung |
| Đè nội dung? | **Có** (floating trên text) | Không |
| Thu nhỏ | Có — thu thành icon tròn; mở lại trạng thái cũ | Có — collapse thành dải mỏng cạnh màn hình |
| Nền tảng render | **Iframe `chrome-extension://`** (web_accessible_resources) — iframe là extension context đầy đủ (được giữ token, fetch SSE), cô lập style/JS với trang host | Side Panel API chuẩn |
| Chat composer | Đầy đủ như §4 | Đầy đủ như §4 |

Rules chung: cả hai giữ stream của tab nguồn khi user chuyển tab (ADR-15); header hiển thị domain badge + model selector; cả hai **thu nhỏ được** và nhớ trạng thái; `Ctrl+Shift+Y` mở side panel (manifest `commands`), context menu "Open ReadHead Side Panel" giữ nguyên; chế độ bong bóng KHÔNG chạy trong PDF viewer/iframe cross-origin (dùng side panel hoặc PDF path). **Sync setting:** field "Kiểu trình bày" **Live since BE-36** (`presentation_mode`: `"bubble"` default / `"side_panel"`) — sync qua `/users/me/settings` + `/sync`, không còn device-local; mặc định lần đầu vẫn là **bong bóng chat** (quyết định owner).

---

## 4. Session chat & hỏi đáp

### 4.1 Session per URL — kiểu Google history *(MỚI — semantic chính)*
- **Tạo:** vào một trang web (URL) lần đầu → extension tạo `reading_session_id` mới cho tab/ngữ cảnh đó. Vào lại **đúng URL đó** (thoát tab, đóng trình duyệt, mở lại ngày khác) → hệ thống tìm conversation gắn với URL đó và **rebind** để quay lại đúng session cũ.
- **Cơ chế rebind (khớp BE — `POST /ai/conversations/{id}/bind`):** extension tra cứu local index (conversation ↔ `page_url` đã lưu) → nếu có conversation cũ cho URL này, gọi bind với `{reading_session_id (mới), page_url}` → thành công thì tải messages, tiếp tục hội thoại. `400 TAB_CONTEXT_MISMATCH` (URL khác) → đề nghị "Start new conversation", không force. `409 CONVERSATION_BUSY` (đang stream ở tab khác) → modal chờ. `503 SERVICE_DEGRADED` → banner retry thủ công. Không có conversation cũ → session mới, không bind.
- **Độc lập theo ngữ cảnh:** 2 tab cùng URL = 2 ngữ cảnh đọc độc lập (BE rule) — mỗi tab session riêng, không merge. **Định danh theo URL cuối cùng** của trang (URL SPA đổi → coi như trang mới, session mới; conversation cũ vẫn tra cứu được theo URL cũ từ Quản lý Conversations trên web).
- **Danh sách session không nằm trong extension** — quản lý toàn bộ ở Web Portal 5f (Quản lý Conversations). Extension chỉ: session hiện tại của tab + tra cứu rebind theo URL.

### 4.2 Context hỏi đáp
- **Hỏi thường (không bôi đen):** extension tự extract nội dung trang (`page_content`, ≤100 KB — truncate client-side trước khi gửi, `422` nếu vượt) làm context; `user_prompt` là câu hỏi; `selected_text` rỗng.
- **Bôi đen rồi hỏi (Ask AI):** `selected_text` (≤10.000 byte) là context ưu tiên; có thể kèm `page_content` rút gọn. Bubble `Explain`/`Summarize`/`Translate` cũng gửi selection làm source — **không có enum `selection`**: phân biệt qua `selected_text`, `content_type` luôn `html_article` cho web.
- **Translate:** luôn dùng `target_language` từ settings (đổi ở Web Portal 5c); response kèm giải thích ngữ nghĩa theo thiết kế product.
- **Preflight:** `POST /ai/check-sensitive` CHỐT HẠN trên mọi text sắp gửi (source + selection + prompt + ephemeral history; >150.000 ký tự thì chia phần tổng hợp). Lỗi scan/network → **fail closed**, giữ draft. `SENSITIVE_DATA_DETECTED` → modal override (Edit & Remove / Override & Send 1 request / Cancel); blacklist domain KHÔNG override được.
- **Quiz gen từ selection:** `POST /quiz/generate` nhận `page_text` — với quiz-từ-bôi-đen, FE gửi **text của đoạn bôi đen** làm `page_text` (lưu ý BE yêu cầu ≥20 từ; đoạn ngắn hơn → disable nút + hint *"Đoạn quá ngắn để tạo quiz"*).

### 4.3 Message feed & streaming
Giữ nguyên logic nền: SSE qua fetch POST (không EventSource), incremental TextDecoder, heartbeat 8s, watchdog 30s zero-byte → interrupted badge + Retry (không auto-reconnect); `start`/`token`/`citation`/`done`/`error` handling; đổi tab không hủy stream tab cũ + badge "streaming in background tab"; `finish_reason: "length"` đánh dấu truncated; `PERSISTENCE_FAILED` → label "Chưa lưu" + Copy; citation pills (bấm cuộn trang gốc tới đoạn — KHÔNG map `p-N` thẳng vào `<p>` thứ N, đối chiếu snapshot + `text_snippet`, không chắc chắn thì vô hiệu nút nhảy); KaTeX render (trust=false).

**Composer & Retry (sửa G1/L9, 2026-12-16):** ô nhập xoá câu đã gửi ngay khi nhận event `start` (không đợi trả lời xong) và chỉ xoá nếu ô vẫn đúng là câu đã gửi — chữ gõ thêm trong lúc chờ được giữ. Khi phiên đang stream, nút Gửi/Enter bị khoá (ô nhập vẫn gõ được) và `runTurn` từ chối lượt thứ hai cho cùng phiên (tránh `409 CONVERSATION_BUSY`). "Thử lại" gửi lại đúng câu hỏi đứng ngay trước câu trả lời được bấm; thử lại câu hỏi mới nhất không thêm bong bóng câu hỏi trùng, câu hỏi cũ hơn thì lặp lại câu hỏi phía trên câu trả lời mới; Privacy Mode không gửi câu hỏi đó vào `ephemeral_history`. Lượt do quick action ghi (`origin: "quick-action"`) không có nút "Thử lại" trong chat — tác vụ đó chạy lại từ trang.

**Feedback widget (thumbs up/down + report reason):** giữ nguyên — rating-only gửi được; reason enum `inaccurate | hallucination | harmful | other`; **ẩn hoàn toàn khi Privacy Mode** hoặc turn "Not saved" (không có `message_id` → `404 MESSAGE_NOT_FOUND` chắc chắn); `429` → disable + countdown.

### 4.4 Quiz trong session chat *(MỚI — hành vi + 1 điểm cần BE xác nhận)*
- **Gen trong chat:** nút "Gen quiz" trong chat surface → `POST /quiz/generate` với context trang hiện tại.
- **Gen từ bôi đen:** bôi đen → (bubble hoặc chat surface) → gen quiz cho đoạn đó (xem §4.2 giới hạn 20 từ).
- **Auto-gen theo dwell:** khi setting bật (mặc định TẮT) + hệ thống thấy user đọc xong bài dài (dwell + tiến độ cuộn) → tự gen quiz 1 lần/bài.
- **Hiển thị:** quiz **pop-up dạng TOAST** như nút nhanh (§3.3) — user trả lời ngay trên toast hoặc "Xem trong hội thoại"; trong session chat, quiz hiển thị **như một card tin nhắn** trong luồng hội thoại.
- **Chấm 1 lần:** `POST /quiz/{id}/submit`; đáp án khóa sau submit; review đúng/sai + giải thích; Privacy Mode quiz chỉ ở Redis ~30 phút (404 khi hết hạn → "This quiz is no longer available").
- ⚠️ **Điểm cần quyết (conflict với BE):** BE **không có API append một message vào conversation** — messages chỉ được tạo qua `/ai/stream`. "Quiz lưu như tin nhắn chat" vì vậy là **render client-side**: card quiz gắn vào luồng hiển thị của conversation (client-side, tham chiếu `quiz_id`), còn dữ liệu quiz thật nằm trong quiz history (`GET /quiz`). Nếu muốn quiz là message thật trên BE → cần BE thêm API (out of current contract). **Đề xuất mặc định:** client-side card, không đụng BE.

### 4.5 Quản lý hội thoại trong extension (tối giản)
- Header: nút **Clear conversation** (bắt đầu session mới cho tab) + nút **mở danh sách hội thoại của tab này** (tra cứu theo `page_url` để rebind — §4.1) + nút **Đăng xuất** (L8, chỉ khi đã đăng nhập; đăng xuất cục bộ extension trên trình duyệt này — portal không bị đăng xuất; mọi bề mặt về màn hình kết nối). Popup giữ đúng 2 thành phần (FE-41), không thêm nút.
- **Theo tài khoản portal (L8):** portal đăng xuất / xóa tài khoản → extension tự đăng xuất (kể cả khi không mở khung chat); đăng nhập tài khoản khác qua handoff → dữ liệu cục bộ của tài khoản cũ bị xóa trước.
- **Cài đặt theo portal (L3):** service worker làm mới cache settings ngay khi portal báo, khi khởi động trình duyệt, khi đổi tab (tối đa 1 lần/phút) và theo nhịp alarm 15 phút.
- Rename/xóa từng conversation, bulk wipe "Delete all conversations" → **chỉ ở Web Portal 5f**; extension KHÔNG đặt các action này (giảm trùng lặp). Xóa từ web → tombstone qua `/sync/pull` → chat surface xử lý `404 CONVERSATION_NOT_FOUND` mid-chat: toast + lock input + về welcome view, partial text giữ read-only.

### 4.6 Shared error/empty/loading states
Giữ nguyên toàn bộ từ docs cũ §5: modal `429 STREAM_CONCURRENCY_EXCEEDED` (max 2 stream, disable theo `Retry-After`); banner `UPSTREAM_QUOTA_EXCEEDED` (hướng chuyển provider); badge `NO_ACTIVE_API_KEY` + deep-link Web Portal settings; banner `UPSTREAM_KEY_INVALID`; skeleton loaders khi query cold; empty states (welcome view + quick-start pills; "Nothing here yet"); `aria-live="polite"` cho streaming; banner "ReadHead was updated"; catch-all error banner (code lạ → generic + telemetry, không crash, không auto-retry `ADR-09`); offline → draft giữ, KHÔNG tự gửi AI khi reconnect.

---

## 5. Onboarding Wizard (giữ nguyên rules docs cũ, đổi bề mặt)

> **ĐÃ TRIỂN KHAI (FE-37, 2026-12-09):** bước **Auth là bước đầu của wizard hiện tại** (auth → profile → recovery → done theo cấu trúc FE-25 + FE-37; BYOK vẫn thuộc Web Portal). Handoff pipeline: `externally_connectable` (chỉ origin portal) + `onMessageExternal` validate sender + access in-memory / refresh `readhead_ext_refresh` + verify `GET /users/me` → broadcast `AUTH_HANDOFF_COMPLETED` tự advance; fallback `/connect-extension` + `handoff.html` web-accessible. Token không bao giờ log (test-pinned).

5 bước: **Auth → BYOK (bắt buộc, không skip — `FR-CFG-07`) → Default provider → Optional settings (proactive toggle + sensitivity, Privacy Mode, Personalization Consent card) → Done.** Progress persist `chrome.storage.local` sau MỖI bước; `onboarding_completed` local-only, không sync; reinstall/máy 2 → auto-skip bước đã xong (`GET /users/me` + `GET /api-keys`); key validation fail → đứng yên bước đó, giữ input; offline → không advance qua bước phụ thuộc backend; session chết giữa wizard → giữ progress, re-auth rồi resume đúng bước; `onboarding_completed` chỉ ghi khi tới Done với key đã validate. Bước BYOK + Default provider hỗ trợ 3 provider tích hợp (`gemini`/`openai`/`claude`) hoặc **`custom`** (OpenAI-compatible qua `base_url` — BE-35); nút "Test Key" (`POST /api-keys/test`) probe trước khi lưu, không lưu gì.
- **Bước Auth:** nút "Đăng nhập/Đăng ký" **deep-link sang Web Portal `/login`** (quyết định owner 2026-12-07). Sau khi user đăng nhập thành công trên web, **token handoff về extension** bằng cơ chế first-party không cần BE thêm API:
  - Extension khai báo `externally_connectable` cho origin Web Portal; trang `/login` sau sign-in gọi `chrome.runtime.sendMessage(EXTENSION_ID, {type: 'READHEAD_TOKEN_HANDOFF', access_token, refresh_token, expires_in})` (hoặc redirect tới `chrome-extension://<id>/handoff.html#...` nếu externally_connectable không khả dụng).
  - Extension nhận → access token giữ **in-memory**, refresh token lưu `chrome.storage.local`, xác thực lại bằng `GET /users/me` rồi tiếp tục wizard.
  - **Caveat an toàn (ghi rõ trong docs):** token đi qua JS của portal page — chấp nhận được vì portal là first-party cùng hệ thống; KHÔNG dùng cơ chế này qua第三方 origin. Extension không tự xin lại token từ web mỗi lần mở panel — sau handoff, refresh lifecycle là của extension (`POST /auth/refresh` single-flight).
  - Nếu user đăng nhập trên web trước khi cài extension: trang chủ Web Portal hiển thị nút "Kết nối với extension" phát cùng handoff message (extension đã cài sẽ nhận; chưa cài → hướng dẫn cài đặt).

## 6. PDF Extraction (giữ nguyên FE-08)
Context menu "ReadHead: extract PDF text" (chỉ hiện trên `application/pdf`) → background đọc tab URL → mở/activate chat surface → fetch bytes → `pdfjs-dist` parse local → gửi `content_type: "pdf_text"`. MVP chỉ http(s) PDF; `file://` cần "Allow access to file URLs" (không blocker). Scanned PDF (<~150 ký tự) → notice *"No extractable text found in this PDF. OCR is not supported."*, disable send. Chạy trong extension page (Side Panel) vì PDF viewer không có content script.

---

## Quyết định đã chốt (owner, 2026-12-07)

1. **Quiz-as-message → Card client-side:** card quiz trong luồng hội thoại do FE render (tham chiếu `quiz_id`), dữ liệu thật ở quiz history (`GET /quiz`). Không cần BE thêm API. *(Đã ghi vào §4.4.)*
2. **Login extension → Deep-link Web Portal + token handoff:** extension mở Web Portal `/login`; sau sign-in, token được transfer về extension qua `externally_connectable` message (không cần BE thêm endpoint — xem chi tiết cơ chế + caveat ở §5 Bước Auth). Web Portal cần expose trang/flow handoff này (thêm vào `ui/web-dashboard.md` khi viết lại).
3. **Chế độ chat mặc định → Bong bóng chat:** lần đầu dùng (chưa chọn ở 5c), mặc định là bong bóng chat nổi trên trang. *(Đã ghi vào §3.6.)*
4. **Popup:** chỉ master switch bật/tắt + nút "Đi tới trang chủ" — chốt cứng, không giữ lại toggles cũ.
