# Web Portal Specification — ReadHead-FE (Spec v2, 2026-12-07)

> **REWRITTEN theo [FE Spec v2](fe-spec-v2.md)** do owner phê duyệt. Cấu trúc 14 route cũ (overview/history/highlights/settings/admin route riêng lẻ) **bị thay thế** bởi: các trang public auth + **Trang chủ (= Help Center)** + **Trang cá nhân 7 sub-page** + **Admin**.
>
> **Logic nền giữ nguyên:** mã lỗi + handling (`../api/backend-contract.md` §3), pagination conventions (§1), auth flow (`../technical/auth-flow.md`), state management (`../technical/state-management.md`), i18n (`../technical/i18n.md`).
>
> **Lưu ý BE hiện tại:** backend local đang chạy **X-User-ID mode** (không login/Bearer/OAuth, 49 API theo BE-35). Spec nhắm tới **JWT mode (58 API, BE-35 — contracts sync `0de3e85`)**; khi triển khai phải bật JWT mode. Xem `../api/extension-backend-contract.md`.

## 1. Tổng quan

```
┌────────────────────────────────────────────────────────────────────────────────┐
│ WEB PORTAL (Vite SPA)                                                          │
├──────────────────────────┬─────────────────────────────┬───────────────────────┤
│ PUBLIC (không cần login) │ TRANG CHỦ (= Help Center)   │ TRANG CÁ NHÂN         │
│ - /register              │ Sau login redirect về đây   │ (7 sub-page)          │
│ - /login (+ handoff)     │ Hướng dẫn tính năng         │ - Tài khoản           │
│ - /forgot-password       │ Hướng dẫn config            │ - Dashboard tổng hợp  │
│ - /reset-password        │ Search + offline fallback   │ - Setting người dùng  │
│ - /verify-email          │ Version-drift banner        │ - Setting hệ thống    │
│ - /goodbye               │ Nút "Kết nối extension"     │ - Highlights          │
│                          ├─────────────────────────────┤ - Conversations       │
│                          │ ADMIN (role admin → vào     │ - Quiz                │
│                          │ đây thay vì trang chủ)      ├───────────────────────┤
│                          │ - Users / Telemetry /       │ EXTENSION HANDOFF     │
│                          │   Feedback                  │ Token transfer page   │
└──────────────────────────┴─────────────────────────────┴───────────────────────┘
```

> Open-redirect protection giữ nguyên: mọi `?redirect=`/`?next=` sau auth chỉ chấp nhận internal routes; external origin bị thay bằng route mặc định.

---

## 2. Trang public (không cần đăng nhập)

### 2.1 Đăng ký (`/register`)
- Form: name, email, password, confirm → `POST /auth/register` (KHÔNG trả token — luôn qua verify).
- **Password strength hint**: live checklist (độ dài, mixed case, digit/symbol) — advisory UI only; BE vẫn là autority (8–72 byte UTF-8, không NUL; validate cả "≥8 ký tự" riêng cho schema).
- Error states: `409 EMAIL_ALREADY_EXISTS` → copy anti-enumeration trung tính (*"An account with this email may already exist — try signing in or reset your password."*); field-level `422` inline; `429` → countdown, disable submit; offline → banner trung tính, disable submit; in-flight → spinner, không double-submit, giữ giá trị form.
- **OAuth Google + GitHub** buttons: popup handshake (xem `technical/auth-flow.md` §4) — cancel/deny → thông báo trung tính, re-enable, không spinner kẹt; popup bị chặn (`window.open === null`) → notice hướng dẫn cho phép popup + **fallback link retry cùng tab** (redirect-based).
- **Success → trang `/verify-email` verify-pending** ("Check your inbox" + email + nút Resend, giới hạn 3/giờ) — KHÔNG bao giờ vào thẳng portal.
- Link chuyển sang `/login`.

### 2.2 Đăng nhập (`/login`)
- Form email + password (masked, show/hide toggle) → `POST /auth/login`.
- **OAuth Google + GitHub** — hành vi popup như §2.1.
- Error states:
  | Điều kiện | UI |
  |---|---|
  | `401 INVALID_CREDENTIALS` | Inline trung tính *"Incorrect email or password."* (không lộ field nào sai); giữ giá trị form trừ password |
  | `403 EMAIL_NOT_VERIFIED` (`can_resend: true`) | KHÔNG generic error — chuyển verify-pending view (resend 3/giờ) |
  | `401 USER_SUSPENDED` | Notice *"Your account has been suspended."* + **purge local** (token + cached state) trước khi dừng |
  | `429 RATE_LIMIT_EXCEEDED` | Warning *"Too many attempts. Try again in X minutes."*; disable submit + countdown |
  | Network offline | Banner trung tính; disable submit |
