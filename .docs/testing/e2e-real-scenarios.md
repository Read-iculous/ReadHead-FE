# Kịch bản Test E2E thực chiến (Real Backend, Zero-Mock)

Cập nhật 2026-12-09. Nguyên tắc: **mọi request đi tới BE thật, PostgreSQL/Redis thật, AI provider thật (Gemini BYOK), Chrome thật (Playwright `chromium` channel)**. Không dùng `route()` interception cho bất kỳ kịch bản nào dưới đây. Unit/Vitest mock suite (777 test) chỉ giữ vai trò regression nhanh — KHÔNG phải bằng chứng chấp nhận.

## Môi trường thật

| Thành phần | Địa chỉ | Ghi chú |
|---|---|---|
| BE — JWT (portal/admin) | `http://localhost:8000` | `DEV_USER_ID_AUTH_ENABLED=false` |
| BE — X-User-ID (extension profile) | `http://localhost:8001` | env `DEV_USER_ID_AUTH_ENABLED=true` |
| PostgreSQL + Redis | docker compose | `readhead_postgres`, `readhead_redis` |
| Web Portal | `http://localhost:5174` | `npm run dev:web` |
| Extension | `dist-extension/` (Load unpacked) | build thật, không stub |
| AI | Gemini `gemini-3.1-flash-lite-preview` | BYOK seed vào vault user test |
| Email | Resend, from `noreply@resend.dev` | inbox test: `23021716@vnu.edu.vn` |

Tài khoản: `admin@readhead.test` / `Admin#2026Test` (role admin, verified) — `reader@readhead.test` / `User#2026Test` (role user, verified).

Quy ước seed/dọn dẹp: tạo data qua API thật; giữa các test dùng `docker exec readhead_postgres psql` truncate bảng nghiệp vụ (reading_history, conversations, quiz, ai_feedback…) — không bao giờ đụng schema.

---

## A. Onboarding & Auth — FE-25, FE-37, FE-11

| ID | Kịch bản | Bước chính | Kết quả mong đợi |
|---|---|---|---|
| A1 | Wizard: Đăng nhập qua portal (handoff chính) | Load extension → popup bật → wizard bước **Đăng nhập** → deep-link portal `/login` → login `reader@readhead.test` | Portal phát `READHEAD_TOKEN_HANDOFF`; worker verify `GET /users/me`; wizard **tự chuyển** bước Hồ sơ; refresh token nằm trong `chrome.storage.local` (`readhead_ext_refresh`) |
| A2 | Wizard: Người dùng mới (X-User-ID) | Bước Hồ sơ → server `http://localhost:8001` → "Người dùng mới" → tên + Tạo hồ sơ | `POST /profiles` 201; Recovery ID (UUID) hiển thị bước Recovery; `GET /users/me` bằng X-User-ID OK |
| A3 | Khôi phục hồ sơ | "Đã có hồ sơ" → dán Recovery ID + server | Identity ghi local; panel vào thẳng workspace, không wizard lại |
| A4 | Session bền vững | Đóng-mở Chrome (reload context) | Vẫn authed; không flash login; access token refresh single-flight |
| A5 | Fallback handoff | Block đường chính (simulate mất SW) → portal điều hướng `chrome-extension://<id>/src/extension/handoff/index.html#…` | Trang tải có style; applyHandoff thành công; tab **tự đóng** |
| A6 | Tách biệt 2 client | Logout portal | Extension vẫn authed; login portal khác không đổi session extension |
| A7 | Anti-enumeration | Login sai email/mật khẩu | 401, thông báo trung tính, form giữ giá trị |

## B. BYOK Vault — FE-15, FE-38

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| B1 | Seed key Gemini thật (API) | `POST /api-keys` 201, `key_hint` chỉ hiện 3 ký tự đầu/cuối |
| B2 | Test connection thật | `POST /api-keys/test` 200 `valid: true` (đã chạy — PASS) |
| B3 | Key sai | `POST /api-keys/test` với key rác → lỗi hợp đồng (không 500), vault không đổi |
| B4 | Không bao giờ đọc lại key | `GET /api-keys` không chứa plaintext key ở bất kỳ field nào |
| B5 | Xóa key | `DELETE /api-keys/gemini` 204 → `POST /ai/stream` sau đó → 401/422 hướng dẫn thêm key |

