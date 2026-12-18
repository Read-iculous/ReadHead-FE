# Contract backend cho browser extension ReadHead

> **Luồng hiện tại (2026-12-07): extension và backend local dùng `X-User-ID` mặc định, không login/Bearer/refresh.** Khi flag `DEV_USER_ID_AUTH_ENABLED=true`, backend không fallback JWT và không đăng ký `/auth/*`; có 49 API hoạt động. Tài liệu 58 API và các mô tả JWT/OAuth bên dưới bao gồm contract legacy, chỉ bật lại khi flag false + restart. User ID phải tồn tại/active; mode này chỉ dùng ở development. Xem [quickstart](../development/extension-quickstart.md).


Ngày đối chiếu: **2026-12-05**. Backend: **`450a457`**; frontend trước lần cập nhật tài liệu này: **`aa10420`**. Phạm vi: Chrome/Chromium extension Manifest V3 theo kiến trúc hiện có của dự án. Chưa cam kết tương thích Firefox hoặc trình duyệt không có Side Panel tương ứng.

Tài liệu này là điểm bắt đầu để triển khai extension trên **backend hiện tại**. Các cấu trúc wire được đối chiếu trực tiếp với `ReadHead-BE/app/routers`, `app/schemas`, `app/services`, `app/core`. Đây là khảo sát mã nguồn, không phải kết quả gọi API live hoặc chứng nhận production. [Endpoint matrix tổng quát](backend-contract.md) và [SSE](sse-streaming.md) là tài liệu đi kèm; không suy diễn thêm endpoint từ roadmap.

## 1. Quy ước kết nối

| Mục | Contract hiện tại |
|---|---|
| Origin phát triển | `http://localhost:8000` (`VITE_API_BASE_URL`, không chứa `/api/v1`) |
| Prefix | `/api/v1`; ghép đúng một lần |
| SSE | `VITE_API_BASE_URL` + `VITE_AI_STREAM_ENDPOINT` (`/api/v1/ai/stream`) |
| Auth | `Authorization: Bearer <access_token>`; không dùng cookie để thay Bearer |
| Request JSON | `Content-Type: application/json`; không dùng form-urlencoded cho login |
| Success JSON | `{ "data": T, "message": string\|null }`; một số route không khai báo response model có thể bỏ `message` |
| Phân trang | `{ "data": { "items": T[], "total": number, "page": number, "page_size": number, "total_pages": number } }` |
| Error | `{ "detail": string, "code": string, "field": string\|null, ...metadata }`; `field` có thể vắng trong SSE timeout |
| Ngoại lệ | `204`: không parse JSON; health trả object trực tiếp; SSE trả event stream; export là JSON attachment `{data: bundle}` |
| Kiểu dữ liệu | UUID và datetime trên wire là string; ngày lọc là `YYYY-MM-DD` theo UTC |
| Validation | Request models từ chối field lạ (`extra="forbid"`); không gửi cả object UI/store vào API |
| Giới hạn text | Có trường giới hạn **byte UTF-8**, có trường giới hạn ký tự; không dùng `text.length` thay cho byte length |
| Phân trang thường | `page >= 1`, `1 <= page_size <= 100`; quá giới hạn trả 422, không tự clamp; trang vượt cuối trả `items: []` |

Header `X-Request-ID` xuất hiện trên response; lưu ID khi báo lỗi, không log token/key/nội dung trang. `Retry-After` và `X-Request-ID` được expose qua CORS. `Content-Disposition` hiện không được expose qua CORS: dùng tên download tự tạo nếu JavaScript không đọc được header này.

Phía backend phải cấu hình `CORS_ORIGINS` phù hợp; cấu hình hiện tại hỗ trợ `chrome-extension://*` hoặc origin cụ thể. Extension cần khai báo host permission/connect policy cho backend theo môi trường build; content script không tự gọi backend hoặc giữ token. Đây là trách nhiệm tích hợp extension, không phải API mới.

## 2. Phân công giữa các context của extension

| Context | Trách nhiệm khi tích hợp |
|---|---|
| Content script | Trích xuất text/selection và thông tin trang; UI trong Shadow DOM; gửi ngữ cảnh qua message đã kiểm tra sender/tab; không truyền token/BYOK xuống trang |
| Background service worker | Lifecycle, tab messaging, điều phối phiên/refresh và công việc ngắn; state quan trọng phải chịu được worker restart |
| Side Panel | Login/onboarding, composer, **sở hữu fetch SSE và stream controller**; đổi tab không hủy stream tab cũ |
| Popup | Trạng thái/toggle và mở Side Panel; không mở SSE |
| Options | BYOK, settings, account, privacy; cùng cơ chế auth/refresh với panel |

Giữ access token trong bộ nhớ, refresh token trong `chrome.storage.local` theo [quyết định auth](../technical/auth-flow.md). Không persist BYOK thô. Triển khai refresh theo single-flight giữa các context: chỉ một rotation tại một thời điểm, ghi cặp mới trước khi mở khóa. Không dùng biến global của service worker như bộ nhớ bền vững. Không chuyển request URL tùy ý từ content script thành proxy có Bearer.

## 3. Trình tự chạy luồng đầu tiên

1. Kiểm tra `GET /health/live`, rồi `GET /health` để phân biệt API chưa chạy và storage bị lỗi.
2. Đăng ký nếu cần; chuyển sang chờ xác minh email. Đăng ký **không trả token**.
3. Đăng nhập; giữ cặp token, gọi `GET /users/me`, `GET /users/me/settings`, `GET /api-keys`.
4. Nếu chưa có key hoạt động, mở form BYOK; `POST /api-keys` xác thực key trước khi lưu.
5. **Chọn provider/model bằng `PATCH /users/me/settings` với `version` mới nhất**. Lưu key không tự đổi `default_provider`; `set_active` chỉ áp dụng cho key vừa lưu.
6. Content script lấy text trang và selection. Extension tạo `reading_session_id` riêng cho mỗi tab/ngữ cảnh đọc, kể cả hai tab cùng URL; lưu mapping trong extension-owned state, không tin ID từ DOM trang.
7. Quét text bằng `POST /ai/check-sensitive`; nếu không gọi được thì chặn gửi, giữ draft. Khi scan pass hoặc người dùng xác nhận override, mở `POST /ai/stream` từ Side Panel.
8. Lưu `conversation_id`/`message_id` từ `start` vào **ngữ cảnh gốc của request**; cập nhật token/citation/done đúng tab đó, kể cả người dùng đã chuyển tab.
9. Sau thành công, có thể tải messages/history và đồng bộ. Không tự gửi lại AI khi reconnect.