- **Token handoff cho extension** (xem §2.6): sau login thành công, nếu phát hiện extension ReadHead đã cài → tự động handoff token (hoặc hiện nút "Kết nối với extension").
- Links: `/register`, `/forgot-password`.
- **In-memory only**: access token không bao giờ persist; splash/restore theo §6.

### 2.3 Quên mật khẩu (`/forgot-password` → `/reset-password`)
- `/forgot-password`: nhập email → `POST /auth/forgot-password` → **luôn hiện confirmation trung tính** ("If an account exists…") bất kể account tồn tại (anti-enumeration). Link về `/login`.
- `/reset-password`: đọc `?token=` → form new password + confirm → `POST /auth/reset-password`. Trạng thái: *Expired/Invalid* (`400 RESET_TOKEN_EXPIRED/INVALID`) → "Link expired or invalid" + link về `/forgot-password`; *Success* → thông báo **mọi thiết bị khác đã bị đăng xuất** (BE thu hồi toàn bộ session), redirect `/login`.
- BE tạo link `${APP_BASE_URL}/reset-password?token=...` — portal là callback thực tế cho email (dependency bắt buộc, xem BE contract §4).

### 2.4 Xác thực email (`/verify-email`)
- Consumes `?token=` → `POST /auth/verify-email`. Trạng thái: *Verifying…* → *Success* (redirect `/login`) → *Expired/Invalid* (`400 VERIFICATION_TOKEN_EXPIRED/INVALID`) → **link Resend verification** (3/giờ) + "Back to login".
- Verify-pending view (dùng lại sau register + sau đổi email): "Check your inbox" + địa chỉ + Resend với countdown.
- BE tạo link `${APP_BASE_URL}/verify-email?token=...`.

### 2.5 Farewell (`/goodbye`)
- Route public sau khi `DELETE /users/me` thành công: portal purge toàn bộ token/state → redirect đây. Màn trung tính *"Your account and personal data have been deleted."* + backup-disclosure reminder, KHÔNG có link vào các surface đã xác thực (session không còn tồn tại).

### 2.6 Extension token handoff *(MỚI — phục vụ quyết định "extension deep-link sang web"; **ĐÃ TRIỂN KHAI - FE-37, 2026-12-09**: route `/connect-extension` thật + trang `handoff.html` web-accessible chỉ cho origin portal; nút "Kết nối với extension" tạm đặt trên Dashboard - FE-38 chuyển về Trang chủ Help Center)*
- **Cơ chế (không cần BE thêm API):** sau login thành công, portal phát token cho extension qua `chrome.runtime.sendMessage(EXTENSION_ID, { type: 'READHEAD_TOKEN_HANDOFF', access_token, refresh_token, expires_in })` — yêu cầu extension khai báo `externally_connectable` cho origin portal. Fallback nếu externally_connectable không gửi được: route `/connect-extension#access=…&refresh=…` mở bằng `chrome-extension://<id>/handoff.html` (extension đọc fragment rồi đóng tab).
- **Phát hiện extension:** portal thử handshake `postMessage` với content script của extension trên origin portal; không phản hồi → coi như chưa cài → ẩn handoff UI.
- **Nút "Kết nối với extension"** trên Trang chủ: cho trường hợp user đã login trên web rồi mới cài extension — bấm → phát handoff message; extension nhận → access token in-memory, refresh token `chrome.storage.local`, xác thực lại `GET /users/me`.
- **Caveat an toàn (bắt buộc ghi trong UI copy nhỏ):** token đi qua JS của portal — chấp nhận vì portal là first-party; handoff chỉ xảy ra sau một hành động đăng nhập thành công của chính user trong phiên đó; KHÔNG handoff tự động khi tải trang.
- **Đồng bộ đăng xuất (L8, 2026-12-16):** handoff truyền **chính cặp token của portal** nên extension dùng chung phiên server (cùng `sid`) — logout web thu hồi phiên đó cho cả hai. Vì vậy, sau khi logout thành công, portal gửi thêm qua cùng kênh `externally_connectable`: `{ type: 'READHEAD_LOGOUT', user_id, reason }` với `reason` = `logout` (bấm Đăng xuất) / `account-deleted` (xóa tài khoản) / `password-changed` (đặt mật khẩu lần đầu — BE đăng xuất phiên hiện tại). Extension chỉ đăng xuất khi `user_id` trùng tài khoản đang đăng nhập. Portal **không** gửi khi refresh trả 401 (`REFRESH_TOKEN_REVOKED` có thể chỉ là xoay vòng token, không phải hết phiên) và khi đổi mật khẩu thường (BE giữ phiên hiện tại). Best-effort: không có extension / gửi treo → bỏ qua sau 1,5 s, không chặn luồng portal.
- Logout **trong extension** (nút Đăng xuất ở header khung chat) chỉ xóa phiên **cục bộ** của extension — không gọi `/auth/logout`, vì thu hồi phiên chung sẽ đăng xuất luôn portal.
- **Đồng bộ cài đặt (L3, 2026-12-16):** sau mỗi `PATCH /users/me/settings` thành công (`patchMySettings`), portal gửi `{ type: 'READHEAD_SETTINGS_CHANGED' }` qua cùng kênh `externally_connectable` — service worker kéo lại `GET /users/me/settings` vào cache ngay (content script và các bề mặt theo dõi `chrome.storage` nên áp dụng mà không cần mở extension). Best-effort: không có extension / gửi treo → bỏ qua sau 1,5 s.