## C. Đọc & AI — SSE thật — FE-04, 07, 08, 11, 12, 33, 34, 35, 36

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| C1 | Summarize stream (API thật) | `POST /ai/stream` 200; chuỗi `start → token* → citation → done`; text tiếng Việt hợp lệ (đã chạy — PASS) |
| C2 | Bubble quick-action trên trang thật | Chọn đoạn văn trên trang web thật → chip nổi → Explain → toast kết quả stream thật, có citations |
| C3 | Chat Side Panel + context trang | Mở panel trên trang thật → chat → câu trả lời引用 nội dung trang; conversation lưu DB |
| C4 | Tab rebind giữa stream | Bật stream tab A → chuyển tab B → stream vẫn render vào conversation tab A (header đúng tab gốc) |
| C5 | Quiz generate + grade | Chọn ≥300 từ → Quiz → stream thật → nộp bài → graded + lưu `GET /quiz` |
| C6 | Draft offline | Tắt BE (stop uvicorn) → chat vẫn soạn được, draft autosave; bật BE → draft còn, gửi được |
| C7 | SSE đứt giữa chừng | Kill BE giữa stream → panel hiển thị lỗi mạng, không treo spinner |

## D. Nội dung & Privacy — FE-09, 10, 16, 19, 29

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| D1 | Bionic/OpenDyslexic re-render | Bật trong panel → trang thật chuyển đổi render; tắt → DOM khôi phục, không mất text |
| D2 | Highlight + SPA re-hydration | Bôi đen → Highlight → `<mark data-highlight-id>`; điều hướng SPA rồi quay lại → highlight re-hydrate |
| D3 | Preflight dữ liệu nhạy cảm | Trang chứa chuỗi `sk-...` → gửi AI → preflight chặn + cảnh báo |
| D4 | Domain blacklist | Thêm domain → mở trang đó → không inject gì (chip/bubble vắng mặt) |
| D5 | Dwell → reading history | Đọc > ngưỡng trên trang thật → `POST /reading/history` trong DB → thấy trong portal `/dashboard` |

## E. Web Portal user — FE-20, 26, 38, 39, 42

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| E1 | Login thật | `/login` → dashboard; user thường về `/`, admin về `/admin` |
| E2 | Register + verify email (Resend thật) | Đăng ký `23021716@vnu.edu.vn` → mail thật đến inbox test → link verify → login được |
| E3 | Settings PATCH + 409 | PATCH version đúng → 200; PATCH version cũ → `409 SETTINGS_VERSION_CONFLICT` → refetch + resolve |
| E4 | Quiz history | `/quiz` bảng + filter from/to/status + chart accuracy khớp dữ liệu thật |
| E5 | Export data | `/me` export → JSON tải về chứa dữ liệu thật của user |
| E6 | Privacy Center delete | Xóa history/quiz thật → 200 → dữ liệu biến mất khỏi DB |
| E7 | Permission panel | 4 checkbox tổng hợp; toggle gọi API thật và phản chiếu trạng thái |

## F. Admin — FE-21

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| F1 | Gate | `reader` vào `/admin` → bị chặn; `admin` → vào được |
| F2 | Telemetry | `/admin/telemetry` hiện provider split/error rate từ dữ liệu thật vừa sinh ở nhóm C |
| F3 | User moderation | Danh sách user (thấy reader + admin) → ban/unban thật → user bị ban bị chặn ở login/API |
| F4 | Feedback review | Feedback thumbs từ FE-14/C2 hiện trong `/admin/feedback` |

## G. Sync & Conflict — FE-18

| ID | Kịch bản | Kết quả mong đợi |
|---|---|---|
| G1 | Sync 2 chiều | Đổi setting trên portal → extension sync về (cùng user); cursor opaque |
| G2 | Conflict 409 | Sửa settings đồng thời 2 nơi → một bên nhận 409 → refetch → hội tụ |

---

## Trạng thái tự động hóa

### Kết quả chạy thực tế (2026-12-09, suite `e2e/real/` — **22/22 PASS**)

| Project | Spec | Kết quả |
|---|---|---|
| `api` | A7, B2–B5, C1, C7, E3, F2, F3, G1, G2 | 14/14 PASS |
| `portal` | E1a–c, E2a, E4, E5, E6, E7, F1a, F1b+F2, F4 | 11/11 PASS |
| `extension` | A1+A2+A4 (wizard → portal login → handoff thật → profile :8001 → Recovery ID → workspace) | 1/1 PASS |