## 4. Đăng nhập, tài khoản và email

Tất cả path bên dưới đã bỏ prefix `/api/v1` cho ngắn. `?` trong tên field nghĩa là có thể bỏ; không đồng nghĩa chấp nhận `null`.

| Method/path | JSON request | Success thực tế |
|---|---|---|
| `POST /auth/register` | `{email, password, full_name?}` | 201, `data: User` kèm `verification_email_sent: boolean\|null` |
| `POST /auth/login` | `{email, password}` | 200, `data: TokenPair` |
| `POST /auth/refresh` | `{refresh_token}` | 200, `data: TokenPair` mới |
| `POST /auth/logout` | `{refresh_token}` + access Bearer | 204 |
| `POST /auth/verify-email/resend` | `{email?}`; gửi ít nhất `{}` | 200, `data: null`, `message` trung lập; auth tùy chọn, email được suy ra khi đã đăng nhập |
| `POST /auth/verify-email` | `{token}` | 200, `data: {verified: true}`, `message` ở top level |
| `POST /auth/forgot-password` | `{email}` | 200, `data: null`, `message` trung lập |
| `POST /auth/reset-password` | `{token, new_password}` | 200, `data: null`, `message`; thu hồi mọi phiên |
| `POST /auth/oauth/google` | `{id_token}` | 200, `data: TokenPair`; không nhận Google access token/code thay ID token |
| `POST /auth/oauth/github` | `{code}` | 200, `data: TokenPair`; code mới, dùng một lần |
| `GET /users/me` | Không body | 200, `data: User` |
| `PATCH /users/me` | `{full_name?, email?, current_password?}` | 200, `data: User` kèm `verification_email_sent` có thể null |
| `PATCH /users/me/password` | `{current_password, new_password}` | 200, `data: null`, `message`; giữ phiên hiện tại, thu hồi phiên khác |
| `DELETE /users/me` | `{confirmation: "DELETE_ACCOUNT", password?}` | 204; tài khoản có mật khẩu phải gửi `password` |

```ts
type UUID = string;
type ISODateTime = string;
type Provider = "openai" | "gemini" | "claude" | "custom"; // "custom" (BE-34): OpenAI-compatible endpoint tự khai báo qua base_url
type TargetLanguage = "vi" | "en" | "ja" | "zh" | "ko" | "fr" | "de" | "es";
interface TokenPair {
  access_token: string;
  refresh_token: string;
  token_type: "bearer";
  expires_in: number;
}
interface User {
  id: UUID;
  email: string;
  full_name: string | null;
  avatar_url: string | null; // Có trên response; không có API upload/update avatar.
  role: string;
  status: string;
  is_verified: boolean;
  created_at: ISODateTime;
  linked_accounts: string[];
}
```

- Register: email tối đa 255 ký tự sau normalize; `full_name` tối đa 150; password 8–72 **byte UTF-8**, không NUL. Login password 1–72 byte. Riêng `PATCH /users/me/password`, schema `new_password` còn yêu cầu ít nhất 8 ký tự, ngoài giới hạn 72 byte; validate cả hai khi làm form này. Không trim password hoặc ép chính sách bắt buộc chữ hoa/số mà backend không yêu cầu.
- `expires_in` là giá trị server trả; mặc định 900 giây, refresh mặc định 30 ngày. Không hardcode TTL thay response. Refresh grace 30 giây là cơ chế chống race, không phải cho phép nhiều context refresh tùy ý.
- `403 EMAIL_NOT_VERIFIED` chuyển tới chờ xác minh, không thử refresh. `verification_email_sent: true` chỉ cho biết email dispatch đã được cấu hình/khởi phát, không bảo đảm thư đã tới inbox.
- Token verify mặc định 24 giờ; reset 30 phút. Verify lại trên tài khoản đã verified có thể trả success trung lập. Không suy diễn response message trong `data.message`.
- Đổi email: mật khẩu hiện tại bắt buộc với password account; OAuth-only bỏ qua bước này. `PATCH` có thể trả `email` đang pending, `is_verified: false`; `GET /users/me` vẫn trả email đăng nhập cũ đến khi xác minh. Giữ phiên hiện tại, không tự logout vì `is_verified: false` trong quy trình đổi email. Chỉ địa chỉ pending hiện tại được hoàn tất; link của địa chỉ đã bị thay thế không áp dụng. Refetch profile sau verify.
- Logout lỗi `TOKEN_INVALID`/`REFRESH_TOKEN_MISMATCH` vẫn hoàn tất logout local; mismatch nghĩa là token khác session/user, không đơn thuần token đã rotate.
- Khi logout/chuyển tài khoản: abort requests, purge token/draft/cache/outbox/cursor và broadcast tới các context. Session expiry giữ draft cho cùng tài khoản; không hiển thị lại draft cũ cho tài khoản khác.

**Email link là dependency cần có trước khi demo đăng ký:** backend tạo URL `${APP_BASE_URL}/verify-email?token=...` và `/reset-password?token=...`. Extension-only không tự nhận được các link này. Cần trang HTTPS callback tối thiểu có gọi hai public API, hoặc cơ chế chuyển token vào extension được thiết kế riêng. Chưa có backend endpoint nhận deep-link callback cho extension; không giả định web portal đã tồn tại.

**OAuth chưa phải điều kiện bắt buộc cho luồng tích hợp đầu:** backend chỉ có một `GOOGLE_CLIENT_ID` dùng kiểm tra audience và một cặp GitHub client credential. Không mặc định rằng extension client và web client khác nhau đều được một deployment chấp nhận. Backend không có endpoint khởi tạo OAuth/state/PKCE, GitHub request không nhận `redirect_uri`/`code_verifier`. Cấu hình client/redirect, kiểm tra state/nonce trong browser flow và permission `identity` phải hoàn tất trước khi bật nút OAuth. Không nhúng client secret vào extension; dùng email/password để dựng luồng đầu khi cấu hình OAuth chưa sẵn sàng.

## 5. BYOK và settings