---

## 3. Trang chủ (= Help Center, `/`)

> **ĐÃ TRIỂN KHAI (FE-38, 2026-12-09)**: route `/` thật sau khi login (user thường; admin → `/admin`). Thẻ hướng dẫn dựng từ docs bundle FE-22 (offline), search + empty state, drift banner MAJOR-only, card "Kết nối với extension" (chỉ phát token khi bấm nút). Public `/docs` giữ nguyên cho deep-link.

- Sau login, user thường redirect về đây; **admin redirect về `/admin`** (§5).
- **Hướng dẫn chi tiết từng tính năng**: giải thích từng tính năng của ReadHead (bubble 5 action, highlight, hint chips, chat 2 chế độ, quiz, gaze, dwell…), mỗi mục có hướng dẫn từng bước + ảnh chụp.
- **Hướng dẫn config**: cài đặt extension (load unpacked / CWS), BYOK setup (lấy key Google AI Studio / OpenAI Platform / Anthropic Console + validate), kết nối extension ↔ portal (handoff §2.6), privacy/blacklist.
- **Search tài liệu**: search full-text; zero kết quả → empty state *"No articles match your search. Try different keywords, or browse the full list."* — không bao giờ blank.
- **Offline fallback**: help content bundle theo build (CSP-compliant, không CDN); remote không tới → fallback bản cached; help không bao giờ dead link (FE-22).
- **Version-drift banner**: extension version mới hơn docs bundle → banner dismissible *"You are viewing documentation for a previous version."* (FE-22).
- **Privacy FAQ** giữ disclosure line: content user tự copy ra ngoài extension nằm ngoài tầm bảo vệ của ReadHead.

---

## 4. Trang cá nhân — 7 sub-page

> **ĐÃ TRIỂN KHAI (FE-38, 2026-12-09)**: cả 7 route thật — `/account` (FE-20 giữ nguyên), `/dashboard` (+ HistoryPanel gộp vào), `/settings` full rebuild (BYOK vault + toàn bộ nhóm §4.3 trừ nhóm Quyền truy cập interactive = FE-39; Privacy Center riêng), `/preferences` (theme + ui_language), `/highlights` (FE-20), `/conversations`, `/quiz`. PATCH settings kèm `version` + 409 resolve-dialog; hydration gate skeleton mọi control.

Navigation: sidebar/vertical tabs; URL dạng `/account`, `/dashboard`, `/settings`, `/preferences`, `/highlights`, `/conversations`, `/quiz` (đề xuất; tên route chi tiết chốt khi build).

### 4.1 Thông tin cá nhân & tài khoản (`/account`)
- **Profile**: full_name (≤150 ký tự), avatar hiển thị (`avatar_url` response-only — KHÔNG có API upload, không render form upload).
- **Đổi email** (`PATCH /users/me` + `current_password` + field `email` — không có field `new_email`): thành công → account về unverified, hiện verify-pending với **grace copy USR-03** (*"We sent a verification link to {new_email}. Your current email keeps working until you verify the new one."*); link xác nhận SAU cùng thắng, link cũ vô hiệu. `401 INVALID_CREDENTIALS` → inline error dưới field current-password, form giữ nguyên; `409 EMAIL_ALREADY_EXISTS` → inline dưới field email. OAuth-only account bỏ qua current password.
- **Đổi mật khẩu** (`PATCH /users/me/password` — Live BE-29): confirm dialog (current + new + confirm). `401` inline; `400 NO_PASSWORD_SET` (OAuth-only) → disable form + hướng dẫn reset-link flow; `422` hiển thị rule BE (8–72 byte). Success → notice **mọi thiết bị KHÁC bị đăng xuất, thiết bị hiện tại giữ phiên**.
- **Badge Verified/Unverified** cạnh email + nút Resend inline (3/giờ, disable + countdown khi `429`).
- **Xóa tài khoản** (`DELETE /users/me` payload `{confirmation: "DELETE_ACCOUNT", password}` — password BẮT BUỘC với password account, bỏ qua với OAuth-only): confirm dialog destructive + backup disclosure (*"Deleted data may persist in encrypted backups for a limited retention period."*). `401 INVALID_CREDENTIALS` (field `password`) → inline dưới password field, form giữ. Success → purge local → `/goodbye`.

