# Feature Audit — Đăng nhập (`/login`) — 5 góc độ

> **Ngày:** 2026-12-11 · **Phạm vi:** trang `/login` Web Portal (Spec v2 §2)
> **Phương pháp:** đọc code thật (FE + BE) → liệt kê full kịch bản theo 5 lens → verify real-stack (Playwright Chromium thật + portal :5174 + BE :8000 + Redis/Postgres docker, **không mock**) qua `scripts/probe-login-audit.mjs` — **10/10 checks PASS**.
> **Triết lý:** phân biệt "hoạt động" với "hoạt động tốt" — mỗi kịch bản ghi rõ kỳ vọng + trạng thái kiểm chứng.

---

## 0. Luồng đăng nhập (đọc từ code thật)

```
LoginPage.tsx (src/web/pages/auth)
  └─ onSubmit: guard double-submit (submitting flag + disabled button)
      └─ useWebAuthStore.login(email, password)         (src/web/auth/useWebAuthStore.ts)
          └─ tokenStore.loginTokens → POST /auth/login  (src/web/auth/tokenStore.ts)
              ├─ access token → IN-MEMORY ONLY
              └─ refresh token → localStorage `readhead_web_refresh`
          └─ GET /users/me (Bearer) → user (role từ server, guard tin duy nhất nguồn này)
  └─ attemptHandoffToExtension()  (src/web/auth/extensionHandoff.ts, FE-37)
      ├─ detect: postMessage ping/pong (origin-checked, timeout 800ms)
      ├─ gửi token: chrome.runtime.sendMessage (timeout 3s — Chromium unpacked không settle)
      └─ fallback: chrome-extension://<id>/.../handoff/index.html#tokens
  └─ điều hướng: admin → /admin; có ?redirect= hợp lệ → đó; không → /
      (safeInternalRedirect: chỉ nhận prefix "/", chặn "//" protocol-relative)

BE: POST /api/v1/auth/login (app/routers/auth.py → services/auth_service.py:143)
  ├─ lookup theo email casefold + DUMMY_HASH verify → timing bằng nhau cho
  │   email không tồn tại (anti-enumeration, 401 INVALID_CREDENTIALS)
  ├─ chưa verify & không có email-change in-flight → 403 EMAIL_NOT_VERIFIED (can_resend=true)
  ├─ issue_session → 401 USER_SUSPENDED nếu status ≠ active
  └─ rate-limit middleware (app/core/middleware.py): nhóm "auth" = 20 req/phút
      theo IP cho các public path (login/register/oauth/refresh/profiles),
      429 + Retry-After (Redis fixed-window, app/core/limiter.py)
```

---

## 1. Góc độ DEV — trạng thái, race, lỗi mạng