| Method/path | Request | Success |
|---|---|---|
| `GET /api-keys` | — | `data: ApiKeyMeta[]` |
| `POST /api-keys` | `{provider, api_key, base_url?, model?, set_active?: boolean}`; mặc định true. **BE-34:** `base_url` bắt buộc khi `provider: "custom"`, chỉ hợp lệ cho custom; `model` là model probe tùy chọn | 201, `data: ApiKeyMeta` (custom có thêm `base_url`); key 8–4096 ký tự |
| `POST /api-keys/test` | `{provider, api_key, base_url?, model?}` (**Live since BE-34**) | `data: {valid, message}`; probe provider/model **không lưu gì** — dùng cho nút "Test Key" |
| `POST /api-keys/{provider}/validate` | Không body | `data: {valid: true, message: string}`; kiểm tra key **đã lưu** |
| `DELETE /api-keys/{provider}` | — | 204; xóa provider mặc định đặt `default_provider = null`, tăng settings version |
| `GET /users/me/settings` | — | `data: Settings` |
| `PATCH /users/me/settings` | `{version, ...các field được sửa}` | `data: Settings` mới |

```ts
interface ApiKeyMeta {
  id: UUID; provider: Provider; key_hint: string; is_active: boolean;
  base_url?: string;           // chỉ có khi provider = "custom" (BE-34)
  last_validated_at: ISODateTime | null;
  created_at: ISODateTime; updated_at: ISODateTime;
}
interface AccessibilityProfile {
  dyslexia_font: boolean;
  font_size_delta: number; // integer -8..24
  line_spacing: number;   // 1..3
  bionic_reading: boolean;
  high_contrast: boolean;
}
interface Settings {
  id: UUID;
  default_provider: Provider | null; // Response nullable; PATCH không nhận null.
  default_model: string;
  target_language: TargetLanguage;
  ui_language: "vi" | "en";
  explanation_level: "simple" | "standard" | "expert";
  accessibility_profile: AccessibilityProfile;
  proactive_assistance_enabled: boolean;
  proactive_sensitivity: "low" | "medium" | "high";
  data_protection_mode: boolean;
  privacy_mode_enabled: boolean;
  persona: "general" | "student" | "researcher" | "accessibility" | "language_learner"; // BE-35, default "general"
  dwell_tracking_enabled: boolean;  // BE-35, default true
  gaze_assist_enabled: boolean;     // BE-35, default false — placeholder cho gaze-adaptive (chưa implement client)
  // BE-38 (Live): on-demand page re-render (pretext Reader overlay, ADR-024).
  // `rerender_enabled` gates the on-page Re-render button (KHÔNG auto-apply);
  // `rerender_config` là toàn bộ tham số @chenglou/pretext, exposed verbatim
  // (owner decision 18/12 — KHÔNG map lên accessibility_profile). Optional
  // để hydrate sạch record từ BE < BE-38.
  rerender_enabled?: boolean;       // default false
  rerender_config?: RerenderConfig; // default: OpenDyslexic, 16px, ls 0, lh 1.5, bionic 0.4, 640px, normal
  blacklisted_domains: string[];
  version: number;
  updated_at: ISODateTime;
}
// BE-38 `RerenderConfig`:
//   font_family: "OpenDyslexic" | "system_sans" | "system_serif" (default "OpenDyslexic")
//   font_size: 12..28 px (16) · letter_spacing: -0.5..4 px (0) · line_height: multiplier (1.5; preset 1.5/1.75/2.0)
//   bionic: boolean (true) · bionic_ratio: 0.1..0.6 (0.4) · column_width: 320..800 px (640)
//   word_break: "normal" | "keep-all" ("normal") — whiteSpace pin trong code; RTL paragraph bị skip.
// (personalization_consent ĐÃ BỊ XÓA — migration 0019_drop_consent, owner decision 18/12.)
type SettingsPatch = { version: number } & Partial<Omit<Settings, "id" | "version" | "updated_at" | "default_provider">> & {
  default_provider?: Provider;
};
```

Không gửi `id`/`updated_at` trong PATCH. Các field được gửi không chấp nhận null. `version >= 1` bắt buộc; stale version trả `409 SETTINGS_VERSION_CONFLICT` với `server_record`, `client_version`. Refetch rồi để người dùng xác nhận thay đổi, không ghi đè tự động. Nếu chỉ đổi provider, backend chọn model mặc định của provider mới. Accessibility object có defaults trong schema: gửi **đầy đủ profile sau khi merge với state hiện tại** để tránh reset các field bị bỏ về default. Blacklist tối đa 100 hostname/pattern, mỗi mục tối đa 255 ký tự, không URL, không `/` hoặc `:`.

Model picker **không có `GET /models`** và **không còn whitelist model (BE-34)**: BE chấp nhận bất kỳ chuỗi model nào (1–100 ký tự) cho `model` khai báo trong request, dispatch thẳng upstream. Model lạ/không khả dụng sẽ bị upstream từ chối và trả về `502 UPSTREAM_AI_ERROR` (không còn `400 UNSUPPORTED_MODEL`). Provider `custom` không có model mặc định: switch `default_provider` sang `"custom"` trong PATCH mà không gửi `default_model` trả `422 VALIDATION_ERROR` trên field `default_model`. Nhiều provider có thể đồng thời có key active; `set_active` không phải chọn provider mặc định.

## 6. Request AI, tab binding và SSE

```ts
interface AIStreamRequest {
  task: "explain" | "summarize" | "translate" | "simplify" | "chat";
  page_url: string; // bắt buộc, <=8192 ký tự, http/https/file; BE không fetch URL
  reading_session_id?: UUID | null;
  tab_id?: number | null;
  conversation_id?: UUID | null;
  page_title?: string | null; // <=500 ký tự
  selected_text?: string;    // mặc định "", <=10000 byte UTF-8
  page_content?: string;     // mặc định "", <=102400 byte UTF-8
  content_type?: "html_article" | "pdf_text"; // mặc định html_article
  user_prompt?: string;      // mặc định "", <=2000 byte UTF-8
  target_language?: TargetLanguage | null;
  provider?: Provider | null;
  model?: string | null;     // khi có: 1..100 ký tự; không còn whitelist (BE-34) — model lạ trả 502 UPSTREAM_AI_ERROR
  bypass_protection?: boolean; // mặc định false
  ephemeral_history?: Array<{role: "user" | "assistant"; content: string}>;
}
```

Extension luôn gửi UUID `reading_session_id` và `tab_id` của **tab nguồn** dù schema cho phép bỏ. Backend dùng `reading_session_id` và `page_url` để kiểm tra binding; `tab_id` không thay thế được session ID. Ít nhất một trong selection/page_content/user_prompt phải có text không trắng; summarize/translate/simplify còn yêu cầu source selection hoặc page_content. Selection dùng `content_type: "html_article"`; không có enum `selection`. PDF chỉ gửi text, không multipart/binary; file URL cần khả năng truy cập file do browser/user cho phép.

