# ReadHead FE Spec v2 — Kiến trúc trang & tính năng FE (bản hợp nhất owner 2026-12-07)

> **Trạng thái:** Spec mới do owner định nghĩa, **thay thế cấu trúc trang/tab trong `ui/extension-surfaces.md` và `ui/web-dashboard.md`** (bản spec v2 này là nguồn chuẩn cho cấu trúc trang).
> Docs cũ vẫn giữ giá trị tham chiếu cho **logic nền**: error states auth, mã lỗi BE (`../api/backend-contract.md`), SSE streaming (`../api/sse-streaming.md`), sync/conflict, hành vi privacy — những phần này không đổi.

---

## A. Web Portal

### 1. Đăng ký (`/register`)
- OAuth **Google + GitHub**, hoặc email + mật khẩu + xác thực mail
- Verify-pending view + resend (giới hạn 3/giờ)
- Error states giữ nguyên docs cũ: anti-enumeration (`409`), rate-limit countdown (`429`), field-level `422`, offline banner
- Link chuyển sang Đăng nhập

### 2. Đăng nhập (`/login`)
- OAuth Google + GitHub, hoặc tài khoản đã đăng ký
- Link sang Đăng ký, Quên mật khẩu
- `403 EMAIL_NOT_VERIFIED` → verify-pending (không hiện generic error)
- OAuth popup-blocked fallback giữ nguyên docs cũ

### 3. Quên mật khẩu (`/forgot-password` → `/reset-password`)
- Nhập mail → link xác thực qua mail → trang đặt mật khẩu mới → về Đăng nhập
- Neutral confirmation chống enumeration; token hết hạn → link quay lại forgot

### 4. Trang chủ (= Help Center, `/`)
- Sau login, redirect về đây
- Hướng dẫn chi tiết từng tính năng + hướng dẫn config (BYOK, cài đặt extension…)
- Search tài liệu (empty state khi không có kết quả)
- Offline fallback (bundled copy) + version-drift banner

### 5. Trang cá nhân — 7 sub-page

#### 5a. Thông tin cá nhân & tài khoản
- Profile (tên, avatar)
- Đổi mật khẩu (`PATCH /users/me/password`; lỗi `401`/`NO_PASSWORD_SET`/`422` inline; thành công → các thiết bị khác bị đăng xuất, thiết bị hiện tại giữ)
- Đổi email (`PATCH /users/me` + current password; grace USR-03 — email cũ còn dùng đến khi verify email mới; lỗi `401`/`409` inline)
- Badge Verified/Unverified + resend verification (3/giờ)
- Xóa tài khoản (`DELETE /users/me`, password challenge cho password account, backup disclosure) → trang farewell công khai (giữ logic `/goodbye` của docs cũ, có thể gộp vào flow)

#### 5b. Dashboard tổng hợp
- Thẻ số liệu: bài/tuần, tổng thời gian đọc, top domains (từ `GET /reading/history/stats`)
- Lịch sử duyệt web: bảng phân trang, filter ngày (`from`/`to` UTC) + domain, hiển thị giờ local, empty state "Nothing here yet"
- Biểu đồ AI usage (`GET /users/me/usage`, nhóm theo ngày × provider, toggle day/month)
- Domain Insights card (`GET /users/me/reading-insights`): disclaimer bắt buộc, dismiss 24h, trạng thái "Not enough data"
- **Export notes** (MD/PDF/JSON — assemble client-side, partial-failure handling)
- **Export GDPR bundle** (`GET /users/me/export`, rate limit 5/phút)