Chạy: `npx playwright test --config e2e/real/playwright.real.config.ts` (yêu cầu BE :8000/:8001, portal :5174, docker `readhead_postgres`). Tổng **26/26 PASS** (round 2, 2026-12-10). **34/34 PASS (2026-12-11)** — run đầu trên model refresh `gemini-3.5-flash-lite` (migration 0016, FE `GEMINI_MODEL` đổi theo): api 14, portal 11, extension 9 (round-2 8 + A1/A2), sạch cả C5 quiz lẫn D5 dwell 48.5s; không một fail lẻ nào cần rerun.

Probe nội dung thật (`scripts/probe-content.mjs`, vượt qua unit/E2E thông thường): onboarding wizard thật → seed BYOK Gemini key qua `POST /api/v1/api-keys` + PATCH settings → bài viết :8899 → drag-select → click chip "Giải thích" (CDP pierce closed shadow) → **SSE thật start→token*→done** hiển thị in-page toast + turn ghi vào `readhead.chat.*` với citations + conversationId BE thật.

### Bug thật được phát hiện bởi E2E thật (đã fix + commit)

1. **BE — key Gemini sai trả 502 thay vì 400** (`40b416b`): Google báo key không hợp lệ bằng HTTP 400 "API key not valid" (không phải 401/403) → rơi vào nhánh `UPSTREAM_AI_ERROR` 502 "retry manually" thay vì `400 KEY_VALIDATION_FAILED` theo hợp đồng FE-38. Fix trong `app/core/ai/errors.py` + 2 unit test.
2. **FE — portal login bị đóng băng vĩnh viễn** (`c594605`): Chromium không deliver `externally_connectable` messages tới extension unpacked (`--load-extension`) — `chrome.runtime.sendMessage` **không bao giờ settle** (không resolve/reject, callback cũng không chạy) → `await attemptHandoffToExtension()` treo → không điều hướng sau đăng nhập. Fix: race timeout 3s trong `sendTokenHandoff`, degrade xuống fallback URL (đã chứng minh hoạt động thật). Lưu ý môi trường test: `chrome.runtime.onMessage` trong panel tab của Playwright persistent context cũng không nhận broadcast — E2E dùng resume path (reload → `hasSession()`), cùng store state.

### Bug thật được phát hiện bởi đợt probe nội dung round-2 (đã fix — commit cùng đợt này)

3. **FE — content script fetch bị CORS của trang chặn (P0)**: content-script `fetch` tới BE phải tuân theo CORS của **page origin** — `host_permissions` chỉ miễn trừ extension-origin contexts, BE whitelist không chứa trang tùy ý → mọi call JSON từ content chết với network error. Fix theo hợp đồng (`extension-backend-contract.md`): content script không gọi backend trực tiếp — JSON đi qua message `API_PROXY` (SW fetch từ origin CORS-exempt rồi trả `{status, bodyText, retryAfter, requestId}`), SSE đi qua Port `"sse-proxy"` (`background/apiProxy.ts` mới + nhánh `isContentScriptContext()` trong `apiClient.ts` / `sseStreamReader.ts`).
4. **FE — crash module-graph giết SW router (P0)**: `identity.ts` đánh giá `window.localStorage` là **default parameter tại import-time** — trong SW (không có `window`) module graph nổ → SW boot xong mà **0 onMessage listener** → mọi `chrome.runtime.sendMessage` từ content/popup treo vĩnh viễn (không reject). Fix: `defaultIdentityStore()` lazy + window-safe; kèm `bootStep()` trong `background/index.ts` để một step hỏng không kéo chết các step còn lại, lỗi persist vào `chrome.storage.local["rh_boot_error"]` để chẩn đoán.
5. **FE — overlay host bị tái tạo, giết surface cũ**: `attachOverlay()` gọi lại tạo host closed-shadow mới mỗi lần → floating menu mount trước đó thành orphan (menu im lặng sau khi quiz-prompt boot). Fix: cache module-level `activeOverlay` trong `shadowRoot.ts` — mount lại trên cùng shadow root.
6. **FE — `/sync/pull` bản ghi shape lệch hợp đồng (§10)**: FE kỳ vọng `{payload}`-wrapper và `updated_settings` là mảng, BE trả bản ghi **flat** và `updated_settings` là **một object hoặc null** → panel sync crash `TypeError: e.updated_settings is not iterable`. Fix `types/sync.ts` + `syncClient.ts` + tests (hợp đồng §10 là chuẩn).
7. **FE - `Port.postMessage` JSON-hóa Uint8Array**: chunk byte qua port bị serialize thành plain object (`{0:..,1:..}`) mất type → content nhận stream rỗng dù SW gửi đủ 1616 bytes. Fix: SW gửi `Array.from(value)` (number array), content dựng lại `new Uint8Array(...)`; error-body cũng chuẩn hóa cùng kiểu.