Mở mới: bỏ `conversation_id`. Tiếp tục: gửi ID nhận từ `start` và đúng binding. Mở từ lịch sử: `POST /ai/conversations/{id}/bind` với `{reading_session_id, page_url}`; success `data: {conversation_id, reading_session_id, is_bound: true}`. URL không khớp trả `400 TAB_CONTEXT_MISMATCH`; đang stream trả `409 CONVERSATION_BUSY`; thiếu Redis coordination trả `503 SERVICE_DEGRADED`. Hai tab cùng URL vẫn là hai ngữ cảnh độc lập. Đổi URL/SPA navigation phải invalidate extraction và context trước request tiếp theo.

Ví dụ request đầu, **chưa phải dữ liệu trả từ server live**:

```json
{
  "task": "explain",
  "page_url": "https://example.com/article",
  "page_title": "Bài đọc",
  "reading_session_id": "7694e4e8-3c9c-4a4b-9fb5-748e21c7af73",
  "tab_id": 42,
  "content_type": "html_article",
  "page_content": "Đoạn đầu của bài đọc.\nĐoạn thứ hai giải thích khái niệm.",
  "selected_text": "khái niệm",
  "user_prompt": "Giải thích khái niệm này trong bài.",
  "target_language": "vi",
  "bypass_protection": false
}
```

Dùng `fetch` POST với JSON, Bearer và `Accept: text/event-stream`; không dùng `EventSource`. Kiểm tra HTTP status/content-type **trước** khi đọc body. Preflight/auth/binding lỗi có thể trả JSON 4xx/5xx trước stream; sau HTTP 200, lỗi là `event: error`, không đổi HTTP status nữa.

| Event | JSON data | Ý nghĩa |
|---|---|---|
| `start` | `{conversation_id, message_id}` | ID assistant message; Privacy Mode cũng có ID nhưng không có bản ghi DB tương ứng |
| `token` | `{content: string, index: number}` | Chunk index từ 0; append theo stream, không giả định một chunk là một từ/token model |
| `citation` | `{source_id: string, text_snippet: string, is_grounded: boolean, confidence: number\|null}` | Hiện phát sau các text chunks; `confidence` hiện luôn null |
| `done` | `{message_id, finish_reason: "stop"\|"length", provider, model, total_tokens: number\|null, input_tokens: number\|null, output_tokens: number\|null, is_grounded, uncertainty_flag, grounding_notes: string\|null}` | Terminal success; null usage không phải 0 |
| `error` | `{code, detail, field?, ...metadata}` | Terminal failure; giữ text đã nhận, không coi là done |
| Comment | `: hb` rồi dòng trống | Heartbeat khoảng 8 giây; không phải JSON/event business |

Reader phải dùng incremental `TextDecoder`, buffer frame qua nhiều network chunk, hỗ trợ LF/CRLF, bỏ comment, xử lý frame chưa đủ và `data:` nhiều dòng; không JSON-parse từng network chunk. Một request có terminal `done` hoặc `error`; EOF thiếu terminal là interrupted. Reset idle watchdog khi nhận bất kỳ byte; policy FE hiện có dùng 30 giây không byte để abort và báo mất kết nối. Backend có heartbeat, stall budget khoảng 45 giây và total budget 180 giây; không dùng timeout tổng 30 giây để cắt stream đang hoạt động.

`finish_reason: "length"` vẫn là done nhưng phải đánh dấu bị cắt ngắn. `PERSISTENCE_FAILED` giữ nguyên output và nút Copy, ghi “Chưa lưu”; không có API retry-save. Stop gọi AbortController; disconnect có thể lưu partial best-effort ở normal mode, không bảo đảm reload luôn lấy lại được. Không có resume/event offset API; Retry do người dùng bấm tạo request mới, assistant message mới và có thể thêm user turn mới, không nối vào partial cũ. Nếu request đầu đã nhận `start`, dùng conversation ID đó khi retry trong normal mode. Giữ context snapshot nếu vẫn còn ở cùng nguồn; nếu nguồn đã đổi thì yêu cầu người dùng xác nhận và tạo context phù hợp.

**Citation không phải DOM selector hoặc chứng minh đúng sự thật.** Backend đánh số `p-1`, `p-2` từ các dòng source không trắng, có thể đánh số lại sau source reduction. Không map `p-N` trực tiếp vào node `<p>` thứ N của trang. Giữ snapshot text/DOM mapping của request, đối chiếu thêm `text_snippet`; nếu không map chắc chắn hoặc trang đã đổi thì vô hiệu hóa thao tác nhảy nguồn. `is_grounded` hiện là heuristic kiểm tra citation ID, không xác minh ngữ nghĩa; không hiển thị “AI đã được chứng minh đúng”.

## 7. Privacy, proactive và feedback

| Operation | Request | Response/hành vi |
|---|---|---|
| `POST /ai/check-sensitive` | `{text}`; tối đa 150000 ký tự | `data: {is_sensitive, detected_types: string[], redacted_preview, blocked_by_policy}`; text trắng hiện trả 200; không nhận page_url |
| `POST /ai/proactive-suggest` | `{page_url, paragraph_text, dwell_time_seconds, bypass_protection?}` | Không có hint: `data: {has_suggestion:false}`; có hint: thêm `suggestion_type:"key_concept"`, `hint`, `suggested_action:"explain"`, `insight?` |
| `POST /ai/proactive/dismiss` | `{page_url}` | 204; suppress insight domain 24h |
| `POST /ai/feedback` | `{message_id, rating:"helpful"\|"unhelpful", report_reason?, comment?}` | 201; `data:{id,message_id,rating,report_reason,comment,created_at,updated_at}`; upsert rating trên assistant message của mình; `report_reason`: inaccurate/hallucination/harmful/other, comment <=4000 ký tự |

Scan tất cả text sắp gửi, bao gồm source/selection/prompt/private history; nếu tổng text vượt giới hạn scan, chia phần và tổng hợp kết quả, không bỏ qua phần dư. Backend vẫn quét lại context cuối cùng (kể cả persisted history); scan pass không bảo đảm request AI được admit. Domain blacklist được enforce trên request có URL; `/check-sensitive` chỉ kiểm tra text. Khi scan lỗi/network timeout: fail closed. Sensitive block chỉ có override `bypass_protection: true` sau xác nhận rõ ràng **cho request đó**; domain blacklist không bypass được. Backend hiện ghi operational log cho override, không trả audit record riêng cho FE.

