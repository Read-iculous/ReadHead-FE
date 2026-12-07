# E2E Validation Checklist — Toàn bộ Frontend

Cập nhật: 2026-12-07. Dùng để kiểm chứng bằng tay toàn bộ FE (extension + web portal) sau các đợt BE-33/34/35 và FE-35/36. Mỗi mục: **bước → kết quả mong đợi**. Tick trực tiếp vào checkbox; mục fail ghi vào Mục N (template báo lỗi cuối file).

> **Kết quả chạy tự động (2026-12-07, PR #15 branch):** các mục [API]/[DB]/[build] đã được chạy và **PASS hết** — health OK; GET/PATCH settings trả đủ `persona`/`dwell_tracking_enabled`/`gaze_assist_enabled` với defaults `general/true/false`; PATCH persona rác → `422 field=persona`; 3 toggle độc lập nhau (đổi gaze không đụng dwell, không đụng proactive); `POST /sync/pull` trả đủ 3 field; `/ai/check-sensitive` chặn password + số thẻ (`is_sensitive:true, blocked_by_policy:true`); migration `0014` chạy 2 lần không lỗi (idempotent) + đúng defaults + CHECK `user_settings_persona_in_list`; dev DB ở head `0014`; bundle `dist-extension` chứa markers `RH_BUBBLE_STREAM`/`rh_display_mode`/`readhead-chat-root`. Các mục **[thủ công]** cần bạn click UI — chưa ai chạy.

Chuẩn bị trước khi test:
- [x] BE uvicorn chạy ở `http://127.0.0.1:8000` — mở `http://127.0.0.1:8000/api/v1/health` thấy `"status":"healthy"` (DB + Redis healthy) **[API ✅]**
- [x] Docker `readhead_postgres` + `readhead_redis` đang chạy; DB đã migrate tới head `0014` (chạy `alembic current` trong ReadHead-BE) **[DB ✅]**
- [ ] Extension: `npm run build` trong ReadHead-FE → Chrome → `chrome://extensions` → bật Developer mode → **Load unpacked** → chọn `dist-extension/` *(build đã pass, [thủ công] load unpacked)*
- [ ] Web portal: `npm run dev:web` → `http://localhost:5174` mở được *(server đã chạy — [thủ công] mở trình duyệt)*
- [ ] Chuẩn bị 2 tài khoản (A, B) và 2 trình duyệt profile để test sync; 1 API key thật (Gemini hoặc OpenAI) và 1 endpoint OpenAI-compatible tùy chọn (test custom provider) *[thủ công]*

---

## A. Cài đặt & Onboarding
- [ ] **A1** Vừa load extension (chưa login): popup mở được, trạng thái "Backend chưa sẵn sàng" nếu BE tắt; bật BE → "Đã kết nối backend"
- [ ] **A2** Wizard first-run: điền backend URL + tạo tài khoản mới → đăng ký thành công, vào được màn hình chính
- [ ] **A3** Recovery ID: hiển thị 1 lần, có nút copy; đăng xuất → đăng nhập lại vẫn dùng được identity
- [ ] **A4** Power switch extension OFF: toàn bộ surface biến mất (popup, side panel về trạng thái tắt, không inject vào trang)

## B. Tài khoản & phiên
- [ ] **B1** Đăng xuất → đăng nhập lại bằng tài khoản A, settings còn nguyên (persona, toggles không reset)
- [ ] **B2** Đổi mật khẩu → các phiên khác bị văng, phiên hiện tại giữ nguyên
- [ ] **B3** Điền sai mật khẩu hiện tại khi đổi → lỗi, không đổi được
- [ ] **B4** Token hết hạn: đợi hết hạn hoặc đổi JWT secret → request kế tiếp tự chuyển về login, không crash trắng

## C. BYOK Vault & Providers
- [ ] **C1** Thêm API key Gemini → nút "Validate & save key" → `key_hint` hiện 4 số cuối, `is_active`
- [ ] **C2** Chọn model bất kỳ trong ô model (any-model, ví dụ gõ tay tên model lạ) → lưu OK; gọi AI với model lạ → lỗi 502 UPSTREAM_AI_ERROR hiển thị rõ, không treo
- [ ] **C3** Custom provider: nhập base_url OpenAI-compatible + key → "Test connection" probe OK mới cho lưu; probe fail → `KEY_VALIDATION_FAILED`, vault không hỏng
- [ ] **C4** Custom provider không có default_model → chuyển provider bị chặn `422`, thông báo yêu cầu nhập model
- [ ] **C5** Xóa key → biến mất khỏi vault, `default_provider` về null hoặc không gọi được AI
- [ ] **C6** Key không log ra console ở bất kỳ bước nào (mở DevTools kiểm tra)

## D. Cài đặt chung
- [ ] **D1** Đổi `ui_language` vi↔en → toàn bộ UI đổi ngôn ngữ ngay (popup, options, side panel)
- [ ] **D2** Đổi `target_language` → dịch bài theo ngôn ngữ mới
- [ ] **D3** `explanation_level` simple/standard/expert → câu trả lời AI đổi độ sâu rõ rệt
- [ ] **D4** Accessibility profile: OpenDyslexic, font-size delta, line-spacing, bionic, high-contrast — bật từng cái, trang web áp dụng ngay; tắt → về mặc định

## E. Quyền riêng tư
- [ ] **E1** Privacy Mode ON → hội thoại mới **không** xuất hiện trong history; tắt (có confirm dialog) → banner "New conversations will be saved"
- [ ] **E2** Data Protection ON → gửi text chứa chuỗi giống mật khẩu/số thẻ → modal chặn pre-flight, có nút override 1 lần *(API ✅ BE side: `/ai/check-sensitive` với password + `4111...` → `is_sensitive:true, detected_types:[password_phrase, financial_number], blocked_by_policy:true`; modal FE [thủ công])*
- [ ] **E3** Blacklist: thêm domain của tab đang mở → chip/bubble trên trang **biến mất ngay lập tức**, side panel chuyển domain-blocked state; xóa khỏi blacklist → hoạt động lại
- [ ] **E4** Wildcard `*.bank.com` chặn cả subdomain
- [ ] **E5** Personalization consent: mặc định OFF; bật → ghi lại được; tắt → flag OFF, dữ liệu cũ KHÔNG bị xóa (có prompt hỏi riêng)

## F. Hồ sơ hỗ trợ (BE-35 / FE-35) ⭐ mới
- [ ] **F1** Options → AI & ngôn ngữ → card **"Hồ sơ hỗ trợ"** hiển thị: dropdown Nhóm người dùng + 2 toggle *[thủ công — code có trong PR #14 đã merge]*
- [ ] **F2** Đổi persona sang từng giá trị (student/researcher/accessibility/language_learner/general) → lưu ngay (không cần bấm Lưu), dòng mô tả đổi theo *(API ✅: PATCH `persona=student` → 200, version bump; UI [thủ công])*
- [ ] **F3** Đổi persona = student → hỏi AI "giải thích đoạn này" → giọng trả lời **thay đổi so với general** (kiểm chứng prompt injection thật sự đi vào BE) *[thủ công — cần BYOK key thật; unit test prompt injection đã pass nhưng không thay thế được kiểm chứng đầu-cuối]*
- [ ] **F4** Toggle "Đo thời gian đọc" OFF → dwell hint không còn xuất hiện; ON lại → hoạt động trở lại *[thủ công — API ✅ PATCH dwell OK]*
- [ ] **F5** Toggle "Gaze tracking (sắp ra mắt)" ON/OFF → lưu được, không có lỗi, không ảnh hưởng gì khác (chưa có hành vi) *(API ✅ PATCH gaze OK; UI [thủ công])*
- [ ] **F6** Tắt dwell tracking **không** làm tắt proactive hints và ngược lại (mỗi toggle độc lập — kiểm tra bằng cách bật/tắt luân phiên 3 toggle + xem DB/GET settings) *(API ✅: PATCH `gaze=true` sau `dwell=false` → dwell giữ nguyên false, proactive không đổi; UI luân phiên [thủ công])*
- [ ] **F7** `GET /users/me/settings` trả đủ `persona`, `dwell_tracking_enabled`, `gaze_assist_enabled`; gửi persona rác (vd `"hacker"`) → `422` *(API ✅: defaults `general/true/false`; `"hacker"` → `422 VALIDATION_ERROR field="persona"`)*
- [ ] **F8** Sync: tài khoản A đổi persona ở profile 1 → profile 2 (tab/đồ/device khác) nhận giá trị mới sau pull *(API ✅ BE side: `POST /sync/pull` trả đủ 3 field; FE 2 máy [thủ công])*

## G. Side Panel — Workspace chính
- [ ] **G1** Mở bài báo (VD Wikipedia) → mở side panel → đọc được title + nội dung trích xuất
- [ ] **G2** Bôi đen 1 đoạn → Explain / Summarize / Translate / Simplify / Chat — **cả 5** trả lời stream mượt
- [ ] **G3** Nút Stop giữa chừng → stream dừng, giữ nội dung đã nhận, trạng thái "interrupted"
- [ ] **G4** Citations: chip tham chiếu hiện với câu trả lời có dẫn nguồn; bấm chip → trang cuộn tới + bôi đen đúng đoạn
- [ ] **G5** Copy câu trả lời → clipboard đúng nội dung
- [ ] **G6** Quiz: tạo quiz từ bài → làm → nộp → kết quả đúng
- [ ] **G7** Feedback: đánh giá hữu ích/không → lưu, đổi được
- [ ] **G8** History: hội thoại lưu (khi Privacy OFF) xuất hiện trong Library; mở lại từ history xem được
- [ ] **G9** Đóng tab → panel dọn stream, không lỗi console
- [ ] **G10** Nếurame/SPA: mở trang SPA (VD YouTube watch) → panel vẫn nhận đúng URL sau điều hướng trong trang

## H. Highlights
- [ ] **H1** Bôi đen → bubble toolbar → Highlight → `<mark>` xuất hiện, popover mở ngay để chọn màu/note
- [ ] **H2** Sửa note/màu → PATCH OK, đổi máy thấy sync
- [ ] **H3** Xóa highlight → mark biến mất
- [ ] **H4** Tạo 200 highlight → cái 201 bị chặn `422` kèm cảnh báo đếm ngược
- [ ] **H5** Stale anchor: sửa DOM xóa đoạn văn đang highlight → popover báo "no longer on page", không crash
- [ ] **H6** Privacy ON: popover có tag Privacy Mode

## I. Reading time & Proactive hints
- [ ] **I1** Đọc trang > 10s, tít top-level → reading time ghi nhận (kiểm tra web portal/stats)
- [ ] **I2** Dwell 45s+ vào một đoạn → proactive hint chip xuất hiện (khi dwell_tracking + proactive đều ON)
- [ ] **I3** Idle/ra khỏi tab → không tích lũy thời gian ảo
- [ ] **I4** Privacy Mode ON → không ghi reading history (hint local vẫn có thể chạy nếu dwell tracking ON — đúng thiết kế, xác nhận không log server)

## J. Display modes (FE-36 / PR #15) ⭐ mới — Ưu tiên test
> Build sanity (2026-12-07) ✅: `dist-extension` chứa `RH_BUBBLE_STREAM` (2 file: content + background), `rh_display_mode` (popup + content), `readhead-chat-root` — code bubble đã vào bundle thật. Các mục dưới đây là **hành vi lúc runtime, toàn bộ [thủ công]**.
- [ ] **J1** Popup → "Kiểu hiển thị": có 2 nút Side Panel / Bong bóng chat; mặc định Side Panel được chọn
- [ ] **J2** Chọn "Bong bóng chat" → **không cần reload**, trang bài đọc xuất hiện nút tròn góc phải dưới
- [ ] **J3** Bấm nút tròn → panel chat messenger mở; bấm ✕ hoặc click lại → đóng
- [ ] **J4** Gửi câu hỏi về bài → stream realtime vào panel; Enter gửi, Shift+Enter xuống dòng
- [ ] **J5** Bấm Dừng khi đang stream → dừng, giữ nội dung đã nhận
- [ ] **J6** Chip "Nguồn N" → cuộn tới đúng đoạn trên trang
- [ ] **J7** Chọn lại "Side Panel" → nút tròn biến mất ngay, side panel mở
- [ ] **J8** Trên trang blacklist → nút tròn KHÔNG xuất hiện
- [ ] **J9** Nếurame trang → chỉ MỘT nút tròn (thuộc top frame), không nhân bản
- [ ] **J10** Sau khi chat bubble → kiểm tra web portal/BE: **không** có conversation nào được lưu (ephemeral)
- [ ] **J11** Gửi text chứa "password: xxx" trong bubble → bị chặn kèm thông báo
- [ ] **J12** Điều hướng SPA khi panel đang mở rồi gửi → lỗi "Trang đã thay đổi" thay vì gửi nhầm nội dung cũ
- [ ] **J13** Console sạch: không lỗi chrome.runtime/port trong suốt luồng trên

## K. Sync & Offline
- [ ] **K1** 2 thiết bị cùng tài khoản A: đổi settings (persona, privacy) ở máy 1 → máy 2 nhận sau pull/sync chu kỳ
- [ ] **K2** Offline: sửa highlight/note/conversation khi offline → queue vào IndexedDB; online lại → flush thành công
- [ ] **K3** Conflict: sửa cùng 1 highlight ở 2 máy → modal conflict hiện local/cloud, chọn keep local với version mới hoạt động
- [ ] **K4** Queue > 500 mục → từ chối ghi rõ ràng, không im lặng mất dữ liệu

## L. Web Portal (5174)
- [ ] **L1** Login portal → dashboard hiển thị stats đúng (reading time, highlights)
- [ ] **L2** Xem/sửa settings portal ↔ extension đồng bộ 2 chiều
- [ ] **L3** Export data → file tải về đủ dữ liệu
- [ ] **L4** Delete account → xác nhận 2 bước, dữ liệu xóa, extension về trạng thái logout
- [ ] **L5** (nếu có quyền admin) Telemetry/moderation/feedback/audit tab load được, user ban/unban hoạt động

## M. Biên & hồi quy
- [ ] **M1** DB cũ (chưa có cột persona): restore DB trước migration → chạy `alembic upgrade head` → 0014 áp dụng sạch, settings cũ giữ nguyên giá trị default (general/true/false) *(DB ✅ biến thể DB-sơ-sinh: defaults đúng `general/true/false` + CHECK constraint; biến thể restore-DB-cũ [thủ công])*
- [ ] **M2** BE tắt giữa chừng khi đang stream → FE báo lỗi mạng, không treo, không mất nội dung đã nhận *[thủ công]*
- [ ] **M3** Rate limit 429 → thông báo Retry-After, không spam request *[thủ công]*
- [ ] **M4** Trang HTTP (không HTTPS) → trích xuất hoạt động theo host_permissions *[thủ công]*
- [ ] **M5** Bảng migration chạy 2 lần (idempotent) → không lỗi *(DB ✅: `alembic upgrade head` chạy 2 lần trên DB sạch, cả hai OK, current = `0014`)*
- [ ] **M6** Tài khoản B đăng nhập máy của A → thấy data của B, không rò data A (tab boundary) *[thủ công]*

---

## N. Template báo lỗi (copy cho mỗi item fail)

```
Mục: [F3]
Bước làm: (chính xác từng bước)
Kỳ vọng: ...
Thực tế: ...
Console/Network: (paste lỗi đỏ nếu có)
Môi trường: Chrome 1xx / BE commit / FE commit
```

Mức độ ưu tiên khuyến nghị: **J (FE-36) → F (BE-35) → G (workspace) → C (BYOK/custom)** — các mục ⭐ là tính năng vừa làm, rủi ro cao nhất; A/B/D/L là hồi quy nhẹ.

## Kết quả tự động (2026-12-07) — chi tiết

| Check | Kết quả |
|---|---|
| `GET /api/v1/health` | `healthy` (DB 47ms, Redis 0ms) |
| GET settings defaults | `persona=general, dwell=true, gaze=false` |
| PATCH `persona=student` | 200, version 3→4 |
| PATCH `dwell=false` → PATCH `gaze=true` | dwell giữ nguyên `false`, proactive không đổi (độc lập) |
| PATCH `persona="hacker"` | `422 VALIDATION_ERROR field="persona"` |
| `POST /sync/pull` | `updated_settings` chứa đủ 3 field |
| `POST /ai/check-sensitive` (password + số thẻ) | `is_sensitive:true, blocked_by_policy:true` |
| `alembic upgrade head` ×2 (DB sạch) | OK, idempotent, current `0014` |
| Defaults DB + CHECK constraint | `general` / `true` / `false`, `user_settings_persona_in_list` tồn tại |
| Bundle markers (`RH_BUBBLE_STREAM`, `rh_display_mode`, `readhead-chat-root`) | Có trong `dist-extension` |
| Settings test-user đã khôi phục về mặc định sau test | ✅ |
| Còn lại | ~45 mục UI [thủ công] chờ bạn chạy |