### Bug thật được phát hiện bởi suite extension round-2 (đã fix - commit cùng đợt này)

8. **FE - drag-select của người dùng bị đóng băng (P1)**: `SelectionWatcher` report selection trên **mỗi** `selectionchange` giữa đường kéo chuột → floating menu mount giữa drag → `focus()` nút đầu tiên **phá vỡ native drag-select** (selection đóng băng sau vài ký tự — người dùng thật không thể quét chọn đoạn dài; bắt được bởi C5 khi drag chỉ chọn được 5 từ). Fix: gate `pointerDown` — chỉ report ở `mouseup`; kèm reset khi `blur` (kéo ra ngoài cửa sổ) + unit tests.
9. **FE - surface tương tác không click được dưới host `pointer-events: none` (P0)**: chỉ `FloatingActionMenu` đặt `pointerEvents: "auto"` — QuizToast (option/submit/close), QuickActionToast, HighlightPopover, ChatBubbleSurface **hoàn toàn vô hiệu với chuột** (submit quiz.disabled vĩnh viễn). Fix: bật `pointer-events: auto` trên 4 surface tương tác.
10. **FE - SPA interceptor không bao giờ bắt được pushState trên Chrome thật (P1)**: content script patch `history.pushState` trong **isolated world** — main world vẫn là native (verify bằng diag); inject `<script>` inline cũng bị chặn bởi **CSP của chính extension** (MV3 `script-src 'self'`). Fix: message `INJECT_SPA_PATCH` → SW `chrome.scripting.executeScript({world: "MAIN"})` (`spaMainWorldPatch.ts` tự chứa) → trang mirror điều hướng về content qua CustomEvent `"readhead:spa-url"`; D2 SPA re-hydration giờ pass thật.
11. **FE - panel gửi model fallback cứng, provider từ chối (P1)**: `useActiveModelStore` khởi tạo `gemini-1.5-flash` hardcoded và không bao giờ nhận `settings.default_model` đã seed → `UPSTREAM_AI_ERROR`. Fix: `adoptServerDefault()` mirror từ settings store (hydrate/PATCH/applyServerSettings), explicit choice (persisted hoặc trong phiên) luôn thắng; ModelSelector merge model ngoài catalog khi provider còn key.

### Bug BE phát hiện qua log :8000 khi chạy thật (đã fix — commit cùng đợt này)

12. **BE - `test-connection` kèm `model` crash 500 với gemini/claude (P1)**: `api_key_service.test_connection` gọi `provider.probe_model(data.model)` nhưng chỉ `OpenAIProvider` có method đó (thêm từ BE-33) → `POST /api/v1/api-keys/test` với provider `gemini` + model trả **500 `AttributeError: 'GeminiProvider' object has no attribute 'probe_model'`** (bắt được trong log :8000 thật). Fix: default `probe_model()` trong `BaseAIProvider` — drain một ping tối thiểu qua streaming pipeline của từng adapter, lỗi map qua `provider_error` chung; OpenAI giữ override completion 1-token. 4 unit tests mới (mọi adapter có probe_model; drain gemini/claude; model bị từ chối → `UPSTREAM_AI_ERROR`). Verify thật (:8000 thật + key Gemini thật): gemini + `gemini-3.5-flash-lite` → **200** "Connection test passed for model gemini-3.5-flash-lite"; không model → 200; model bogus → **502 UPSTREAM_AI_ERROR** kèm message (không còn 500).

### Bug thật được phát hiện bởi probe quick-actions round-3 (đã fix — commit cùng đợt này)