Privacy Mode là settings phía server, không phải flag `privacy_mode` trên request. Stream không lưu conversation/messages; `ephemeral_history` chỉ được dùng khi private, tối đa 10 turns và 16384 byte khi backend JSON serialize (dành headroom cho dấu cách/escaping). IDs private không dùng cho message history/bind/feedback; ẩn feedback. Usage aggregate và telemetry vận hành vẫn có thể ghi; không mô tả Privacy Mode là “không có bất kỳ metadata nào”. Explicit highlights vẫn được lưu nếu người dùng chủ động lưu; đọc history tự động bị skip.

Proactive: paragraph 1–20000 ký tự, dwell integer 0–3600 giây; không gửi `paragraph_hash` (backend tự tính, field lạ bị reject). Backend sensitivity low/medium/high dùng ngưỡng 45/25/15 giây, dedup paragraph 300 giây. Client vẫn cần inactivity guard/cooldown theo UI spec; không tự thực hiện suggested action. `insight?: {domain_difficulty:"medium"|"high", suggested_action:"quiz"}` chỉ có khi consent và tín hiệu đủ mạnh, giới hạn mặc định 2/domain/window 24h và không đang bị dismiss. Thiếu `insight` là trường hợp bình thường.

## 8. Quiz

| Method/path | Request/query | `data` |
|---|---|---|
| `POST /quiz/generate` | `{page_url, page_text, page_title?, bypass_protection?}` | `{quiz_id, questions:[{question_id:number, question_text, options:string[]}]}` |
| `POST /quiz/{quiz_id}/submit` | `{answers:{"1":0,"2":3,"3":1}}` (ví dụ; dùng đúng IDs đã nhận) | `{score:number, total:number, review:[{question_id, selected_option, correct_option, is_correct, explanation}]}` |
| `GET /quiz` | page=1, page_size=50, from/to cùng có hoặc cùng bỏ, domain?, status=submitted/unsubmitted/all | Page gồm `{id,page_url,page_title,total_questions,score:number\|null,is_submitted,created_at,submitted_at:string\|null}` |
| `GET /quiz/stats` | **bắt buộc** `from`, `to` | `{days:[{date,attempts,avg_score}],overall:{total_submitted,avg_score}}` |
| `GET /quiz/{quiz_id}` | — | `{id,page_url,page_title,is_submitted,created_at,submitted_at,questions,score,total}` |

Source quiz ít nhất 20 từ tách bằng whitespace và tối đa 102400 byte. Backend trả 3–5 câu, mỗi câu 4 lựa chọn. `question_id` là số, key của `answers` là chuỗi của ID đó; value phải integer 0–3, không string/boolean. `score` từ submit là **số câu đúng**, không phải phần trăm; `avg_score` trong stats là trung bình tỷ lệ đúng (0–1). Detail trước submit giấu correct_option/explanation; sau submit mới thêm chúng cùng selected_option/is_correct vào từng question.

Mỗi quiz chỉ chấm một lần; `400 QUIZ_ALREADY_SUBMITTED` khóa đáp án, không tạo retry ngầm. `422 INVALID_ANSWER_SET` là tập ID thiếu/thừa/sai; value sai kiểu/range là `422 VALIDATION_ERROR`, chưa tiêu thụ attempt. Quiz private chỉ ở Redis khoảng 30 phút: không xuất hiện trong GET history/detail, nhưng submit vẫn hoạt động khi cache còn; hết hạn trả 404, Redis outage trả 503. Không bỏ đáp án local khi lỗi tạm thời.

## 9. Conversation, lịch sử và highlights

| Method/path | Request/query | Success |
|---|---|---|
| `GET /conversations` | page=1, page_size=20, search? <=255 | Page<Conversation> |
| `GET /conversations/{id}/messages` | page=1, page_size=50, order=asc/desc (mặc định asc) | Page<Message> |
| `PATCH /conversations/{id}` | `{title}` 1–255 ký tự; **không version** | Conversation version mới |
| `DELETE /conversations/{id}` | — | 204; busy trả 409 |
| `DELETE /conversations` | — | `{data:{deleted_count,skipped_streaming}}`; không xóa history |
| `POST /reading/history` | `{page_url,page_title?,reading_time_seconds?,cached_summary?}` | 201 + HistoryItem; policy skip: 200 + `data:null`, `message` |
| `GET /reading/history` | page=1, page_size=20, search?, from?, to?, domain? | Page<HistoryItem>; from/to phải đi cùng nhau |
| `DELETE /reading/history` | — | 204; đồng thời anonymize URL conversation hiện có, không xóa hội thoại |
| `GET /reading/history/stats` | from?, to? (theo bounded UTC range) | `{articles_count,total_reading_time_seconds,top_domains:[{domain,visits,reading_time_seconds}],recent:[HistoryItem không cached_summary]}` |
| `POST /reading/highlights` | `{page_url,highlighted_text,user_note?,color?}` | 201 + Highlight |
| `GET /reading/highlights` | page=1, page_size=20, page_url? | Page<Highlight>; không có from/to/domain filter |
| `PATCH /reading/highlights/{id}` | `{user_note?,color?}`; ít nhất một field, **không version** | Highlight version mới |
| `DELETE /reading/highlights/{id}` | — | 204, tombstone |

```ts
interface Conversation {
  id: UUID; title: string; page_url: string | null; page_title: string | null;
  reading_session_id: UUID | null; version: number; is_deleted: boolean;
  created_at: ISODateTime; updated_at: ISODateTime;
}
interface Message {
  id: UUID; sender_role: string; content: string; selected_context: string | null;
  provider_used: string | null; model_used: string | null;
  is_grounded: boolean; uncertainty_flag: boolean; grounding_notes: string | null;
  created_at: ISODateTime;
}
interface HistoryItem {
  id: UUID; page_url: string; page_title: string | null; cached_summary: string | null;
  reading_time_seconds: number; visited_at: ISODateTime;
}
interface Highlight {
  id: UUID; page_url: string; highlighted_text: string; user_note: string | null;
  color: "yellow" | "green" | "blue" | "pink";
  version: number; is_deleted: boolean; created_at: ISODateTime; updated_at: ISODateTime;
}
```

Không có `GET /conversations/{id}` hoặc REST `POST /conversations`; tạo hội thoại online qua AI stream (sync create là đường riêng). Không có `message_count`, không có `is_bookmarked` trong response hiện tại. Message history không trả danh sách citation riêng: khi reload không giả định có đủ citation metadata như live SSE.