| # | Kịch bản | Kỳ vọng | Trạng thái |
|---|---|---|---|
| D1 | Đăng nhập hợp lệ (reader) | Vào `/`; form sạch; không lỗi console | ✅ E2E E1a + probe L0 PASS |
| D2 | Đăng nhập hợp lệ (admin) | Vào `/admin` (không qua Help Center) | ✅ E2E E1b |
| D3 | `?redirect=` nội bộ (vd `/dashboard`) | Sau login về đúng route đó (`replace`) | ✅ unit (safeInternalRedirect) + RequireAuth; E2E phủ redirect→login, **chưa có E2E chiều ngược login→redirect** |
| D4 | Sai mật khẩu | 401 → banner trung tính "Email hoặc mật khẩu chưa đúng…"; **giữ nguyên giá trị form** | ✅ E2E E1c + probe L6 PASS |
| D5 | Double-submit (click 2 lần liên tiếp) | Chính xác **1** POST `/auth/login` (guard `submitting` + button disabled) | ✅ probe L5 PASS (1 POST) |
| D6 | Offline / BE chết | Banner "Không thể kết nối máy chủ…" (status 0), submit bật lại sau fail | ✅ unit (status 0 mapping); ⚠️ chưa có E2E thật tắt BE |
| D7 | 422 field-level | Inline lỗi dưới 2 trường + `aria-invalid` | ⚠️ chỉ unit mapping `VALIDATION_ERROR`; chưa E2E |
| D8 | 429 rate-limit | Banner "Quá nhiều yêu cầu. Thử lại sau Xs."; **comment code hứa countdown + disable submit** | ✅ probe L1 — banner hiện đúng; ❌ **không countdown** (text tĩnh), submit vẫn bật → xem F2 |
| D9 | 403 EMAIL_NOT_VERIFIED | Theo spec §2: chuyển view **verify-pending**, không hiện generic error | ❌ probe L2 — chỉ banner generic với **detail tiếng Anh** từ BE, không có nút resend → xem F1 |
| D10 | 401 USER_SUSPENDED | Banner "Tài khoản của bạn đã bị tạm khóa."; không vào portal | ✅ probe L4 PASS |
| D11 | Boot: có refresh token hợp lệ | Splash "Đang khôi phục phiên…" — **không flash form login** giữa chừng | ✅ E2E (silent boot) |
| D12 | Refresh token reuse race (StrictMode/bfcache) | Single-flight `refreshInFlight` — chỉ 1 POST `/auth/refresh`, không tự purge phiên | ✅ unit + comment lỗi thật đã fix (tokenStore.ts:26-33) |
| D13 | Handoff khi KHÔNG có extension | Im lặng (detectExtension timeout 800ms → null), vào portal bình thường | ✅ E2E headless (Chromium không load extension) |
| D14 | Handoff khi extension có mặt nhưng sendMessage treo | Degraded sau 3s → fallback URL (không treo vĩnh viễn trên form) | ✅ E2E extension-round2 (real-E2E discovery 2026-12-09) |
| D15 | Login xong khi refresh token đã rotate ở tab khác | Vẫn OK do rotate ghi đè localStorage; xung đột hiếm, single-flight trong tab | ✅ unit; ⚠️ chưa có E2E đa tab |

---

## 2. Góc độ CLEAN ARCHITECTURE — ranh giới tầng

**Điểm tốt (giữ nguyên):**
- Tách lớp rõ: `LoginPage` (view) → `useWebAuthStore` (state/app-logic) → `tokenStore` (service) → `apiClient` (infra chung). View không biết chi tiết HTTP.
- Mapping lỗi tập trung ở `web/lib/errorMessages.ts` — view chỉ gọi `authFlowMessage(view)`.
- Guard định tuyến tách riêng (`RequireAuth.tsx`), hàm `safeInternalRedirect` thuần → test được không cần render.
- Role chỉ tin `GET /users/me` (store comment: "RequireAdmin trusts nothing else") — single source of truth.
- Hai client auth song song (portal JWT vs extension X-User-ID) là **quyết định kiến trúc có chủ đích** (§2.6, FE-37) — không phải trùng lặp.

**Cần cải thiện:**

| # | Vấn đề | Mức |
|---|---|---|
| A1 | `LoginPage.onSubmit` làm 3 việc cùng lúc: gọi store, **side-effect handoff extension** (FE-37) và điều hướng — nên tách thành `useLoginFlow()` hook để view mỏng và handoff test được độc lập | P4 |
| A2 | Quyết định điều hướng sau login **phân tán 3 nơi**: `LoginPage` (admin?/redirect), `RequireAuth` (anon→login), `RequireAdmin` — hợp lệ nhưng dễ lệch khi thêm role mới | P4 |
| A3 | `VALIDATION_ERROR` → fieldErrors bị **hardcode trong component** (LoginPage.tsx:54-56) trong khi mọi mapping lỗi khác nằm ở `errorMessages.ts` — hai nơi cùng làm một việc | P3 |
| A4 | `useWebAuthStore.login` bỏ qua `expires_in` (`void expiresIn`) — không có cơ chế chủ động refresh gần hết hạn (chỉ passive khi 401) | P4 |
| A5 | Header comment `LoginPage.tsx:1-8` **mô tả hành vi không tồn tại** ("429 → countdown, disable submit") — comment-drift đánh lừa người đọc code | P3 |

---

## 3. Góc độ SECURITY