13. **FE - chọn lại ĐÚNG đoạn văn vừa action thì menu chết (P2)**: probe thật cho thấy sau khi bấm chip (Tóm tắt chạy OK, 1054 ký tự SSE thật), kéo chọn lại **cùng đoạn văn** không bao giờ hiện lại menu — **ba tầng nguyên nhân chồng nhau**, chỉ lộ hết khi instrumentation CDP thật (`RH_KEEP_CONSOLE=1` + `Runtime.consoleAPICalled`; production build drop `console.*` nên log tàng hình, và `page.on("console")` không bắt được isolated world). (a) Guard chống spam `SelectionWatcher.evaluate()` (`selection.text === lastReportedText → return`) chỉ xóa khi selection rỗng → re-select cùng đoạn bị coi là spam. Fix (a): xóa `lastReportedText` trên mousedown bắt đầu NGOÀI overlay host. (b) `window.addEventListener("blur", () => menu?.dismiss(), true)` với **capture=true** bắt blur của *mọi element*: cleanup unmount restore focus vào `body` tường minh → lần re-mount sau `button.focus()` khiến `body` fire blur → menu tự dismiss một tick sau khi show. Fix (b): chỉ dismiss khi `event.target === window`; "click ngoài đóng menu" chuyển sang mousedown-outside-overlay gate. (c) **Nguyên nhân thật cuối cùng (diag CDP: mousedown fire, mouseup KHÔNG BAO GIỜ fire)**: mousedown **trong selection còn sống** + kéo = browser khởi động **native text drag-and-drop** (hành vi chuẩn — kéo chữ đã chọn), drag loop nuốt mousemove/mouseup → watcher không bao giờ evaluate → menu không re-show, trong khi mousedown-gate đã dismiss menu từ trước → người dùng mất menu vĩnh viễn sau cú drag bị hủy. Fix (c): mousedown-gate **miễn điểm nằm trong selection đang sống** (gesture mơ hồ — click thường sụp selection, drag thành text-drag; watcher sẽ quyết định qua mouseup/selectionchange); đồng thời `SelectionWatcher` report **null khi selection sụp** (contract `SelectionCallback` nhận `SelectionInfo | null`) để menu tự dọn khi click thu hẹp selection. CDP-diag xác nhận: drag trong selection (text-drag hủy) → menu **tồn tại**; drag text khác → menu re-show; click sụp selection → menu tự đóng. 3 unit tests mới (same-text re-report; overlay mousedown không re-arm; collapse → null report) — suite SelectionWatcher 15/15, tổng suite **788/788** + tsc + lint sạch. Probe `probe-quickactions.mjs` cập nhật theo flow người dùng thật: click trung hòa selection trước khi chọn lại.

14. **FE - "Hỏi AI" in-page (chat bubble iframe) chết hoàn toàn trong production build (P1)**: probe thật mở chat surface từ chip → `net::ERR_FILE_NOT_FOUND` trên `src/extension/chatsurface/main.tsx` — CRXJS copy **verbatim** các trang HTML khai báo trong `web_accessible_resources` (không đưa vào build pipeline), nên dist ship bản raw tham chiếu `./main.tsx` không tồn tại → iframe trắng, composer không render (đúng defect FE-37 handoff đã gặp — trang handoff được cứu bằng `patch-handoff.mjs`, chat surface thì không). Fix: `scripts/patch-chatsurface.mjs` (wire vào `npm run build` sau `patch-handoff`) — esbuild bundle `main.tsx → main.js` (stub CSS import, define `import.meta.env.*`) và rewrite dist page link đủ **3 stylesheet đã compile** (`globals-*.css` Tailwind, `vendor-markdown-*.css` KaTeX/Prism, `index-*.css` component) vì surface render full SidePanelApp + markdown + quiz cards. Regression guard mới trong `smoke-extension.mjs`: trang chat surface phải mount React content (9/9 checks pass). Phát hiện phụ: highlight DELETE **không phải bug** — BE dùng soft-delete (`is_deleted=true`, version+1), assertion `COUNT(*)` của probe đếm cả tombstone; `waitToastText` của probe chờ nội dung MỚI khác action trước vì quick-toast là single-slot (body vẫn giữ text action cũ đến khi stream mới bắt đầu).