History upsert theo URL, đọc lại vẫn 201; `reading_time_seconds` 0–86400, `cached_summary` <=100000 ký tự. Không gửi raw pointer/scroll events. Highlight text 1–10000 ký tự, note <=10000, default color yellow; giới hạn mặc định 200 highlight/page. `user_note:null` dùng xóa note; không gửi `color:null` (schema cho qua nhưng không phải màu hợp lệ để lưu DB). REST rename/edit không có optimistic version; dùng sync khi cần version-aware offline edits.

## 10. Đồng bộ offline

`POST /sync/pull` body `{cursor:null,limit:100}` cho full pull; tiếp tục với `next_cursor` đến `has_more:false`. `limit` 1–100; cursor <=2048 ký tự, opaque và gắn user. Response:

```ts
interface SyncPage {
  updated_conversations: Conversation[];
  updated_highlights: Highlight[];
  updated_settings: Settings | null; // một object hoặc null, không phải array
  total_items_in_page: number;
  has_more: boolean;
  next_cursor: string;
}
type SyncMutation = {
  entity_type: "conversation" | "highlight" | "settings";
  entity_id: UUID;
  payload?: Record<string, unknown>;
} & (
  | {action: "create"; base_version?: never}
  | {action: "update" | "delete"; base_version: number}
);
```

`POST /sync/push` body `{mutations: SyncMutation[]}`, 1–100 mutations và tối đa 262144 byte theo cách backend JSON serialize (để headroom khi chia batch). Success `{data:{mutations:[{entity_type,record}]}}`; apply server version vào local cache.

| Entity | create | update | delete |
|---|---|---|---|
| conversation | Client UUID mới; payload title, page_url?, page_title?, reading_session_id? | Chỉ title | payload `{}` |
| highlight | Client UUID mới; payload như HighlightCreate | Chỉ user_note/color | payload `{}` |
| settings | Không hỗ trợ | Các field settings cho phép, không version/id/updated_at trong payload | Không hỗ trợ |

Create phải bỏ `base_version`; update/delete bắt buộc >=1. Envelope lỗi/oversize là 422; lỗi mutation bên trong thường là `400 INVALID_SYNC_MUTATION`; normalization settings có thể giữ `INVALID_PROVIDER_MODEL_PAIR`. Toàn batch là transaction: khi một mutation lỗi, không xóa các mutation còn lại khỏi outbox như thể đã được áp dụng. Conflict 409 có thể có `server_record` và `client_version`; không luôn có metadata trong concurrent-update fallback.

Tombstone `is_deleted:true` phải xóa local entity, không tự phục sinh. Cursor expired 410: giữ outbox/draft, rebuild staging cache bằng full pull rồi giải quyết conflict; không purge toàn bộ dữ liệu người dùng. Cursor user khác/malformed: 400, bỏ cursor sai và rebuild cho user hiện tại. Có thể nhận 503 + `Retry-After:2` khi lock timeout. Không decode/repair cursor.

Sync chỉ chứa conversations/highlights/settings; messages, reading history, quiz, usage, feedback và API key **không** nằm trong pull. Không auto-bind conversation từ sync. Dùng một writer cho outbox giữa các extension contexts, giới hạn 500 pending theo ADR hiện có; đầy thì từ chối enqueue mới với thông báo, không drop dữ liệu cũ. Không enqueue AI stream/quiz generation để phát lại khi online.

## 11. API bổ sung và ngoài phạm vi extension ban đầu

- `GET /users/me/usage?period=day|month&from=...&to=...`: `data:{period,items:[{date,provider,model,request_count,input_tokens,output_tokens}]}`; period mặc định day. Nếu chỉ có from hoặc to, backend dùng ngày đó làm cả hai đầu. Đây là daily rows; client group nếu cần biểu đồ.
- `GET /users/me/reading-insights?from=...&to=...`: `data:{items:[{domain,avg_quiz_score:number|null,quiz_trend:"improving"|"stable"|"declining",assist_request_rate,difficulty_signal:"none"|"low"|"medium"|"high",sample_size,has_sufficient_data}]}`. Đọc insight không cần consent; thiếu dữ liệu phải hiển thị empty state.
- Các bounded date range dùng UTC và tối đa 366 ngày theo kiểm tra `(to-from).days`; không áp một default range chung cho mọi endpoint.
- `GET /users/me/export`: download JSON `{data:{exported_at,profile,settings,reading_history,highlights,conversations,quiz_records,ai_feedback,size_warning?}}`; profile/conversations trong bundle là projection riêng, không cast sang User/Conversation đầy đủ. Không có token/key trong bundle. Cảnh báo kích thước không phải hard cap; dùng file download, không render toàn bộ JSON trong panel.
- `/admin/*` đã có backend nhưng chưa cần UI trong extension đầu tiên; toàn bộ route admin vẫn được liệt kê ở phụ lục để không nhầm là chưa tồn tại. Không có endpoint upload PDF, remote page fetch, client telemetry ingestion, model discovery, resume stream, retry-save, hay role promotion API.

## 12. Lỗi và retry: xử lý theo operation