| # | Kịch bản / bề mặt | Kỳ vọng | Trạng thái |
|---|---|---|---|
| S1 | Anti-enumeration: email không tồn tại vs sai mật khẩu | Cùng 401 `INVALID_CREDENTIALS`, timing bằng nhau (DUMMY_HASH verify luôn chạy) | ✅ BE `auth_service.login:143-156`; FE copy trung tính "Email hoặc mật khẩu chưa đúng" ✅ |
| S2 | Brute-force / credential stuffing | Rate-limit nhóm "auth" 20 req/phút **theo IP** (public path), 429 + Retry-After | ✅ middleware.py:104-140 + limiter Redis; probe L1 xác nhận 429 thật. ✅ **Per-account lockout ĐÃ CÓ (validation F02 F-L1, 2026-12-11)**: 6 lần sai trong 15 phút khóa per-email 429 (kể cả email lạ, check trước bcrypt, thành công xóa counter) — `limiter.py` + 4 integration test |
| S3 | Open redirect qua `?redirect=` | Chặn `https://evil.com`, `//evil.com` | ✅ unit + probe L3 — cả 2 variant đều ở lại portal origin. `/\evil.com` (backslash): probe xác nhận vẫn same-origin (SPA navigate nội bộ) |
| S4 | Token storage — XSS surface | Access token **in-memory** (mất khi reload, không đọc được qua XSS persistence); refresh trong `localStorage` | ✅ theo thiết kế; ⚠️ refresh trong localStorage là XSS-readable — tradeoff đã ghi trong tokenStore.ts:1-11; giảm thiểu: rotate mỗi refresh + revoke chain khi logout |
| S5 | Refresh rotation | `POST /auth/refresh` rotate + ghi đè; reuse → phiên chết (không half-state) | ✅ tokenStore.ts:80-104 |
| S6 | Logout revoke | Server revoke **toàn bộ chain** refresh (`/auth/logout` revoke session) + purge local bất kể kết quả | ✅ routers/auth.py:80-86 |
| S7 | Handoff token exposure | Token chỉ gửi **sau sign-in tường minh trong session đó** (không bao giờ on-load); primary qua `chrome.runtime.sendMessage` (không qua network); fallback qua URL **fragment** (không tới server) | ✅ extensionHandoff.ts:1-21; ⚠️ fragment nằm lại history tab đến khi trang handoff tự đóng — chấp nhận được, đã mirror trong UI copy |
| S8 | Email case normalization | BE casefold + trim; FE trim email (không đụng password) | ✅ auth_service.py:147 |
| S9 | Handoff origin giả mạo | Pong chỉ nhận cùng origin (`event.origin !== location.origin` → bỏ); manifest `externally_connectable` giới hạn portal origin | ✅ extensionHandoff.ts:57-59 |
| S10 | `expires_in` handoff | Hardcode 3600s (extensionHandoff.ts:153) trong khi BE trả giá trị thật — nếu BE rút ngắn access expiry, extension ghi sai | ⚠️ P4 — nên truyền `expires_in` thật từ token response |
| S11 | Login form a11y + password manager | `autoComplete="email"/"current-password"`, `aria-invalid`, banner `role="alert"` | ✅ (error-banner.tsx:25); ⚠️ lỗi inline chưa có `aria-describedby` liên kết input (P4) |

---

## 4. Góc độ TECHLEAD — bảo trì, coverage, quan sát được

| # | Vấn đề | Bằng chứng | Mức |
|---|---|---|---|
| T1 | **LoginPage không có component test** — chỉ 2 hàm thuần được test (`safeInternalRedirect`, `authFlowMessage` trong `webPortal.test.ts:117-149`). Toàn bộ logic onSubmit (handoff→redirect→navigate priority) chỉ được phủ bởi E2E | `src/web/**/__tests__/` không có file LoginPage | P2 |
| T2 | Spec §2 hứa OAuth Google/GitHub trên /login nhưng **FE chưa build UI OAuth** (BE có đủ 2 endpoint `/auth/oauth/google|github`) → hoặc build, hoặc cập nhật spec — hiện trạng "spec-impl drift" | grep OAuth trong `src/web` chỉ thấy AccountSettings | P2 (cần owner quyết) |
| T3 | Comment-drift (A5) — header LoginPage nói countdown 429 không tồn tại trong code | LoginPage.tsx:1-8 vs onSubmit | P3 |
| T4 | Quan sát được: lỗi auth không có telemetry phía FE ngoài `errorTelemetry` global; BE có metrics 401/429 per-minute (middleware.py:167) → FE đủ dùng | — | OK |
| T5 | Magic string lặp: `"readhead_web_refresh"` key + copy lỗi — đã tập trung đúng chỗ (tokenStore, errorMessages) | — | OK |
| T6 | Probe audit này (`probe-login-audit.mjs`) nên được giữ làm regression như `probe-quickactions.mjs` | — | khuyến nghị |