15. **FE - chat bubble iframe render wizard ONBOARDING thay vì workspace chat (P1, lộ ra sau khi fix #14)**: iframe mount đúng (không còn 404) nhưng hiện "Sẵn sàng đọc!" (DoneStep) thay vì chat có composer — `chatsurface/main.tsx` **thiếu `setIdentityStore(createAdapterIdentityStore())`** mà `sidepanel/main.tsx` và `popup` đều có → iframe boot với identity store MẶC ĐỊNH (đọc `window.localStorage` — rỗng trong extension page) → `authed=false` → gate FE-25 render wizard; wizard resume ở bước `done` vì state `{step:"done"}` đã được panel persist trước đó. Fix: thêm swap y hệt sidepanel (`chatsurface/main.tsx`); `getStorageAdapter()` tự detect chrome env nên chỉ thiếu đúng dòng này. Verify: screenshot probe trước/sau — trước: splash onboarding, không composer; sau: composer trong frame (`[data-rh-composer]` qua Playwright Frame — iframe extension là OOPIF, CDP `DOM.getDocument` của trang không xuyên vào được).

Lưu ý vận hành provider (không phải bug của ta): `gemini-2.5-flash-lite` bị Google ngừng cấp cho user mới (404 "no longer available to new users"); `gemini-3.1-flash-lite(-preview)` đang 503 "high demand" theo từng đợt — `GEMINI_MODEL=gemini-3.1-flash-lite-preview` trong `e2e/real/helpers.ts` có thể flake tạm thời; 503 map đúng thành 502 UPSTREAM_AI_ERROR.

### Kết quả extension round-2 (2026-12-10, suite `e2e/real/extension-round2.spec.ts` - **8/8 PASS**)

| Test | Luồng thật | Bằng chứng BE |
|---|---|---|
| C0 | onboarding wizard → portal login → handoff → profile :8001 → seed BYOK Gemini + PATCH default_model → article rig :8901 + panel re-bind | `api_keys` + `users.settings` |
| C3 | panel chat hỏi về nội dung trang → trích xuất thật → Gemini stream thật | row `conversations` theo recoveryId |
| C5 | drag chọn ≥20 từ → chip Quiz → generate thật → trả lời 4 câu (re-walk CDP từng click, `DOM.scrollIntoViewIfNeeded`) → submit → review | row `quiz_records` có `submitted_at` |
| D1 | write `readhead_accessibility` → bionic wrappers `data-rh-bionic-rest` + OpenDyslexic font → revert phục hồi nguyên văn text | storage.onChanged local-first |

> [!NOTE]
> **D1 đã lỗi thời (2026-12-18)**: cơ chế span-injection + `readhead_accessibility` local-first bị THAY THẾ bởi BE-38 (pretext Reader overlay — on-demand qua nút Re-render trên trang, config sync từ `rerender_config`). Scenario này chỉ còn giá trị như một bản ghi E2E lịch sử; kịch bản thay thế cần vẽ overlay trong shadow host và bấm pill.
| D2 | Highlight chip → `<mark data-highlight-id>` + POST → pushState `/spa-away` gỡ mark → quay lại re-hydrate từ BE | row `highlights` |
| D3 | trang riêng chứa khóa `sk-…` → chip Giải thích → preflight chặn trong trang, không stream | audit log |
| D5 | dwell nhìn thấy ≥10s → SW POST `/reading/history` (heartbeat 5s, flush pagehide) | row `reading_history` ≥10s |
| D4 | PATCH `blacklisted_domains:["localhost"]` → zero DOM injection → unblock → injection quay lại | `users.settings` |

Tổng suite thật: **34/34 PASS** (api 14, portal 11, extension 1 + round-2 8). Lưu ý vận hành: E4 portal từng fail 1 lần do Gemini 502 nhất thời (UPSTREAM_AI_ERROR) — rerun pass; không phải regression.

### Phân loại còn lại

- **Chạy full-auto được** (Playwright + API thật + psql cleanup): A1–A7, B1–B5, C1, C4 (API-level rebind), C6, C7, D2–D5, E1, E3–E7, F1–F3, G1–G2.
- **Cần trình duyệt thật có nội dung động** (vẫn auto được nhưng flakier): C2, C3, C5, D1.
- **Cần người thật**: E2 (đọc hộ inbox — tôi có thể xác nhận mail đã GỬI qua API Resend), cảm nhận UI, camera gaze (đang pause).