| HTTP / code | Hành vi extension |
|---|---|
| 401 `INVALID_CREDENTIALS` | Lỗi form login/current password; không refresh/purge chỉ vì status 401 |
| 401 `TOKEN_EXPIRED` | Single-flight refresh; chỉ replay read an toàn một lần. AI stream/generate/proactive và mutation không tự replay |
| 401 `TOKEN_INVALID`, `UNAUTHORIZED` | Auth recovery tối đa một lần khi phù hợp; refresh thất bại thì yêu cầu login, không loop |
| 401 `REFRESH_TOKEN_EXPIRED`, `REFRESH_TOKEN_REVOKED`, `USER_SUSPENDED` | Kết thúc phiên; không thử refresh vô hạn; broadcast reset auth |
| 403 `EMAIL_NOT_VERIFIED` | Verify-pending + resend; không coi là token expired |
| 400 `NO_ACTIVE_API_KEY`, `KEY_VALIDATION_FAILED` | Mở BYOK; lỗi key mới không xóa key cũ đã lưu |
| SSE `UPSTREAM_KEY_INVALID` | Giữ partial, báo key bị từ chối, mở Options; không auto-delete key |
| 400 `INVALID_PROVIDER_MODEL_PAIR` (chỉ custom thiếu `base_url`), `422 VALIDATION_ERROR` (custom thiếu `default_model` khi switch provider), `UNSUPPORTED_PROVIDER`, `UNSUPPORTED_LANGUAGE` | Lỗi chọn cấu hình; không gửi lại payload y hệt |
| 400 `SENSITIVE_DATA_DETECTED`, `DOMAIN_BLOCKED_BY_PRIVACY` | Modal policy theo §7; không auto-send |
| 400 `TAB_CONTEXT_MISMATCH`, 409 `CONVERSATION_BUSY` | Bind rõ ràng hoặc tạo context mới; không chuyển stream sang tab hiện tại |
| 409 `SETTINGS_VERSION_CONFLICT`, `SYNC_CONFLICT` | Giữ thay đổi local, refetch và giải quyết conflict |
| 422 `VALIDATION_ERROR`, `INVALID_ANSWER_SET`, `UNREPRESENTATIVE_SOURCE` | Field/source error; không auto-retry |
| 429 `RATE_LIMIT_EXCEEDED`, `STREAM_CONCURRENCY_EXCEEDED` | Honor Retry-After nếu có; disable thao tác theo countdown, giữ draft |
| 502 `UPSTREAM_QUOTA_EXCEEDED`, `UPSTREAM_AI_ERROR`; 504 `UPSTREAM_AI_TIMEOUT` | Báo lỗi provider, giữ text/answers; retry do người dùng quyết định |
| 503 `REFRESH_TEMPORARILY_UNAVAILABLE` | Refresh-only retry tối đa 2 lần theo Retry-After; giữ token/draft nếu vẫn tạm lỗi; không phát lại AI |
| 503 `SERVICE_DEGRADED` | Giữ outbox/answers/draft, manual retry; bind/private quiz có thể chưa hoạt động |
| 500 `PERSISTENCE_FAILED` | “Chưa lưu” + Copy; không giả định response đã có trong history |
| 404 resource ownership/absence | Không tiết lộ user khác; refresh list/hiện không còn tồn tại |
| Code chưa biết / JSON lỗi / response không phải JSON | Generic error an toàn + request ID, không crash; log code/status không log body/source/token |

Mặc định limiter trong config: auth 20/phút, AI 30/phút, API thường 120/phút; export thêm 5/phút. Routing limiter hiện xếp toàn bộ `/ai/*` vào AI bucket (kể cả check-sensitive/feedback/bind/dismiss); quiz POST dùng AI, quiz GET dùng API. Auth public login/register/oauth/refresh dùng client IP. Email resend/forgot/admin reset-link chia budget mặc định 3/giờ/email. Bình thường tối đa 2 stream đồng thời/user qua Redis; suy giảm Redis có policy khác, không dùng client guard thay kiểm tra server.

## 13. Điều kiện nghiệm thu luồng extension đầu tiên

- [ ] Fresh install khởi động được khi chưa có token; login/refresh/logout không leak sang content script.
- [ ] Email verification/reset có callback thực tế; không hiển thị “đã gửi thành công” chỉ dựa trên registration 201.
- [ ] BYOK add/replace/delete + chọn provider/model đúng version; invalid replacement giữ key cũ.
- [ ] Explain/summarize/translate/simplify/chat gửi đúng byte limit; không tự fetch trang ở backend.
- [ ] SSE xử lý split UTF-8/frame/heartbeat, JSON handshake error, error sau HTTP 200, EOF thiếu terminal, Stop và length truncation.
- [ ] Đổi tab khi đang stream vẫn cập nhật tab gốc; hai tab cùng URL độc lập; URL đổi invalidate source; mở history cần bind.
- [ ] Privacy Mode không dùng IDs ephemeral để fetch history/feedback; normal/private quiz chấm đúng một lần.
- [ ] Offline/reconnect giữ draft nhưng không tự gửi AI; account switch purge cache/outbox/cursor của account cũ.
- [ ] REST 204 không parse JSON; settings conflict, sync rollback/tombstone/expired cursor có UI phục hồi.

Các checkbox là tiêu chí triển khai sắp tới, **chưa đánh dấu đã hoàn thành**. Đối chiếu thêm [roadmap FE](../development/tasks.md) và [status](../development/implementation-status.md).

## 14. Nguồn đối chiếu và cách cập nhật

- [Router registration](../../../ReadHead-BE/app/routers/router.py), [schemas](../../../ReadHead-BE/app/schemas/responses.py), [request validation](../../../ReadHead-BE/app/schemas/common.py).
- [Auth](../../../ReadHead-BE/app/services/auth_service.py), [profile/settings](../../../ReadHead-BE/app/services/user_service.py), [key vault](../../../ReadHead-BE/app/services/api_key_service.py).
- [AI/SSE](../../../ReadHead-BE/app/services/ai_service.py), [grounding](../../../ReadHead-BE/app/core/ai/grounding.py), [privacy](../../../ReadHead-BE/app/services/privacy_service.py), [quiz](../../../ReadHead-BE/app/services/quiz_service.py), [sync](../../../ReadHead-BE/app/services/sync_service.py).
- [Middleware/limiter](../../../ReadHead-BE/app/core/middleware.py), [config](../../../ReadHead-BE/app/core/config.py), [email link generation](../../../ReadHead-BE/app/services/email_service.py).

Khi backend đổi: cập nhật commit/date, request/response/error/limit liên quan, inventory route, contract matrix và SSE doc trong cùng thay đổi. Nếu source khác yêu cầu mong muốn, ghi rõ hành vi hiện tại và gap; không tự bổ sung API chưa có. Phụ lục là inventory tĩnh lấy từ AST router, không thay thế OpenAPI runtime. Chưa export OpenAPI live trong môi trường khảo sát này vì thiếu dependency backend/storage.

## 15. Inventory toàn bộ 58 HTTP operations

Mọi path bên dưới có prefix `/api/v1`. `Public` không cần Bearer; `Optional` chỉ resend verification; `User` cần active user/session; `Admin` thêm role admin. Status success đọc từ router; health và history record có status động như chú thích. Các API admin không phải phạm vi UI extension đầu tiên.

