# Feature Audit — Đăng nhập OAuth Google/GitHub — 5 góc độ

> **Ngày:** 2026-12-11 · **Phạm vi:** OAuth trên `/login` + `/register` + `/oauth/github/callback` (Spec v2 §1/§2 — AC-2.1, AC-2.5)
> **Phương pháp:** đọc code thật (`src/web/auth/oauth.ts`, `OAuthButtons.tsx`, `OAuthCallbackPage.tsx`, `postLogin.ts`, `useWebAuthStore.ts` + BE `auth_service.oauth`) → full kịch bản theo 5 lens → verify real-stack: probe callback branches (O1/O2), BE error-path (garbage credential), unit tests (799/799), **và đăng nhập thật thành công trên Chrome của owner (Google + GitHub, 2026-12-11)**.
> **Triết lý:** "hoạt động tốt chứ không chỉ hoạt động" — mỗi kịch bản ghi kỳ vọng + trạng thái.

---

## 0. Kiến trúc luồng OAuth (đọc từ code thật)

```
LOGIN / REGISTER (/login, /register — OAuthButtons.tsx)
├─ GOOGLE: nút GSI chính thức (script accounts.google.com/gsi/client)
│    credential (id_token JWT) → exchangeGoogleIdToken
│    → POST /auth/oauth/google {id_token}
└─ GITHUB: window.open(authorize URL + state CSRF vào sessionStorage)
     ├─ popup OK → GitHub redirect về /oauth/github/callback?code&state
     │    → postMessage {READHEAD_OAUTH_CODE} về opener (origin-checked)
     │    → opener validate state → exchangeGitHubCode
     └─ popup BLOCKED → window.location.assign(authorize URL) [AC-2.5]
          → callback page (không opener) → tự exchange trong tab đó

BE: auth_service.oauth(provider, raw) — xác thực bên ngoài:
  google: tokeninfo endpoint, check aud/iss/exp + email_verified
  github: code → access_token (client_secret) → /user + /user/emails
          (chỉ nhận primary + verified email)
  → link/create account → issue_session (JWT pair, revoke được)

HAI LUỒNG HỘI TẠI: adoptOAuthSession (tokens + GET /users/me)
  → completePortalLogin (handoff FE-37 cho extension → admin→/admin,
     ?redirect= nội bộ, mặc định → /) — GIỐNG HỆT form mật khẩu
```

---

## 1. Góc độ DEV — trạng thái, race, lỗi mạng

| # | Kịch bản | Kỳ vọng | Trạng thái |
|---|---|---|---|
| G1 | Google login thành công | GSI credential → exchange → vào portal, phiên khôi phục được sau reload | ✅ **owner xác nhận trên Chrome thật** |
| G2 | GitHub login thành công (popup) | Popup → callback postMessage → exchange → popup tự đóng → vào portal | ✅ **owner xác nhận trên Chrome thật** |
| G3 | GitHub popup bị chặn (AC-2.5) | `window.open` trả null → full-page navigation → callback tự exchange trong tab đó | ⚠️ Code có (OAuthButtons.tsx:119-123, callback nhánh không-opener); **chưa ai test tay** — checklist cho owner |
| G4 | User HỦY ở GitHub (`error=access_denied`) | Màn neutral "đã bị hủy" + link quay lại — không banner lỗi, không exchange | ✅ probe O1 PASS (real portal) |
| G5 | State mismatch / replay (CSRF) | Không exchange, màn thất bại "Phiên đăng nhập ngoài không hợp lệ" | ✅ unit (replay reject) + probe O2 PASS |
| G6 | Credential rác / provider từ chối | BE trả 401 TOKEN_INVALID (không rò 500), FE banner | ✅ probe BE: garbage id_token + garbage code → đều `401 TOKEN_INVALID "Provider authentication failed"` |
| G7 | GSI script fail (offline/adblock) | `loadGoogleIdentityScript` resolve false → ẩn mục Google, trang vẫn dùng được | ⚠️ Code có nhánh; chưa probe (headless chặn script khác GUI) |
| G8 | Double-click nút GitHub | 1 popup là đủ | ⚠️ Click nhanh → 2 popup; state thứ 2 GHI ĐÈ state thứ 1 → popup đầu sẽ fail mismatch khi quay lại. Mức thấp (user tự gây) — F-O3 |
| G9 | User đóng popup giữa chừng | Opener có phản hồi gì đó | ❌ **Im lặng hoàn toàn** — không timeout, không message, nút không bị kèm (busy chỉ bật khi nhận message) → UX gap — F-O1 |
| G10 | OAuth + `?redirect=` nội bộ | Popup path: opener giữ nguyên URL → honored | ✅ popup path (completePortalLogin đọc search của opener); ❌ **full-page fallback MẤT `?redirect=`** (callback URL không mang được) → về `/` thay vì route dự định — F-O2 |
| G11 | Admin login bằng OAuth | Role từ `/users/me` → `/admin` | ✅ cùng pipeline với E1b (completePortalLogin) |
| G12 | OAuth trên `/register` | Account mới verified → vào portal luôn (spec §1) | ✅ cùng component + pipeline |
| G13 | 429 rate-limit trên endpoint oauth | Banner "Quá nhiều yêu cầu…" | ✅ mapping có (RATE_LIMIT_EXCEEDED); ⚠️ OAuthButtons không có countdown/disable như form mật khẩu — bất nhất nhẹ — F-O4 |
| G14 | Handoff token cho extension sau OAuth | Giống form mật khẩu (FE-37) | ✅ cùng `completePortalLogin` — code path đã E2E-tested |