#### 5c. Setting người dùng
| Mục | Chi tiết |
|---|---|
| BYOK API keys | Thêm/xoay/xóa key Gemini/OpenAI/Claude + `custom` (OpenAI-compatible qua `base_url` — BE-35) · **validate bắt buộc khi lưu** · Test Key (`POST /api-keys/test`) · stale-key badge >30 ngày + nút Re-validate (`POST /api-keys/{provider}/validate`) · cảnh báo khi xóa key của provider đang active |
| Kiểu trình bày | **Side-panel** (web render nhỏ lại, không đè nội dung) / **Bong bóng chat** (đè nội dung trang) — cả 2 chế độ thu nhỏ được *(spec mới)* |
| Persona (đối tượng hỗ trợ) | `general` / `student` / `researcher` / `accessibility` / `language_learner` |
| Explanation level | ELI5 (`simple`) / Chuẩn (`standard`) / Chuyên sâu (`expert`) — setting riêng, độc lập persona |
| Dwell (hỗ trợ theo giây) | Bật/tắt (`dwell_tracking_enabled`) + ngưỡng/độ nhạy + hint chip "Simplify this passage" |
| Gaze tracking (webcam) | Bật/tắt (mặc định TẮT) · consent card camera (chạy local, không lưu ảnh) · calibration 13 điểm + test 5 điểm · heatmap tùy chọn trong panel · **tự hiện chip gợi ý khi phát hiện đoạn khó, người dùng BẤM chip mới gọi AI (nguyên tắc P-04 của `../features/gaze-adaptive-assistance.md`)** |
| Auto-gen quiz | Bật/tắt — **mặc định TẮT**, tự gen theo content + thời gian đọc *(spec mới)* |
| Re-render | **Reader overlay dùng `@chenglou/pretext`** — experimental, cần feasibility spike trước (so line-break pretext vs browser với OpenDyslexic + bionic). Fallback: inject span kiểu docs cũ (SRS BG-06) |
| Quyền truy cập (phương án A) | Nhóm checkbox tổng hợp quyền: ☐ đọc nội dung trang (bắt buộc, không tắt) · ☐ ghi thời gian đọc/lịch sử → `dwell_tracking_enabled` · ☐ camera gaze → `gaze_assist_enabled` (xin `getUserMedia`) · ☐ cá nhân hóa → `personalization_consent`. Mỗi ô dẫn/thay đổi setting tương ứng |
| Privacy Mode | Bật/tắt lưu lịch sử + tin nhắn; chat ephemeral (max 10 tin / 16 KB); tắt cần confirm dialog + banner |
| Domain Blacklist | Thêm/xóa domain, wildcard `*.bank.com`; thêm domain đang mở → in-page chip biến mất NGAY, side panel về trạng thái blocked |
| Data Protection | Toggle modal chặn nội dung nhạy cảm trước khi gửi AI (preflight), override 1 lần |
| Personalization Consent | Opt-in, mặc định unchecked; revoke → prompt "Delete personalization-related data?" (chỉ deep-link, không tự xóa) |
| Privacy Center | Xóa all history · xóa all conversations (bulk wipe, báo `skipped_streaming`) · Export notes + GDPR — mỗi action confirm riêng, backup disclosure (`FR-HIS-10`) |

#### 5d. Setting hệ thống
- Theme đen/trắng (dark/light, persist, áp mọi bề mặt)
- UI Language: vi (mặc định) / en

#### 5e. Quản lý Highlights
- Danh sách highlight sync đa thiết bị (`GET /reading/highlights`, phân trang)
- Sửa note/màu (optimistic, `409 SYNC_CONFLICT` → conflict flow), xóa (confirm đơn)
- **Jump-to-source**: mở lại trang web gốc để xem chi tiết (navigation only — re-highlight là việc của extension)
- Trạng thái "highlight no longer on page" (muted, vẫn edit/delete)
- Filter `page_url` server-backed; date filter client-side (BE chưa hỗ trợ `from`/`to` trên endpoint này)

#### 5f. Quản lý Conversations
- Danh sách session chat (`GET /conversations`, phân trang)
- Xem lại tin nhắn (load-more infinite scroll), rename/xóa
- Bulk wipe "Delete all conversations" (confirm + backup disclosure + báo skipped streaming)
- Mở lại trang nguồn (`page_url`)
- Soft-deleted conversations không hiện (tombstone)