### 4.2 Dashboard tổng hợp (`/dashboard`)
- **Thẻ số liệu** — mỗi metric MỘT nguồn dữ liệu duy nhất, không derive client-side từ paginated lists:
  | Card | Nguồn |
  |---|---|
  | Bài/tuần | `GET /reading/history/stats?from&to` → `articles_count` |
  | Tổng thời gian đọc | cùng endpoint → `total_reading_time_seconds` (format "4h 32m") |
  | Top domains | cùng endpoint → `top_domains` (top 5 + share bars) |
  | Recent documents | cùng endpoint → `recent` |
- **Lịch sử duyệt web**: bảng `HistoryItem` (`GET /reading/history` phân trang; hiển thị `visited_at`, `reading_time_seconds`, `cached_summary`). Filter ngày (`from`/`to` — UTC trên query, **render giờ local** của user; ví dụ `16:30Z` → 23:30 GMT+7 hôm sau) + domain + search (`search` param). `from > to` → chặn client-side. Page vượt `total_pages` → `items: []` (200) → empty state *"Nothing here yet"* + nút **Clear filters** khi filter đang bật.
- **Biểu đồ AI Usage** (`GET /users/me/usage?period=day|month`): rows theo ngày × provider × model → FE group theo ngày × provider (stacked Gemini/OpenAI/Claude, tổng `input_tokens + output_tokens`), toggle day/month; empty → "No usage data".
- **Domain Insights card** (`GET /users/me/reading-insights?from&to`): chỉ render domain có `difficulty_signal != "none"`; mỗi dòng: difficulty label, `avg_quiz_score` + `quiz_trend`, `assist_request_rate`. Disclaimer bắt buộc *"Suggestions are based on reading behavior and may be inaccurate"*. Trạng thái: `has_sufficient_data: false` → loại; hết → "Not enough data yet". Consent OFF → **vẫn render** (xem insight không cần consent) + note link sang Privacy Center. Privacy Mode ON → note *"New data is not being recorded while Privacy Mode is on"*. Dismiss → suppress 24h (local).
- **Export notes** (MD/PDF/JSON): assemble client-side từ `GET /reading/highlights` + `GET /conversations/{id}/messages` + `GET /reading/history`; export lớn chạy web worker + Blob URL. **Partial-failure**: endpoint nào fail giữa chừng → dừng + notice nêu rõ nguồn fail + Retry; KHÔNG BAO GIỜ lưu file thiếu dữ liệu im lặng.
- **Export GDPR bundle** (`GET /users/me/export`): download JSON attachment trực tiếp. Rate limit 5/phút → `429` disable + countdown. Privacy Mode ON → notice *"Your export contains little or no data…"*. `Content-Disposition` không expose qua CORS → đặt tên file phía client.