---

## 5. Góc độ BA — Acceptance Criteria Spec v2 §2

> Nguồn: `.docs/ui/fe-spec-v2.md` §2 (owner duyệt 2026-12-07)

| AC | Nội dung spec | Trạng thái |
|---|---|---|
| AC-2.1 | OAuth Google + GitHub trên trang login | ❌ **Chưa có UI** (BE sẵn sàng) — F3 |
| AC-2.2 | Đăng nhập bằng tài khoản đã đăng ký | ✅ E2E E1a/E1b |
| AC-2.3 | Link sang Đăng ký, Quên mật khẩu | ✅ có cả 2 link (LoginPage.tsx:112-119) |
| AC-2.4 | `403 EMAIL_NOT_VERIFIED` → **verify-pending view**, không hiện generic error | ❌ **Không đạt** — banner generic, detail tiếng Anh, không có resend — F1 |
| AC-2.5 | OAuth popup-blocked fallback | ❌ N/A khi chưa có OAuth (gắn với AC-2.1) |
| AC-2.6 (ngầm từ §2.1) | 429 rate-limit có **countdown** | ⚠️ Banner hiện số giây nhưng **tĩnh** (không đếm), submit không bị disable — F2 |

**Kết luận BA:** luồng chính (đăng nhập đúng/sai mật khẩu, phân tuyến admin/user) **đạt và tốt**; 2 AC sai lệch spec rõ rệt (OAuth UI, verify-pending view) cần owner quyết: build thêm hay ghi nhận out-of-scope cho MVP.

---

## 6. Findings tổng hợp (ưu tiên) — **CẬP NHẬT 2026-12-11: F1, F2, F3 ĐÃ FIX**

| ID | Mức | Phát hiện | Trạng thái |
|---|---|---|---|
| **F1** | **P2** | `EMAIL_NOT_VERIFIED` (403) chỉ hiện banner generic với detail tiếng Anh thô; spec yêu cầu verify-pending view; BE gửi sẵn `can_resend=true` nhưng FE bỏ qua | ✅ **ĐÃ FIX** — LoginPage điều hướng tới `/verify-email?email=…` (view verify-pending sẵn có, resend 3 lượt); thêm case `EMAIL_NOT_VERIFIED` vào `authFlowMessage`. Probe L2 PASS |
| **F2** | **P3** | 429: banner tĩnh, không countdown, không disable submit — trái spec + comment code | ✅ **ĐÃ FIX** — countdown LIVE từ `Retry-After` trên label nút, submit bị disable đến hết cửa sổ. Probe L1 PASS (label "Thử lại sau 8s…" → "6s…", disabled: true) |
| **F3** | **P2** | OAuth UI (Google/GitHub) chưa build trên /login + /register dù spec §1/§2 và BE sẵn sàng | ✅ **ĐÃ BUILD** — `OAuthButtons.tsx` (Google GSI + GitHub popup thật, popup-blocked → full-page fallback AC-2.5), `OAuthCallbackPage.tsx` (`/oauth/github/callback`, state CSRF + postMessage origin-checked), `completePortalLogin` dùng chung cho cả 3 entry point. Probe L7/L8 PASS (headless scope) — **login OAuth end-to-end cần bạn test tay trên Chrome** |
| **F4** | P3 | `VALIDATION_ERROR` mapping nằm trong component thay vì `errorMessages.ts` (A3) | ✅ **ĐÃ FIX (validation F01 F-R2, 2026-12-11)** — 422 quy kết theo BE envelope `field` trong page (email/password/full_name có slot riêng, hết field → banner chung, hết blanket-mark); copy qua i18n `web.auth.*` |
| **F5** | P2 | LoginPage không có component test (T1) | ✅ **ĐÃ FIX** — `LoginPage.test.tsx` mới 5 case (401 banner, verify-pending nav, 429 countdown + disable, success route, in-flight no-double-submit) + `oauth.test.ts` (state CSRF, authorize URL, message guard, exchange fills tokens) |
| **F6** | P4 | Header comment drift (A5); `expires_in` handoff hardcode (S10); thiếu `aria-describedby` (S11) | ⏳ chưa xử lý (dọn khi đụng code) |
| **F7** | **P3** | **(Mới, lộ ra từ probe L3 flaky)** Refresh-rotation race trên navigation nhanh: page load bắt đầu silent refresh → BE rotate xong → navigation kế abort response → localStorage còn token cũ đã rotate → boot sau nhận 401 → `purgeTokens()` mất phiên. **Probe còn bắt được chiều ngược lại**: purge trong lúc boot refresh in-flight bị `setTokens()` write-back GHI ĐÈ NGƯỢC LAI (token đã rotate quay lại storage). Cùng họ với lỗi single-flight đã fix (tokenStore.ts:26-33) nhưng ở tầng **đa page-load + async write-back**, single-flight không che được | ⏳ **Cần quyết định**: fix BE (grace window cho token vừa rotate) hoặc FE (không purge ngay khi 401 "rotated", thử lại 1 lần). Không phải blocker login — tách task riêng |