#### 5g. Quản lý Quiz
- Lịch sử quiz (`GET /quiz` + filters ngày/domain/status)
- Review đáp án + giải thích, resume bài dở (submit 1 lần)
- Bài chưa làm hiện "Not taken", read-only (không retry — gen bài mới từ trang)
- Biểu đồ accuracy theo thời gian (`GET /quiz/stats`), empty state "No quiz data"

### 6. Admin (login bằng admin → vào trang quản lý thay vì trang chủ)
- **User management**: bảng (ID, email, role display-only, tên, ngày đăng ký, status), search ILIKE debounced, Suspend/Ban/Reactivate, Send reset link (confirm + anti-enumeration toast), self-row guard, last-admin guard (`LAST_ADMIN_LOCKOUT` rollback), mid-session role revoke (`403` → purge + redirect)
- **Telemetry / System Health**: request volume (24h/7d/30d), phân bố provider, error breakdown (429/401/504), trạng thái `503 SERVICE_DEGRADED` (dim + retry thủ công), empty instance zero-state
- **Feedback**: stream phân trang + helpful/unhelpful counts của trang hiện tại (không có % satisfaction), chip reason `inaccurate | hallucination | harmful | other`, PII masking client-side idempotent (bổ trợ, BE đã redact)

---

## B. Extension

### 7. Popup (toolbar)
- Bật/tắt extension (master switch)
- Nút "Đi tới trang chủ" (web portal)
- *(Đơn giản hóa so với docs cũ: bỏ 4 master toggles, sync status, usage badge khỏi popup — các toggle đó chuyển hết vào Setting người dùng trên web. Cần owner xác nhận lần cuối khi viết docs chi tiết.)*

### 8. In-page (content script)
- **Tắt extension → không hiện bất cứ gì.** Bật → các thành phần dưới
- Floating action bubble (bôi đen): 5 action Explain / Summarize / Translate (theo `target_language`) / Ask AI / Highlight
- Highlight popover: màu, note, edit/delete; giới hạn 200/trang; offline không queue, không để `<mark>` ma
- Hint chips tự hiện (1 hàng đợi chung, ưu tiên gaze > dwell): dwell chip "Simplify this passage", gaze chip "Giải thích đoạn này đơn giản hơn?" — bấm chip mới gọi AI
- **2 chế độ hiển thị** (theo setting 5c): Bong bóng chat (đè nội dung) / Side panel (web render nhỏ lại, không đè) — cả hai thu nhỏ được *(spec mới)*
- **Kết quả nút nhanh render TOAST trực tiếp trên trang, 1 lần duy nhất; muốn xem lại → vào session chat** *(spec mới)*
- Onboarding wizard 5 bước (Auth → BYOK bắt buộc → Default provider → Optional settings + consent card → Done), progress persist `chrome.storage.local`
- PDF extraction: context menu "ReadHead: extract PDF text" → pdfjs trong panel; scanned PDF → báo không hỗ trợ OCR
- Re-render: Reader overlay pretext — ⏳ chờ spike (như 5c)

### 9. Session chat & hỏi đáp
- **Session per URL kiểu Google history**: vào trang → tạo session; thoát vào lại → quay lại đúng session cũ (kiểu Chrome history lưu trên máy) *(theo URL trang, không phải domain)*
- Context: hỏi thường → tự lấy context cả trang; bôi đen → lấy đoạn bôi đen; Summarize/Translate tương tự
- Quiz: gen qua nút trong session chat · gen từ đoạn bôi đen · auto-gen theo content + thời gian đọc (setting, tắt mặc định)
- **Quiz pop-up dạng TOAST như nút nhanh, lưu như một tin nhắn của chat** *(spec mới)*
- Feedback widget (thumbs up/down + reason enum; ẩn hoàn toàn khi Privacy Mode hoặc turn "Not saved")
- Citation pills (bấm cuộn trang gốc tới đoạn nguồn)
- Draft recovery (snapshot local, sống qua restart)
- SSE streaming + interrupted badge + Retry (không auto-reconnect)
- Privacy Mode giữa chừng: turn đang chạy không cắt, turn sau ephemeral, badge trên composer
- Sync/conflict: tombstone, conflict modal giữ local/cloud, outbox offline (AI/quiz/highlight-create không queue)