### 4.3 Setting người dùng (`/settings`) — sub-page lớn nhất
| Nhóm | Chi tiết |
|---|---|
| **BYOK API keys** | `GET /api-keys` (fetch riêng — KHÔNG nằm trong `/sync`); `POST /api-keys` `{provider: "gemini"\|"openai"\|"claude"\|"custom", api_key, base_url? (BẮT BUỘC khi provider = `custom` — OpenAI-compatible endpoint, BE-35), model?, set_active}` — **validate bắt buộc khi lưu** (atomic replace, giữ key cũ khi fail `400 KEY_VALIDATION_FAILED` → inline, không mất form; `502 UPSTREAM_AI_ERROR` → "Provider temporarily unreachable", KHÔNG đánh dấu key invalid). **Nút "Test Key"** trước khi lưu → `POST /api-keys/test` (probe không lưu gì — BE-35). **Stale-key badge**: `last_validated_at` null hoặc >30 ngày → badge + nút **Re-validate** (`POST /api-keys/{provider}/validate`). Xóa key provider đang là default (`DELETE /api-keys/{provider}`) → warning reset default về "None" (stream sau đó fail `400 NO_ACTIVE_API_KEY`). Last-write-wins — KHÔNG có 409 cho resource này. Overwrite key tồn tại → confirm dialog |
| **Kiểu trình bày extension** | Side-panel / Bong bóng chat — default **bong bóng chat**. ✅ **Live since BE-36** (`presentation_mode`: `"bubble" \| "side_panel"`, backend default `bubble`) — sync qua `/users/me/settings` + `/sync`; giá trị sai enum → `422` |
| **Persona** | `general` (default) / `student` / `researcher` / `accessibility` / `language_learner` — mỗi option 1 dòng mô tả thay đổi AI (**Live since BE-35** — settings field + sync payload; BE-owned prompt steering) |
| **Explanation level** | `simple` (ELI5) / `standard` (Chuẩn) / `expert` (Chuyên sâu) — setting riêng độc lập persona |
| **Dwell (hỗ trợ theo giây)** | `dwell_tracking_enabled` toggle (**Live since BE-35**, default `true`) + `proactive_assistance_enabled` toggle + `proactive_sensitivity` low/medium/high (BE ngưỡng 45/25/15s) |
| **Gaze tracking (webcam)** | `gaze_assist_enabled` toggle (mặc định TẮT; **Live since BE-35** — BE chấp nhận và lưu field, engine phía FE) — bật lần đầu → consent card camera (chạy local, không lưu ảnh, tắt mọi lúc) → hướng dẫn calibration 13 điểm + test (chi tiết `../features/gaze-adaptive-assistance.md`); độ nhạy low/medium/high; heatmap tùy chọn |
| **Auto-gen quiz** | Toggle **mặc định TẮT**; bật → hệ thống tự gen quiz theo content + thời gian đọc. ✅ **Live since BE-36** (`auto_quiz_enabled`, backend default `false`) — sync qua `/users/me/settings` + `/sync` |
| **Re-render** | Reader overlay `@chenglou/pretext` — experimental; **Spike FE-40 ĐÃ CHẠY (2026-12-09): GO** — mọi gate đạt, xem ADR-20 "Spike outcome"; toggle + profile accessibility hiện có (`AccessibilityProfile`: dyslexia_font, font_size_delta -8..24, line_spacing 1..3, bionic_reading, high_contrast) |
| **Quyền truy cập** | ✅ **ĐÃ TRIỂN KHAI (FE-39, 2026-12-09)** — 4 checkbox TƯƠNG TÁC (`PermissionAccessSection.tsx`): ☑ đọc nội dung trang (disabled, luôn bật) · ☐ thời gian đọc/lịch sử → `dwell_tracking_enabled` · ☐ camera gaze → `gaze_assist_enabled` (bật lần đầu → consent card trước PATCH) · ☐ cá nhân hóa → `personalization_consent` (revoke prompt deep-link-only). Disabled khi PATCH in-flight; gaze + Privacy Mode ON → note "engine tạm dừng" |
| **Privacy Mode** | `privacy_mode_enabled` toggle; TẮT → confirm dialog (*"Turn Privacy Mode off? New conversations and reading history will be saved from now on."*) + banner phiên. BẬT → chat/quiz mới ephemeral (KHÔNG ảnh hưởng turn đang stream — admission-time) |
| **Domain Blacklist** | Tag input domain + wildcard `*.bank.com`; tối đa 100 mục × 255 ký tự, không URL, không `/`/`:`; thêm/xóa → `PATCH /users/me/settings` (blacklist là settings field, sync qua `/sync`) |
| **Data Protection** | `data_protection_mode` toggle — modal preflight chặn mặc định (Feature H) |
| **Personalization Consent** | Opt-in mặc định unchecked, purpose text đầy đủ; bật/tắt → `personalization_consent`; revoke → prompt *"Delete personalization-related data?"* chỉ deep-link tới Delete history + highlight deletion — KHÔNG tự xóa. Consent ON + Privacy Mode ON → note *"Privacy Mode is on — new reading data won't be recorded"* (2 flag độc lập) |
| **Privacy Center** | "Delete All History" (`DELETE /reading/history` — đồng thời anonymize URL conversation, không xóa hội thoại) · "Delete All Conversations" (`DELETE /conversations` → `{deleted_count, skipped_streaming}`, báo *"…{n} conversation(s) were still streaming and were not deleted."*) · "Delete My Account" (→ §4.1) — mỗi action confirm riêng nêu đúng scope + backup disclosure (`FR-HIS-10`); Export notes + GDPR đã ở §4.2 nhưng deep-link lại đây |