---

## 2. Góc độ SOLUTION ARCHITECTURE — ranh giới & composition

**Điểm tốt:**
- **Một pipeline, 3 entry point**: password form / Google credential / GitHub code đều hội tụ tại `completePortalLogin` (handoff + định tuyến) — không thể lệch nhau khi thêm provider mới.
- **Tách module đúng chiều**: `oauth.ts` (helpers thuần + exchange + GSI loader, không React) · `OAuthButtons.tsx` (UI + event) · `OAuthCallbackPage.tsx` (route handler) — mỗi tầng test độc lập.
- **Secret boundary đúng**: FE chỉ giữ public client IDs (`.env` inline được vào bundle là chấp nhận được); client secret chỉ trên BE. BE giữ quyền verify (aud/iss/exp, email_verified, code exchange).
- **Provider abstraction hợp lý**: 2 provider có flow bản chất khác nhau (id_token inline vs redirect code) — không ép chung một abstraction giả; BE `oauth(provider, raw)` gom điểm xác thực.
- **Callback page derive UI từ URL** (denied/mismatch đọc từ searchParams) — ít state, thân thiện React Compiler, không setState đồng bộ trong effect.

**Cần cải thiện:**

| # | Vấn đề | Mức |
|---|---|---|
| A-O1 | `exchangeGoogleIdToken`/`exchangeGitHubCode` trùng pattern unwrap envelope với `loginTokens` — có thể gom thành 1 helper `exchangeTokenPair(endpoint, json)` | P4 |
| A-O2 | `hasOAuthSession()` là dead code (export, không ai dùng) | P4 |
| A-O3 | Message handshake (`READHEAD_OAUTH_CODE`) chỉ có 1 listener tại OAuthButtons — nếu tương lai nhiều surface cần OAuth (không có hiện tại) sẽ phải nâng lên context/store. Ghi nhận, không làm | Note |

---

## 3. Góc độ SECURITY

| # | Bề mặt | Kỳ vọng | Trạng thái |
|---|---|---|---|
| S-O1 | CSRF trên authorize redirect | `state` random 16 byte (`crypto.getRandomValues`), lưu sessionStorage, **consume một lần**, validate TRƯỚC khi exchange | ✅ unit test roundtrip + replay reject + probe O2 |
| S-O2 | postMessage giữa popup ↔ opener | Callback chỉ postMessage về `window.location.origin`; opener bỏ message sai origin/sai shape (`isOAuthCodeMessage`) | ✅ 2 chiều đều origin-checked; unit test guard |
| S-O3 | Authorization code bị chặn bắt | Code một mình vô dụng — exchange cần `client_secret` (chỉ BE giữ); BE đổi code tại github.com trực tiếp | ✅ by design (BE .env giữ secret) |
| S-O4 | id_token Google giả mạo | BE verify `aud == google_client_id`, `iss` whitelist, `exp` chưa hết hạn, `email_verified` | ✅ auth_service.oauth:645-655; garbage → 401 (probe G6) |
| S-O5 | Account takeover qua email chưa verify | BE CHỈ link/create khi email provider **primary + verified** | ✅ BE lọc `row.primary && row.verified` |
| S-O6 | Reverse tabnabbing | Popup **không thể dùng `noopener`** (cần `window.opener` để postMessage về) — bề mặt chấp nhận được vì trang mở là callback first-party CHỈ postMessage, không điều hướng opener | ⚠️ Ghi nhận tradeoff trong code comment — F-O7 |
| S-O7 | Open redirect qua OAuth | Callback không redirect dış; mọi điều hướng sau login đi qua `safeInternalRedirect` | ✅ dùng chung guard đã probe L3 |
| S-O8 | Token storage sau OAuth | Giống form mật khẩu: access in-memory, refresh localStorage (XSS surface đã ghi nhận ở audit login S4) | ✅ nhất quán; rotate + revoke chain |
| S-O9 | Rate limit endpoint oauth | Nằm trong `PUBLIC_AUTH_PATHS` → nhóm "auth" 60/phút/IP (dev) | ✅ middleware.py:19-28 |
| S-O10 | Logging token | Không log token/id_token/code ở FE | ✅ module không có console/log path |