---

## C. Các quyết định so với docs cũ (dùng khi sửa docs + tasks)

### Spec mới (docs cũ KHÔNG có — cần viết mới)
1. Chế độ trình bày bong bóng chat ↔ side-panel (cả 2 thu nhỏ được; side-panel ép web render nhỏ)
2. Nút nhanh render toast trực tiếp trên trang (1 lần, xem lại trong session)
3. Quiz dạng toast + lưu như tin nhắn chat
4. Gen quiz từ đoạn bôi đen
5. Auto-gen quiz theo content + dwell (tắt mặc định)
6. Popup đơn giản: bật/tắt + nút trang chủ
7. Trang chủ gộp Help Center (search, offline, version-drift)
8. Quyền truy cập = nhóm checkbox tổng hợp (phương án A)
9. Re-render theo hướng pretext reader overlay (experimental, spike)

### Cấu trúc cũ bị thay thế
- Side Panel 4 tab (Đọc/Thư viện/Quiz/Tiến độ) → thay bằng in-page bubble + toast + session chat
- Options 5 tab → thay bằng Setting trên web (5c/5d)
- Web Portal 14 route kiểu cũ (overview/history/highlights/settings/admin riêng lẻ) → thay bằng Trang chủ + Trang cá nhân 7 sub-page + Admin
- Action Popup 4 toggles + sync/usage → đơn giản hóa (cần owner xác nhận lần cuối khi viết docs)

### Giữ nguyên logic nền từ docs cũ
- Toàn bộ error states auth + mã lỗi BE (`../api/backend-contract.md` §3)
- SSE streaming contract + interrupted handling (`../api/sse-streaming.md`)
- Sync/conflict/outbox rules (FE-18, ADR-07, ADR-09)
- Privacy behaviors (ephemeral, blacklist hiệu lực ngay, preflight)
- Gaze spec (P-01..P-06, calibration, detector) — chỉ đổi bề mặt hiển thị
- Onboarding wizard rules (progress persist, BYOK gate)
- PDF extraction (FE-08)
- Stale-key + Re-validate, Explanation level, UI/Translation language

### Việc cần làm tiếp theo (sửa docs + tasks)
1. Viết lại `ui/web-dashboard.md` + `ui/extension-surfaces.md` theo spec này — ✅ đã hoàn thành 2026-12-07
2. Cập nhật `development/tasks.md` (bảng mapping + task mới FE-33..FE-41) — ✅ đã hoàn thành 2026-12-07
3. Cân nhắc ADR mới — ✅ ADR-19 (restructure) + ADR-20 (pretext spike) đã thêm vào `architecture/decisions.md`
4. **BE changes required (quyết định owner 2026-12-07):**
   - Thêm 2 field vào Settings schema + `/sync` payload: `presentation_mode` (`"bubble" | "side_panel"`, default `"bubble"`), `auto_quiz_enabled` (default `false`) — xem `knowledge/spec-gaps.md` GAP-08. BE hiện từ chối field lạ (`extra="forbid"`), nên đây là thay đổi bắt buộc để 2 setting sync đa thiết bị; trước khi field Live, FE lưu device-local. → **Đã có: Live since BE-36 (2026-12-07)** — FE bỏ fallback device-local, PATCH 2 field như settings thường.
   - Cấu hình OAuth: BE hiện chỉ có 1 `GOOGLE_CLIENT_ID` + 1 cặp GitHub credential — web portal cần client riêng (redirect origin khác extension); xem `api/extension-backend-contract.md` §4.
5. Sweep docs technical cho khớp spec v2 — ✅ i18n/cws-listing/auth-flow/state-management/environment-variables đã cập nhật 2026-12-07