**Rules settings PATCH:** luôn gửi `{version}` mới nhất; stale → `409 SETTINGS_VERSION_CONFLICT` (kèm `server_record`, `client_version`) → refetch + dialog cho user chọn, KHÔNG ghi đè tự động. Không gửi `id`/`updated_at`/null; accessibility profile gửi ĐỦ object sau merge. Đổi chỉ provider → BE tự chọn model default; pair sai → `400 INVALID_PROVIDER_MODEL_PAIR` → inline + refetch settings. Hydration gate: mọi control chờ `GET /users/me/settings` resolve mới render giá trị (skeleton trước đó, KHÔNG flash default).

### 4.4 Setting hệ thống (`/preferences`)
- **Theme đen/trắng**: dark/light tokens (`FR-CFG-01~07`), persist local, áp tức thời mọi bề mặt web + (qua sync) extension surfaces.
- **UI Language**: `vi` (default) / `en` — `ui_language` settings field, reactive runtime switch (i18next), KHÔNG liên quan translation language.

### 4.5 Quản lý Highlights (`/highlights`)
- Danh sách sync đa thiết bị: `GET /reading/highlights` (phân trang chuẩn; **BE không hỗ trợ filter `from`/`to`** trên endpoint này — date filter làm client-side trên các page đã fetch hoặc bỏ; `page_url` filter là server-backed). Row: highlighted text, page title/URL, color chip, `user_note` preview, `created_at`. Tombstone không bao giờ hiện.
- **Jump-to-source**: nút "Open page" → `page_url` tab mới — CHỈ navigation, web KHÔNG re-highlight/re-check DOM (re-attachment là việc extension FE-19).
- **Edit** (`PATCH /reading/highlights/{id}` `{user_note?, color?}`): optimistic; `409 SYNC_CONFLICT` → conflict flow chuẩn (FE-18); `404 HIGHLIGHT_NOT_FOUND` (xóa ở thiết bị khác) → remove row + toast. `user_note: null` để xóa note; KHÔNG gửi `color: null`.
- **Delete** (`DELETE /reading/highlights/{id}`): confirm đơn; `204` → remove local; tombstone lan qua sync.
- Trạng thái **"highlight no longer on page"**: extension flag (FE-19) → row muted, vẫn edit/delete + Open page, web không tự verify.
- Empty state: *"No highlights yet. Select text on any page and choose Highlight in the extension."*
- Màu highlight canonical: `yellow | green | blue | pink`.

### 4.6 Quản lý Conversations (`/conversations`)
- Danh sách: `GET /conversations` (phân trang + `search`) — trả **đủ `PageData` counters** (`items`, `total`, `page`, `page_size`, `total_pages` — BE code dùng `paginate()` chung, verify `0de3e85`; note cũ "chỉ `items` + `total`" đã obsolete). `ConversationSummary` không có `message_count`.
- Xem lại: `GET /conversations/{id}/messages` (`page/page_size/order`) — infinite scroll lên trên fetch page cũ (`order=asc`, `keepPreviousData`); KHÔNG load full hội thoại dài một lần. Lưu ý: history KHÔNG trả citation array riêng — không giả định citation metadata như live SSE.
- **Rename** (`PATCH /conversations/{id}` `{title}` 1–255): KHÔNG version — dùng sync push nếu cần version-aware offline edit.
- **Delete** (`DELETE /conversations/{id}`): đang stream → `409 CONVERSATION_BUSY` → toast/modal chờ, KHÔNG auto-retry (`ADR-09`); tombstone qua sync.
- **Bulk wipe** ("Delete all conversations" — `DELETE /conversations`): confirm destructive scope verbatim (*"This permanently deletes all conversations across all your devices. Reading history is not affected."*) + backup disclosure; kết quả báo `skipped_streaming`.
- **Open page**: mở `page_url` nguồn (nếu có).
- Mid-view deletion (tombstone từ sync): remove row ngay; nếu đang mở → xử lý như `404 CONVERSATION_NOT_FOUND` (toast + lock + về list).