---

## 4. Góc độ TECHLEAD — bảo trì, coverage, quan sát được

| # | Vấn đề | Mức |
|---|---|---|
| T-O1 | **`OAuthButtons` chưa có component test** — popup open, message handler, busy/disabled state chỉ được phủ bởi probe + owner manual. Có thể test jsdom: mock `window.open` + postMessage event → assert exchange gọi đúng | P3 |
| T-O2 | Callback page có probe real (O1/O2) + derive logic; đủ dùng. Nếu refactor state, giữ 2 probe này làm regression | khuyến nghị |
| T-O3 | Observability: không có telemetry event cho oauth success/fail (errorTelemetry chỉ bắt global errors). BE có metrics 401/429. Đủ MVP | OK |
| T-O4 | `hasOAuthSession` dead code (A-O2) | P4 |
| T-O5 | Copy lỗi TOKEN_INVALID hiện English raw từ BE ("Provider authentication failed") — `authFlowMessage` chưa có case TOKEN_INVALID | P4 — F-O6 |
| T-O6 | Probe `probe-oauth-callback.mjs` giữ làm regression (như probe-login-audit) | đã giữ |

---

## 5. Góc độ BA — Acceptance Criteria Spec v2 §1/§2

| AC | Nội dung spec | Trạng thái |
|---|---|---|
| AC-2.1 | OAuth Google + GitHub trên trang login | ✅ **Đã build + owner đăng nhập thật thành công (2026-12-11)** |
| AC-1.1 | OAuth trên trang đăng ký | ✅ cùng component (`/register`) |
| AC-2.5 | OAuth popup-blocked fallback | ✅ Code + unit; ⚠️ **chờ owner test tay** (chặn popup → thử lại) |
| (ngầm) | User hủy OAuth không bị phạt/báo lỗi sai | ✅ probe O1 — màn neutral |
| (ngầm) | Link account cùng email (password + OAuth) | ✅ BE link bằng verified email — hành vi đúng chuẩn ngành; BA nên ghi vào spec làm quy tắc |
| (ngầm) | OAuth-only account (không mật khẩu) | ✅ AccountSettings đã có copy "Tài khoản đăng nhập bằng OAuth — không cần mật khẩu" + NO_PASSWORD_SET mapping |

**Kết luận BA:** OAuth đạt AC. 2 mục nên bổ sung vào spec khi cập nhật: (1) quy tắc link-by-verified-email, (2) hành vi khi user đóng popup giữa chừng (hiện im lặng — F-O1).

---

## 6. Findings tổng hợp (ưu tiên)

| ID | Mức | Phát hiện | Khuyến nghị |
|---|---|---|---|
| **F-O1** | **P3** | User đóng popup GitHub giữa chừng → opener **im lặng hoàn toàn** (không timeout, không thông báo) | Thêm: detect popup close (`popup.closed` poll hoặc `waitForClose`) → hiện banner "Cửa sổ đăng nhập đã đóng — thử lại"; hoặc timeout 2 phút |
| **F-O2** | **P3** | Full-page fallback (popup bị chặn) **mất `?redirect=`** → sau login về `/` thay vì route dự định | Truyền `redirect` qua state/params của authorize URL → callback đọc lại |
| **F-O3** | P4 | Double-click nút GitHub → 2 popup, state đè nhau → popup đầu fail mismatch khi quay về | Disable nút ngay khi click (busy=true trước window.open) |
| **F-O4** | P4 | OAuth banner 429 không countdown/disable như form mật khẩu | Đồng bộ cơ chế với LoginPage |
| **F-O5** | P4 | Dead code `hasOAuthSession` | Xóa hoặc dùng |
| **F-O6** | P4 | TOKEN_INVALID hiển thị English raw từ BE | Thêm case tiếng Việt vào `authFlowMessage` |
| **F-O7** | P3 (security note) | Popup flow không dùng được `noopener` (reverse-tabnabbing surface) | Đã mitigation bởi callback first-party chỉ postMessage; ghi nhận tradeoff, review lại khi thêm provider |

## 7. Bằng chứng real-stack

- **Unit**: 799/799 (gồm oauth.test.ts: state CSRF roundtrip + replay, authorize URL contract, message guard, exchange fills tokens, mapping lỗi mới; LoginPage.test.tsx 5 case)
- **Probe callback** (`probe-oauth-callback.mjs`): O1 cancel → neutral ✅ · O2 state mismatch → chặn exchange ✅ · zero page errors
- **Probe BE error-path** (curl thật): garbage id_token Google → `401 TOKEN_INVALID` · garbage code GitHub → `401 TOKEN_INVALID` (không rò 500)
- **Probe login-audit L7/L8**: popup github.com thật + GSI script/API ✅
- **Owner Chrome thật (2026-12-11)**: đăng nhập Google + GitHub thành công sau khi đăng ký origin/callback trong developer console