**Không phải bug (đã kiểm chứng):** highlight DELETE soft-delete (tombstone); suspended → 401 là thiết kế (FE map đúng thông điệp VN); single-flight refresh là fix cho lỗi thật (mỗi full-load từng văng user authed về /login).

---

## 7. Bằng chứng real-stack (`scripts/probe-login-audit.mjs`, 2026-12-11 — **12/12 PASS** sau khi fix F1/F2/F3)

- **L0** sanity login reader → `/` — PASS
- **L3** `?redirect=//evil.com`, `?redirect=https://evil.com`, `?redirect=/\evil.com` — cả 3 ở lại portal origin — PASS *(purge phiên phải đợi boot settle — F7 write-back)*
- **L2** register thật (Resend) → login chưa verify → **điều hướng `/verify-email?email=…`** (verify-pending, không banner generic, không vào portal) — PASS *(F1 đã fix)*
- **L4** admin suspend reader thật (PATCH `/admin/users/{id}/status`) → UI login → banner "Tài khoản của bạn đã bị tạm khóa." → **reactivate + re-login 200** — PASS
- **L5** double-click submit → đúng 1 POST — PASS
- **L6** email giữ nguyên sau fail — PASS
- **L1** 70 submit sai → 429 thật + banner "Quá nhiều yêu cầu. Thử lại sau 17s." + **label đếm ngược LIVE (17s → 15s) + submit disabled: true** — PASS *(F2 đã fix)*
- **L7** nút GitHub mở popup THẬT `github.com/login?...&return_to=/login/oauth/authorize...` (GitHub redirect khách chưa đăng nhập — hành vi đúng) — PASS *(F3)*
- **L8** Google GSI script load + `google.accounts.id` available (iframe nút GSI cần Chrome GUI thật — manual check) — PASS *(F3)*
- Page errors: none

> Ghi chú cấu hình: dev `.env` đặt `AUTH_REQUESTS_PER_MINUTE=60` (override default 20 trong `config.py`). Run 1 với 30 request KHÔNG chạm ngưỡng — bản production cần xem lại con số này cho nhóm "auth" (60 đăng nhập sai/phút/IP là khá hào phóng cho brute-force; xem S2).

> **Còn lại cho bạn test tay trên Chrome GUI** (headless không làm được): đăng nhập thật bằng tài khoản Google/GitHub (AC-2.1), fallback khi popup bị chặn (AC-2.5), iframe nút Google hiển thị.