### 4.7 Quản lý Quiz (`/quiz`)
- **Lịch sử** (`GET /quiz` — `page/page_size/from/to/domain/status=submitted|unsubmitted|all`): row `{id, page_url, page_title, total_questions, score (số câu đúng, KHÔNG phải %), is_submitted, created_at, submitted_at}`. Bài chưa làm → **"Not taken"**, read-only, KHÔNG có nút retry (gen bài mới từ trang).
- **Review/Resume** (`GET /quiz/{quiz_id}`): trước submit ẩn `correct_option`/`explanation`; sau submit có đủ `selected_option`/`is_correct`/`explanation`. `400 QUIZ_ALREADY_SUBMITTED` → hiển thị review đã chấm, KHÔNG error banner. `404 QUIZ_NOT_FOUND` (kể cả quiz Privacy Mode hết TTL Redis 30 phút) → empty state *"This quiz is no longer available"*, purge cache.
- **Biểu đồ accuracy** (`GET /quiz/stats?from&to` — BẮT BUỘC cả hai): `days[]` + `overall`; ngày không attempt có thể bị omit hoặc zero-entry — chart xử lý CẢ HAI shape (không render gap thành lỗi, không bịa zero row ngoài axis); empty → "No quiz data".
- Empty state lịch sử: *"No quizzes yet. Generate one from any page in the extension."*

---

## 5. Admin (role `admin` → redirect về đây thay vì trang chủ)

Route guard: `authStore.user.role !== "admin"` → redirect về trang người dùng + toast denied. `403 FORBIDDEN_RESOURCE` giữa phiên (role bị thu hồi) → purge admin state, redirect, toast *"Your admin access was revoked"*.

### 5.1 Quản lý User (`/admin/users`)
- Bảng: ID, Email, Role (display-only — **KHÔNG có UI đổi role**; role chỉ đổi bằng CLI BE, ADR-019), Full Name, Registration Date, Status (`Active | Suspended | Banned`). **KHÔNG có cột "Last Active"** (BE không có dữ liệu).
- **Search** `search` param (ILIKE email/full_name — Live BE-27), debounced, compose AND với filter `status`.
- **Actions**: Suspend/Ban/Reactivate (`PATCH /admin/users/{id}/status`) — thu hồi ngay toàn bộ session của target phía BE, KHÔNG có action "revoke sessions" riêng; **Send reset link** (`POST /admin/users/{id}/send-reset-link`) — confirm dialog (*"Send a password reset email to {user_email}?…"*) → success toast trung tính anti-enumeration (*"If that account exists, a reset link has been sent."*) — admin không thấy/đặt password; `404 USER_NOT_FOUND` → toast "User no longer exists"; `429` → toast cooldown + disable row (chia cap 3/h/email với forgot-password).
- **Self-row guard**: disable status controls trên row của admin đang đăng nhập (`400 CANNOT_MODIFY_SELF_STATUS` — UI không bao giờ submit).
- **Last-admin guard**: `400 LAST_ADMIN_LOCKOUT` → toast *"Cannot lock the last active administrator"* + rollback row về status cũ.
- Pagination chuẩn; empty → *"No users match"*.

### 5.2 Telemetry / System Health (`/admin/telemetry`)
- `GET /admin/telemetry?timeframe=24h|7d|30d`: **Request volume** (`total_requests`), **Provider distribution** (`provider_split` — pie/bar), **Error rate** tổng, **Error breakdown** (`{rate_limit, unauthorized, upstream_timeout}` — per-timeframe rates; nếu field vắng trong tương lai → chỉ render total rate, KHÔNG bịa zero), `avg_latency_ms`.
- **`503 SERVICE_DEGRADED`** (Redis out): giữ chart lần fetch thành công cuối ở trạng thái dimmed + banner "Telemetry temporarily unavailable — try again"; retry CHỈ thủ công; phần còn lại của admin portal vẫn navigable. KHÔNG crash, KHÔNG zero giả.
- **Empty instance** (`total_requests: 0`): zero-state cards (*"No AI requests in this timeframe yet"*) + empty-chart placeholder — không NaN, không error.
- **Privacy isolation bắt buộc**: admin chỉ thấy aggregate counters; KHÔNG bao giờ có nội dung text/prompt của user.
- `GET /admin/audit-logs` tồn tại ở BE nhưng **out of FE MVP scope** — không build UI, không store.

### 5.3 Feedback (`/admin/feedback`)
- Stream phân trang `GET /admin/feedback`; hiển thị **helpful/unhelpful counts của trang hiện tại** (tally client-side các row đang load). **KHÔNG có metric "% satisfaction"** — BE không có aggregate; FE không tự tính từ paginated rows (sai lệch do pagination).
- Chip/filter reason canonical: `inaccurate | hallucination | harmful | other`; giá trị lạ từ row cũ render như `other`.
- **PII masking là defense-in-depth**: BE đã redact `comment` server-side; FE vẫn chạy heuristic masking riêng **idempotent** (regex pipeline chạy 1 lần/comment, đánh dấu processed bằng WeakMap/Set — masking 2 lần không được làm hỏng text).
- Empty → *"No feedback yet"*.