| Method | Path | Auth | Body schema | Success HTTP | Response |
|---|---|---|---|---|---|
| `GET` | `/health` | Public | `—` | 200 / 503 | `raw JSON` |
| `GET` | `/health/live` | Public | `—` | 200 | `raw JSON` |
| `POST` | `/auth/register` | Public | `UserRegisterRequest` | 201 | `Envelope[UserWithVerificationResponse]` |
| `POST` | `/auth/login` | Public | `UserLoginRequest` | 200 | `Envelope[TokenResponse]` |
| `POST` | `/auth/oauth/google` | Public | `GoogleAuthRequest` | 200 | `Envelope[TokenResponse]` |
| `POST` | `/auth/oauth/github` | Public | `GitHubAuthRequest` | 200 | `Envelope[TokenResponse]` |
| `POST` | `/auth/refresh` | Public | `TokenRefreshRequest` | 200 | `Envelope[TokenResponse]` |
| `POST` | `/auth/logout` | User | `TokenRefreshRequest` | 204 | `empty` |
| `POST` | `/auth/verify-email/resend` | Optional | `VerifyEmailResendRequest` | 200 | `Envelope[None]` |
| `POST` | `/auth/verify-email` | Public | `VerifyEmailRequest` | 200 | `Envelope[dict]` |
| `POST` | `/auth/forgot-password` | Public | `ForgotPasswordRequest` | 200 | `Envelope[None]` |
| `POST` | `/auth/reset-password` | Public | `ResetPasswordRequest` | 200 | `Envelope[None]` |
| `GET` | `/users/me` | User | `—` | 200 | `Envelope[UserResponse]` |
| `PATCH` | `/users/me/password` | User | `PasswordChangeRequest` | 200 | `Envelope[None]` |
| `PATCH` | `/users/me` | User | `UserUpdateRequest` | 200 | `Envelope[UserWithVerificationResponse]` |
| `GET` | `/users/me/usage` | User | `—` | 200 | `Envelope[UsageResponse]` |
| `DELETE` | `/users/me` | User | `AccountDeleteRequest` | 204 | `empty` |
| `GET` | `/users/me/reading-insights` | User | `—` | 200 | `Envelope[ReadingInsightsResponse]` |
| `GET` | `/users/me/export` | User | `—` | 200 | `JSON attachment` |
| `GET` | `/users/me/settings` | User | `—` | 200 | `Envelope[UserSettingResponse]` |
| `PATCH` | `/users/me/settings` | User | `UserSettingUpdateRequest` | 200 | `Envelope[UserSettingResponse]` |
| `GET` | `/api-keys` | User | `—` | 200 | `Envelope[list[ApiKeyResponse]]` |
| `POST` | `/api-keys` | User | `ApiKeyCreateRequest` | 201 | `Envelope[ApiKeyResponse]` |
| `POST` | `/api-keys/test` | User | `ApiKeyTestRequest` | 200 | `Envelope[probe JSON]` (**Live since BE-34**) |
| `DELETE` | `/api-keys/{provider}` | User | `—` | 204 | `empty` |
| `POST` | `/api-keys/{provider}/validate` | User | `—` | 200 | `service JSON` |
| `POST` | `/ai/check-sensitive` | User | `SensitiveCheckRequest` | 200 | `service JSON` |
| `POST` | `/ai/stream` | User | `AiStreamRequest` | 200 | `SSE` |
| `POST` | `/ai/proactive-suggest` | User | `ProactiveSuggestRequest` | 200 | `service JSON` |
| `POST` | `/ai/proactive/dismiss` | User | `ProactiveDismissRequest` | 204 | `empty` |
| `POST` | `/ai/feedback` | User | `AiFeedbackCreateRequest` | 201 | `service JSON` |
| `POST` | `/ai/conversations/{id}/bind` | User | `BindRequest` | 200 | `service JSON` |
| `GET` | `/conversations` | User | `—` | 200 | `Envelope[PageData[ConversationResponse]]` |
| `GET` | `/conversations/{id}/messages` | User | `—` | 200 | `Envelope[PageData[MessageResponse]]` |
| `DELETE` | `/conversations/{id}` | User | `—` | 204 | `empty` |
| `DELETE` | `/conversations` | User | `—` | 200 | `Envelope[BulkDeleteResponse]` |
| `PATCH` | `/conversations/{id}` | User | `ConversationRenameRequest` | 200 | `Envelope[ConversationResponse]` |
| `POST` | `/reading/history` | User | `ReadingHistoryCreate` | 201 / 200 | `Envelope[ReadingHistoryResponse \| None]` |
| `GET` | `/reading/history` | User | `—` | 200 | `Envelope[PageData[ReadingHistoryResponse]]` |
| `GET` | `/reading/history/stats` | User | `—` | 200 | `Envelope[ReadingStatsResponse]` |
| `DELETE` | `/reading/history` | User | `—` | 204 | `empty` |
| `POST` | `/reading/highlights` | User | `HighlightCreate` | 201 | `Envelope[HighlightResponse]` |
| `GET` | `/reading/highlights` | User | `—` | 200 | `Envelope[PageData[HighlightResponse]]` |
| `DELETE` | `/reading/highlights/{id}` | User | `—` | 204 | `empty` |
| `PATCH` | `/reading/highlights/{id}` | User | `HighlightPatchRequest` | 200 | `Envelope[HighlightResponse]` |
| `POST` | `/quiz/generate` | User | `QuizGenerateRequest` | 200 | `service JSON` |
| `POST` | `/quiz/{quiz_id}/submit` | User | `QuizSubmitRequest` | 200 | `service JSON` |
| `GET` | `/quiz` | User | `—` | 200 | `service JSON` |
| `GET` | `/quiz/stats` | User | `—` | 200 | `service JSON` |
| `GET` | `/quiz/{quiz_id}` | User | `—` | 200 | `service JSON` |
| `POST` | `/sync/pull` | User | `SyncPullRequest` | 200 | `service JSON` |
| `POST` | `/sync/push` | User | `SyncPushRequest` | 200 | `service JSON` |
| `GET` | `/admin/telemetry` | Admin | `—` | 200 | `service JSON` |
| `GET` | `/admin/users` | Admin | `—` | 200 | `service JSON` |
| `PATCH` | `/admin/users/{id}/status` | Admin | `UserStatusUpdateRequest` | 200 | `service JSON` |
| `POST` | `/admin/users/{id}/send-reset-link` | Admin | `—` | 200 | `Envelope[None]` |
| `GET` | `/admin/feedback` | Admin | `—` | 200 | `service JSON` |
| `GET` | `/admin/audit-logs` | Admin | `—` | 200 | `service JSON` |

## Named profile onboarding (2026-12-05)

Public `POST /api/v1/profiles` is active only in development User-ID mode (49 active operations; legacy JWT mode still 58). Request `{full_name, profile_id?}`: trimmed name 1–150, no NUL, optional UUID v4 for idempotent setup. Returns `201 Envelope<User>`. Creates role user + settings atomically, without password/AuthSession/email dispatch; internal reserved email is unverified. Names do not identify an existing user. Same active profile ID/name can be retried; conflicting IDs return `409 PROFILE_ID_CONFLICT`. Creation is auth-bucket IP-limited (default 20/min), regardless of supplied X-User-ID. See [shared backend](../development/shared-backend-and-onboarding.md).