---

## 6. Shared Web States (áp cho TOÀN BỘ portal — giữ nguyên logic docs cũ §6)

- **Skeleton loaders everywhere**: mọi view có data (metric cards, tables, BYOK vault, settings forms, admin tables) shimmer khi TanStack Query cache cold — không blank pane, không placeholder zero local.
- **Session restore (splash)**: access token in-memory only. First paint của protected route → splash trong khi boot: hydrate refresh từ storage → `POST /auth/refresh` → `GET /users/me` (fill `role`) → render view hoặc redirect `/login`. Không bao giờ flash login giữa restore, không render data trước khi auth resolve.
- **bfcache restore** (`pageshow`, `event.persisted === true`): re-check auth (token expiry / silent refresh) trước khi chấp nhận tương tác — page phục hồi từ cache không được gọi API bằng token chết, không hiện nội dung protected của session đã revoke.
- **`401 USER_SUSPENDED` bất kỳ đâu** (kể cả admin bị suspend bởi admin khác khi tab đang mở): KHÔNG thử silent refresh — purge token + cached state, notice *"Your account has been suspended."*, redirect `/login`.
- **Idle tab resync (F02-C6, validation 10):** `visibilitychange → visible` → re-sync phiên (`refreshUser` qua `sessionWatch.ts`): tab ẩn lâu re-check TẠI thời điểm user nhìn màn hình — phiên suspend/thu hồi tự dọn về `/login` không cần click; KHÔNG chạy polling nền khi không ai nhìn (owner-chốt 12/2026). Access token hết hạn khi tab ẩn (BE `401 TOKEN_EXPIRED`) → tự gia hạn đúng 1 nhịp rồi thử lại; lỗi gia hạn tạm thời (429/offline) KHÔNG đăng xuất.
- **Boot-failure auto-retry (F03-C3/C4, validation 10):** đang ở màn bootFailed → sự kiện `online` bắn → boot tự thử lại ĐÚNG 1 NHỊP (vẫn giữ phiên; nút "Thử lại" thủ công giữ nguyên). KHÔNG tự về `/login` khi chỉ mạng/API tạm chết — chỉ 400/401 dứt khoát mới kết thúc phiên.
- **Multi-tab session guard (F07-C3, validation 10):** khi silent refresh, so sánh claim `sid` của token mới với binding per-tab (sessionStorage `readhead_web_sid`); `sid` khác (tab khác đã login account khác trên cùng trình duyệt) → KHÔNG adopt lặng lẽ, KHÔNG purge localStorage (phiên tab kia phải sống) → về `/login` + notice *"Phiên đã được thay đổi"* 1 lần. Rotation cùng account giữ nguyên `sid` — không bị ảnh hưởng.
- **Logout revocation (BUG #19, validation 10):** `POST /auth/logout` PHẢI kèm `Authorization: Bearer` — thiếu Bearer thì BE 401 và phiên KHÔNG được thu hồi phía server (access + refresh còn sống sau logout). Access hết hạn lúc logout → tự gia hạn 1 nhịp rồi revoke lại; lỗi tạm thời (offline/429) vẫn purge local — best-effort.
- **Catch-all error**: code chưa map → generic error banner + raw `detail`, telemetry (FE-31), không crash, không auto-retry (`ADR-09`).
- **Dark mode tokens** + **i18n vi/en** (web namespace) áp toàn portal; copy `/login`, `/register` tồn tại ở CẢ hai ngôn ngữ.

---

## 7. Route map tổng hợp

| Route | Auth | Trang |
|---|---|---|
| `/register`, `/login`, `/forgot-password`, `/reset-password`, `/verify-email`, `/goodbye` | Public | §2 |
| `/connect-extension` | Public (handoff) | §2.6 |
| `/` | User | Trang chủ = Help Center (§3) |
| `/account` | User | Tài khoản (§4.1) |
| `/dashboard` | User | Dashboard tổng hợp (§4.2) |
| `/settings` | User | Setting người dùng (§4.3) |
| `/preferences` | User | Setting hệ thống (§4.4) |
| `/highlights` | User | Quản lý Highlights (§4.5) |
| `/conversations` | User | Quản lý Conversations (§4.6) |
| `/quiz` | User | Quản lý Quiz (§4.7) |
| `/admin`, `/admin/users`, `/admin/telemetry`, `/admin/feedback` | Admin | §5 |
