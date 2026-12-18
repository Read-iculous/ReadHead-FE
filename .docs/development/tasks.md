# ReadHead-FE — Frontend Implementation Task Breakdown

This document defines the complete frontend implementation roadmap derived from BRS, SRS, SyRS, OpsCon, `.docs/`, and `.agents/rules/`. Every task adheres to a standardized senior-grade specification format: **Task Name & ID**, **Feature Reference**, **Description**, **Plan & Codebase**, **Scenarios & Edge Cases**, **Senior 4-Lens Validation** (👔 BA, 🛠️ TechLead, 🚀 DevOps, 🏛️ Software Architecture), **Acceptance Criteria**, and **Verification / Screenshot**.

---

> **REBUILD BASELINE (2026-12-07)**: the repository was reset for a full rebuild — `src/` and `package.json` are **deleted**; the previous build lives only on branch `backup/e84a7e7-truoc-khi-dap`. [implementation-status.md](implementation-status.md) describes that **previous build** and must be re-verified after porting, not treated as current state. Contracts are synced to backend `0de3e85` (**BE-35**, 2026-12-07 — supersedes the `450a457` snapshot referenced in older notes below).

> ⚠️ **SPEC V2 RESTRUCTURE (2026-12-07)**: kiến trúc trang/bề mặt FE đã được owner định nghĩa lại — xem [FE Spec v2](../ui/fe-spec-v2.md) + `ui/extension-surfaces.md` + `ui/web-dashboard.md` (đã viết lại). Các task FE-01..FE-42 dưới đây giữ nguyên mô tả chi tiết làm **logic nền**, nhưng bề mặt đích của một số task đã đổi — xem bảng mapping và các task delta **FE-33..FE-41** ở cuối tài liệu (§ "Spec v2 delta") trước khi triển khai. Task mâu thuẫn trực tiếp với spec v2: FE-09 (thay bằng spike pretext FE-40, giữ làm fallback), FE-11 (thay bằng chat surface 2 mode FE-34), FE-15 (Popup đơn giản hóa FE-41 + bỏ Options page), FE-20/22/26 (tái cấu trúc web portal FE-38), FE-25 (Auth deep-link + token handoff FE-37), FE-35→FE-42 (đổi số, bề mặt chuyển web portal).

> **Gaze-adaptive feature spec'd (2026-12-05, not implemented)**: camera-based difficult-paragraph detection with manual AI suggestion is fully specified — see [gaze-adaptive-assistance spec](../features/gaze-adaptive-assistance.md) and its [task breakdown GZ-001..009](../features/gaze-adaptive-tasks.md). ADR-18 records the client-side ONNX decision. These tasks use the `GZ` ID range and do not consume FE-33+ numbering; **all GZ tasks are deferred / pending go-no-go spike (GZ-001)**.

> **Auth mode (supersedes JWT bodies below)**: the owner chose **User-ID-only local access** (`X-User-ID` header, no JWT/OAuth/refresh) for this build — see the banner in [extension-backend-contract.md](../api/extension-backend-contract.md). Task bodies FE-03 and FE-25 still describe the legacy JWT/OAuth design; annotations inside those tasks mark what applies now. Full-roadmap criteria remain the future target.

### Rebuild status matrix (2026-12-07)

| Task | Phase | Rebuild direction | Note |
|---|---|---|---|
| FE-01 | 1 | ✅ **done 2026-12-07** | Scaffold rebuilt on `feat/fe01-scaffold` (`be97f5c`) with latest-stable pins (Vite 8.4.1, CRXJS 3.0.0, ESLint 10, TS 5.9.3, react-query 5.108, react-router 7.18); no Options page (Spec v2); web = single SPA entry. `technical/dependencies.md` pins superseded — see its banner |
| FE-02 | 1 | ✅ **done 2026-12-07** | Design system rebuilt fresh (backup had an empty tailwind config): `--rh-*` token sheet (light/dark/high-contrast, `:root` + `:host`), 9 Radix/Shadcn primitives, Skeleton/EmptyState/ErrorBanner, ThemeProvider with instant re-binding, shadow-dom.css compiled `?inline` into the content bundle; 16-test suite incl. keyboard AC + closed-shadow mount |
| FE-03 | 1 | ✅ **done 2026-12-07 (re-scoped)** | Typed contract + **fetch-based** client (task allowed Axios/fetch; backup-proven fetch chosen, axios dep skipped) — `types/{api,auth,settings}.ts` (envelopes, PageData, User, Settings BE-35, ApiKeyMeta BE-34), `api<T>()` unwrap, `apiEnvelope`/`apiRaw`, `ApiError` (code/field/Retry-After/X-Request-ID), §12 session-end purge, identity store abstraction (X-User-ID; chrome.storage backend lands with FE-06/FE-25), utf8 byte utils. **JWT lifecycle skipped per annotation** — legacy TokenPair kept as wire doc only |
| FE-04 | 1 | ✅ **done 2026-12-07** | SSE engine rebuilt (not ported — old code lacked guard/watchdog/hook): `sseStreamReader.ts` (SSEParser with split-UTF-8/CRLF/multi-line data, `streamAI` typed dispatch, exactly-one-terminal discipline, 30s idle watchdog reset on every byte incl. heartbeats, EOF→`StreamInterruptedError`, max-2 concurrency guard, abort cancels reader + frees slot), `useAIStream.ts` (duplicate-submit guard, stop preserves partial text, stale-turn event drop, unmount abort). X-User-ID at handshake only — no mid-stream re-auth per spec |
| FE-05 | 1 | ✅ **done 2026-12-07** | Zustand 5.1.0 stores + unified storage adapter: `storageAdapter.ts` (chrome.storage.local/session ↔ localStorage, one `KvStorage` interface, quota-fail → evict `readhead.article.*` → retry once), `useAuthStore` (X-User-ID identity, instant no-network bootstrap, connectProfile, logout), `useTabContextStore` (per-tab isolation, `switchTab` full-replace, draft persisted for update-survival, selection ephemeral), `useSettingsStore` (Auth Gate: hydrate no-op + update throws `AuthRequiredError` when signed out; cache-first hydrate; PATCH optimistic concurrency w/ 409 server_record adoption), identity key normalized to `readhead_auth` |
| FE-06 | 2 | ✅ **done 2026-12-07** | SW rebuilt stateless (ADR-02, zero in-memory cross-turn state): typed message bus (`messages.ts` union + guard, Result envelope, unknown-type drop, guarded senders → `ExtensionContextInvalidatedError`), `tabTracker.ts` (onActivated/onUpdated/onRemoved → `TAB_CONTEXT_SWITCHED` broadcast, active tab in `chrome.storage.session`), install/update re-injection into http(s) tabs (restricted schemes skipped), context-menu + `Ctrl+Shift+Y` openers, background-sync alarm (FE-31 wires real sync), alarms in SW. Per rebuild matrix (Spec v2): popup **has no** "Open Side Panel" button — bus route `OPEN_SIDE_PANEL` kept for the chat-surface mode path. SW bundle 3.6 KB (< 50 KB AC) |
| FE-07 | 2 | ✅ **done 2026-12-07** | Built fresh (not in backup): `SelectionWatcher.ts` (capture-phase listeners, <3 chars/whitespace/editable-field/double-click-single-word filters, 10KB UTF-8 truncation without splitting code points, dedup re-reports, full dispose), `shadowRoot.ts` (`<readhead-overlay-root>` + closed shadow root, `:host{all:initial}` immunity), `FloatingActionMenu.tsx` (5 chips, 8px-above positioning with viewport clamp + vertical flip, Tab focus trap, Escape dismiss with focus restore, truncation warning chip, Alt+R / Ctrl+Shift+E hotkeys yielding to host), dispatch via `READHEAD_ACTION` + `GET_TAB_INFO` (echo sender.tab.id). **Per rebuild matrix (Spec v2)**: FE-33 will take over Explain/Summarize/Translate as in-page toasts — only "Ask AI" opens the chat surface; the dispatch swap lands with FE-33. 19 new tests; content bundle 27KB (7.9KB gzip) |
| FE-08 | 2 | ✅ **done 2026-12-07 (PDF slice excluded per owner)** | `DOMExtractor.ts` (`@mozilla/readability` 0.6.0 on a DOM clone — never mutates host tree; tiered fallback: readability → high-density text-node container scan → <150 chars = protected-page guidance; text capped at the 102,400-byte `page_content` budget; `isCrossOriginFrame` guard), `spaInterceptor.ts` (hooks pushState/replaceState with pristine restore on uninstall, popstate/hashchange, `<title>` MutationObserver, 250ms debounced dedup), content wiring (URL change → dismiss bubble + `TAB_URL_CHANGED` + auto re-extract + `PAGE_CONTENT_EXTRACTED` broadcast; answers `EXTRACT_PAGE_CONTENT`). **PDF ingestion skipped per rebuild matrix owner decision** ("PDF ingestion excluded by owner — skip the PDF slice"); dep `pdfjs-dist` not shipped — 14 tests of the slice removed with it |
| FE-09 | 2 | ✅ **done 2026-12-07 (fallback path — FE-40 spike quyết định hướng chính)** | `AccessibilityRenderer.ts` built fresh: **VDOM-safe bionic** — original Text node stays in tree (emptied) + wrapper span INSERTED after it (never removes/replaces host nodes → no React `removeChild` crashes; splitText-free topology), 40% fixation (user-confirmed; words ≤ 2 chars skipped, unicode-aware), `WeakMap<Text, {text}>` O(N) restore + `data-rh-bionic-rest` marker **self-heal** at boot (extension-update orphans), design-system line-height presets only (BE 1..3 → 1.5/1.75/2.0, clampLineSpacing), no color/background injection (dark-mode safe), `!important` scoped to our own style element, **overflow guard** (measure before/after per container → revert + `data-rh-bionic-skip`), **incremental > 10k words** (IntersectionObserver visible-first + requestIdleCallback drain), gates: canvas/iframe-first ≥ 60% area + blacklisted_domains + PDF-viewer n/a. **Local-first prefs** (user-confirmed): `accessibilityPrefs.ts` — `readhead_accessibility` in chrome.storage.local, `chrome.storage.onChanged` applies toggles in EVERY open tab instantly with zero BE dependency; `useSettingsStore` mirrors BE `accessibility_profile` → local on hydrate/PATCH (local→BE direction = FE-41 toggle UI). Font `OpenDyslexic-Regular.woff2` 101KB via `web_accessible_resources` + `chrome.runtime.getURL`, fallback stack + `font-display: swap`. Popup has no toggle yet (FE-41). Per matrix L1470 this is the **fallback**; FE-40 pretext spike decides the primary path |
| FE-10 | 2 | ✅ **done 2026-12-07** | `DwellTracker.ts` built fresh (local-first heuristic engine): per-paragraph dwell (≥25 words **or** ≥150 chars filter; `article p, main p` via IntersectionObserver highest-ratio resolver; **L7 fix 2026-12-16**: `paragraphWatcher.ts` falls back to prose `<p>` (≥80 chars) outside nav/header/footer/aside/form when the landmarks hold <3 prose paragraphs, re-scans late-rendered DOM via a debounced MutationObserver, and resets on SPA navigation), sensitivity map `{low:45, medium:25, high:15}`s (contract §7), **attention guards** — >45s zero-activity pauses the timer, `document.hidden` pauses immediately, return-from-absence resets the stale accumulator (no instant re-fire), offline (`navigator.onLine`) + unauth + `privacy_mode_enabled` + blacklist gate re-checked every tick; **fatigue policy** — dismissal (chip X / Escape) → 5-min domain cooldown + next-3-paragraph suppression + 90s inter-hint gap + max 3 hints/article, all persisted in `chrome.storage.session` (background `setAccessLevel("TRUSTED_AND_UNTRUSTED_CONTEXTS")` at boot; dies with browser session per AC); `ProactiveHintChip.tsx` in the closed shadow overlay (bottom-right, fade/slide, `role=status`, Escape-to-dismiss), canonical action **"Đơn giản hóa đoạn này"** → READHEAD_ACTION `simplify` (FE never auto-executes `suggested_action`; toast = FE-33); optional insight line only when BE returns it (personalization consent; 2/day/domain cap is BE-owned) with its own Dismiss → one fire-and-forget `POST /ai/proactive/dismiss`; `POST /ai/proactive-suggest` sent with `{page_url, paragraph_text ≤20k, dwell_time_seconds 0-3600}` — `has_suggestion:false` = no chip/no error; **every error path (500/502/SENSITIVE_DATA_DETECTED/network) is silent**: no chip, no toast, no modal, only `console.warn`; SENSITIVE_DATA_DETECTED on this path never opens Feature-H; toggle-off/logout/blacklist dismisses visible chips instantly via `storage.onChanged` + online/offline listeners; SPA navigation hides stale chip (no cooldown) + resets per-article cap. 21 new tests (DwellTracker 15 + chip 6); full suite 180/180 |
| FE-25 | 2 | ✅ **done 2026-12-08 (re-implemented)** | **First-Run Onboarding Wizard trên Side Panel** (legacy Auth→BYOK body superseded; BYOK về Web Portal theo Spec v2). Wizard 3 bước thay thế prompt tĩnh cũ: **(1) Hồ sơ** — 2 tab "Người dùng mới" (full_name trim 1–150, không NUL, validate inline trước khi gọi API) hoặc "Đã có hồ sơ" (Recovery ID UUIDv4 + server address; identity ghi 1 lần atomic rồi verify bằng `GET /users/me`, 404 `USER_NOT_FOUND` → **rollback identity** + giữ nguyên input); server address tùy chọn (mặc định bundled API origin, `normalizeApiOrigin`, truyền qua per-request `apiOrigin` override và persist vào identity). **(2) Mã khôi phục** — hiển thị Recovery ID + server, nút copy, **checkbox xác nhận đã lưu mới mở "Tiếp tục"**. **(3) Hoàn tất** — summary + BYOK portal pointer; đây là **nơi duy nhất ghi `onboarding_completed: true`** + clear draft. Retry discipline: `profile_id` UUIDv4 client-generated **persist trong draft** và **REUSE qua các lần retry mạng** (không auto-retry POST); **409 `PROFILE_ID_CONFLICT` → mint UUID mới**; lỗi mạng giữ nguyên giá trị form; offline block submit với banner, không bao giờ coi probe fail là câu trả lời phủ định. Persistence: `onboardingState.ts` (`readhead_onboarding`, **local-only, không sync**) — mỗi transition persist `{step, onboarding_completed, draft}` an toàn MV3 worker-death; wizard resume đúng bước + draft khi mở lại. Boot gate `SidePanelApp`: không identity → wizard chiếm surface (không guest mode); **fast-path**: có identity (cài lại/máy mới) → auto-mark completed, không chạy lại wizard. `connectProfile` mở rộng nhận `apiOrigin`. 24 test mới (service 7 + wizard 17: resume, fast-path, skip rules, 409 vs network retry, rollback, offline); suite **498/498**, type-check/lint/build/build:web/smoke 7/7 xanh |
| FE-29 | 2 | ✅ **done 2026-12-08 (ported)** | **Reading History Recorder (Content Script + Background dwell aggregation)** — `POST /reading/history`, hoàn toàn im lặng (no UI, no i18n keys). **Content probe** (`readingHistoryProbe.ts`, port từ backup `readingTime.ts`): đo dwell visible 1s/tick (elapsed cap 2s), pause khi `document.hidden` / inactive > 45s (reuse `INACTIVITY_PAUSE_MS` FE-10) / gate FE-41+FE-16 off / không có prose `article p, main p`; top frames only; **không bao giờ gọi mạng** — gửi delta qua bus `READING_DWELL_TICK` (heartbeat mỗi 5s dwell mới, flush `flush:true` trên pagehide / visibility→hidden / SPA URL change; flush 0s vẫn báo để finalize). **Background recorder** (`readingHistoryRecorder.ts`): accumulator per `tabId+page_url` + persist partial dwell vào `chrome.storage.session` (MV3 worker restart resume, **không double-count**, snapshot URL khác bị loại); **1 POST mỗi page per browser session** với tổng giây tích lũy, gate ≥ 10s (201/200-skip đều là thành công im lặng); gates: **Privacy Mode ON / blacklist → không request + mark not-recordable session** (mirror BE 200-skip A2.6), **không identity → idle** (không stray 401), **offline → drop, không queue** (ADR-07); **boot retry queue** `chrome.storage.local`: record park TRƯỚC POST, xóa sau success — worker kill mid-POST → record được re-POST ở boot kế tiếp (loss bounded 1 POST, known-issues A10.3), offline lúc boot → drop; dedupe FIFO cap 300 URL/session; `chrome.tabs.onRemoved`/`onUpdated` flush exactly-once; sender validation frameId 0 + http(s). 31 test mới (recorder 20: threshold/dedupe/privacy/offline/resume/tab-close/boot-queue; probe 11: gates/heartbeat/flush/caps); suite **529/529**, type-check/lint/build/build:web/smoke 7/7 xanh |
| FE-11 | 3 | ✅ **done 2026-12-08 (lõi — spec v2: logic nền của chat surface FE-34)** | `SidePanelApp.tsx` rebuilt: **boot skeleton** (storage-first identity read; sign-in prompt chỉ render sau khi boot kết luận không có session — không bao giờ flash login giữa restore; `refreshUser`/settings hydrate sau paint, lỗi chỉ degrade) + **Tab Isolation Coordinator** (`tabIsolation.ts`, ADR-12): `reading_session_id` UUIDv4 per tab đăng ký trong `chrome.storage.session` (`readhead.tabsession.<tabId>` —_lifetime đồng nhất tab sessionStorage; panel document KHÔNG đọc được sessionStorage của tab host, ghi chú deviation trong code), tab đóng → dọn key qua `tabs.onRemoved`, **requestId guard** chống race rapid-switch (activation stale bị drop, không đè view), re-key React `key={reading_session_id}` teardown sạch; switch drive bởi broadcast `TAB_CONTEXT_SWITCHED` (FE-06 tracker) + `chrome.tabs.query` initial; helper `onExtensionMessage` thêm vào messageBus cho panel-side subscribe. `HeaderBar.tsx`: domain badge (hostname), connection status (online/authed), nút xóa hội thoại (re-mint session id, re-key sạch), `ModelSelector.tsx`: dropdown 3 model canonical (`gemini-1.5-flash`, `gpt-4o-mini`, `claude-3-5-sonnet`) map từ `GET /api-keys` key active; thiếu key → badge cảnh báo + nút [Mở] deep-link Web Portal `/settings` (`VITE_WEB_PORTAL_URL` — Spec v2 không còn Options page); chọn model cập nhật `useActiveModelStore` ngay lập tức (persist `readhead_active_model`; mirror BE default_provider = FE-18); custom key không chọn ở đây (portal-managed). `WelcomeView.tsx`: history-less tab → pills "Tóm tắt bài viết"/"Trích ý chính" prefill draft (composer gửi = FE-12). ADR-15 ghi chú: stream controller panel-level (FE-12) nằm NGOÀI re-key — không bao giờ abort stream khi đổi tab. 16 test mới (tabIsolation 9 + ModelSelector 7); suite 196/196 |
| FE-12 | 3 | ✅ **done 2026-12-08 (render trong Side Panel — khi FE-34 xong sẽ host trong chat surface 2 mode)** | `streamRunner.ts` = **panel-level stream controller (ADR-15)**: stream nằm NGOÀI re-key — đổi tab giữa stream tiếp tục render vào hội thoại của tab gốc, header hiện badge "Đang stream ở tab khác", Stop = abort duy nhất; event routing: `start`→lưu `conversation_id` per session, `token`→append, `citation`→dedup theo `source_id`, `done`→finish (nullable tokens chỉ render khi non-null; `finish_reason:"length"`→notice incomplete, không auto-retry; `uncertainty_flag`→chip riêng), `error`→ERROR_POLICY map: `UPSTREAM_KEY_INVALID`/`UPSTREAM_QUOTA_EXCEEDED`/`NO_ACTIVE_API_KEY`→banner + deep-link Web Portal `/settings`, `UPSTREAM_AI_ERROR/TIMEOUT`→retry thủ công, `PERSISTENCE_FAILED`→"Không lưu được" + Copy rescue + Retry, `CONVERSATION_BUSY`(409)→modal không auto-retry, `USER_SUSPENDED`/`UNAUTHORIZED`→purge session về sign-in, **mã lạ→ErrorBanner chung + raw code** (FE-31 telemetry hook = console.warn); silent disconnect (`StreamInterruptedError` eof/idle-timeout — watchdog 30s reset mỗi byte kể cả heartbeat, FE-04)→badge interrupted + **Retry stream lại từ đầu** (turn mới, giữ nguyên partial, không merge); AbortError (Stop)→settle yên lặng; **partial text KHÔNG BAO GIỜ bị vứt ở mọi nhánh lỗi**. `useChatStore`: turns per `reading_session_id`, persist `readhead.chat.<sessionId>` (chrome.storage.local, cap 100 turns, **turn ephemeral Privacy Mode không bao giờ persist**), `buildEphemeralHistory` ≤10 messages/16KB trim oldest-first; `MarkdownViewer`: react-markdown 10 + remark-gfm (table/strikethrough) + remark-math/rehype-katex (KaTeX CSS bundle local, không CDN), Prism highlight (ts/js/py/json/bash/css/html) + nút Copy, **dangling markdown render as-is** (fence không đóng = code block CommonMark, `$` không đóng = raw text, không fake-close), memoized (historical messages không re-parse khi đang stream), typing cursor khi streaming; `CitationPill`: click→`SCROLL_TO_CITATION` message→content script **match bằng text_snippet** (whitespace-normalized, không theo index p-N — FE không gửi indexed content), `scrollIntoView` center + glow tạm 2.2s, miss→pill disabled "Nguồn không còn trên trang" (tab đóng/SPA→`sendToTab` throw→missing); `MessageList`: `aria-live="polite"`, auto-scroll stick-to-bottom + **pause khi user cuộn lên** (`shouldStick` pure); `PromptInputBox`: auto-resize, char count 2000, pill "Hỏi về trang", draft persist qua tab-context store, badge Privacy Mode ở composer. **Deferred**: sync status chip `useSyncStatusStore` (FE-17/18 sync client chưa build — thêm khi sync landed). 26 test mới (ChatMessageItem 11 + streamRunner 11 + citationScroll 4); suite 222/222 |
| FE-13 | 3 | ✅ **done 2026-12-08 (card trong Side Panel — Spec v2: FE-36 sẽ thêm toast + gen từ selection + auto-gen)** | Hệ thống quiz tương tác hoàn chỉnh trong Side Panel. `useQuizStore.ts`: state machine `idle→generating→active→submitting→graded` (không bao giờ spinner vô hạn, không auto-retry) — `POST /quiz/generate` `{page_url, page_text ≤102.400 bytes, page_title?, bypass_protection?}`; **gate client-side <300 từ** → banner "Bài viết quá ngắn…" không gọi API; `422 UNREPRESENTATIVE_SOURCE` → trigger disabled cho CÙNG page (sticky, khác page re-arm); `POST /quiz/{id}/submit` `{answers:{"<id>":0-3}}` — key là STRING của `question_id` số, FE không bao giờ tự chế id; `score` = SỐ CÂU ĐÚNG (render X/Y, không tự quy đổi %); lỗi map: `INVALID_ANSWER_SET`/`VALIDATION_ERROR`→reset về danh sách câu hỏi canonical + đánh dấu hết (không giữ id lạ), `QUIZ_ALREADY_SUBMITTED`→giữ answers + banner (options đã khóa disabled sau nộp), `QUIZ_NOT_FOUND` (Privacy-Mode Redis TTL 30')→idle + banner "không còn khả dụng", lỗi tạm thời→**giữ answers local** (contract: không drop). **Per-tab cache** `chrome.storage.session` key `quiz_${tabId}_${reading_session_id}` (spec FE-13): snapshot persist mỗi transition, panel đóng nhầm không mất tiến độ, quiz không bao giờ bleed giữa các tab; snapshot kẹt `submitting` resume về `active`. `QuizCard.tsx`: progress "Câu X/Y" (X = đã trả lời), submit thiếu câu→đánh dấu `invalidQuestions` highlight (không gửi partial), `QuizQuestionItem.tsx`: fieldset 4 radio, khóa disabled sau nộp, icon+text kèm màu (đúng=emerald/sai=red), `QuizReviewView.tsx`: score X/Y + % , review theo câu + explanation từ BE; `QuizHistoryList.tsx`: `GET /quiz?page=1&page_size=50&status=all` + **scoping CLIENT-SIDE** theo `page_url` (normalize origin+path, bỏ trailing slash) hoặc `page_title` (title rỗng không khớp — không leak); "Not taken" cho `is_submitted:false`; unsubmitted click→`GET /quiz/{id}`→preview CHỈ ĐỌC banner "đã tạo nhưng chưa làm" — không có retry path. **Triggers**: nút header "Kiểm tra" (BookOpenCheck, explicit, không auto-gen) + **in-page completion prompt** (`quizCompletionPrompt.ts`: ≥92% scroll + ≥300 từ, chip bottom-LEFT trong shadow overlay (proactive chip FE-10 giữ bottom-right), 1 lần/bài — dismiss/Escape/click không bao giờ re-show, SPA nav re-arm; click→`OPEN_QUIZ_PANEL`→background `chrome.sidePanel.open` (Chrome 120+ forwards content-script gesture; fail chỉ warn) + broadcast `QUIZ_OPEN_REQUESTED`→panel mở card **auto-generate 1 lần** (token bind theo tabId — prompt mở panel đóng vẫn đúng tab do coordinator chưa activate; cache restore thắng token). 42 test mới (useQuizStore 21 + QuizCard 11 + quizCompletionPrompt 10); suite 264/264 |
| FE-14 | 3 | ✅ **done 2026-12-08** | Feedback widget cho mỗi AI turn. `FeedbackWidget.tsx`: Thumbs Up/Down — **optimistic UI** (icon đổi màu tức thì), **debounce trailing 600ms** (rapid multi-click 5 lần/s → đúng 1 API call với rating CUỐI — upsert BE không tạo duplicate; re-click cùng thumb = no-op), toggle unhelpful→helpful atomic + đóng popover; **rating-only submission hợp lệ** — `report_reason`/`comment` OMIT khỏi payload khi không có (không bao giờ gửi null). Thumbs Down → optimistic unhelpful + mở `FeedbackReportPopover` (4 chips canonical `inaccurate`/`hallucination`/`harmful`/`other` + textarea ≤4000 chars) — đóng popover vẫn giữ rating-only submission đã schedule; submit popover → `POST /ai/feedback` `{message_id, rating, report_reason?, comment?}` ngay (cancel debounce). Lỗi map: **offline (ADR-07)** → notice "Đánh giá sẽ đồng bộ khi bạn trực tuyến lại" + **KHÔNG queue vào outbox** (feedback không thuộc /sync/push), reconnect không auto-submit — user bấm lại thủ công (FR-ERR-04); `429 RATE_LIMIT_EXCEEDED` → disable + **countdown theo Retry-After**, tự re-enable về 0; `422 VALIDATION_ERROR` → reset chips về canonical list + message inline theo `field`; `404 MESSAGE_NOT_FOUND` → ẩn widget; lỗi chung → giữ optimistic rating + notice, không auto-retry. `useChatStore`: `ChatTurn.messageId` mới — capture từ `done.message_id` trong `finishTurn` (relational key FE-14); **visibility matrix trong `ChatMessageItem`**: chỉ render cho assistant turn HOÀN THÀNH có `message_id` — hidden hoàn toàn với Privacy Mode (ephemeral, badge "Không lưu (Privacy)" thay thế), `PERSISTENCE_FAILED` ("Not saved"), turn lỗi/interrupted (không có done event), đang streaming. 14 test mới (FeedbackWidget 10 + visibility matrix + store capture 2); suite 278/278 |
| FE-15 | 3 | ✅ **done 2026-12-08 (Spec v2 — THAY THẾ theo L1476: Popup đơn giản hóa = FE-41; Options page BỎ)** | Triển khai theo quyết định owner (user chốt: "Spec v2: popup đơn giản"). **Options page + BYOK vault UI KHÔNG port** — chuyển sang Web Portal settings (FE-38; logic BE-34 `custom` provider/`base_url`/`/api-keys/test`/any-model picker thuộc portal). **Popup 2 thành phần** (`PopupApp.tsx`): (1) **Master switch device-local** — `readhead_master_enabled` trong `chrome.storage.local` (KHÔNG thuộc Settings BE-sync — per-device theo định nghĩa, hoạt động OFFLINE), default ON fail-open (key thiếu/hỏng → bật), skeleton khi đọc ban đầu (không flash default), optimistic toggle; (2) **"Đi tới trang chủ"** → mở Web Portal tab mới (`VITE_WEB_PORTAL_URL`). BỎ đúng spec: 4 master toggles, sync status, usage badge, nút Open Side Panel. **Master OFF behavior** (FE-41 AC): service `masterSwitch.ts` (`get/set/subscribe` qua chrome.storage.onChanged / storage event) — content script `applyMasterState`: `renderer.revert()` (typography host nguyên trạng, teardown sync <200ms) + chip hide + menu dismiss + tracker stop + quiz prompt reset, gate mọi path mới (`showSelection`, `extractAndBroadcast` auto-broadcast, `proactiveGate`, quiz prompt `isEnabled`); Side Panel: `stopAllStreams()` hủy MỌI stream đang chạy (không replay — partial text giữ trong session, FR-ERR-04), banner "ReadHead đang tắt", composer disabled, gate trong `runTurn` chặn mọi entry (submit/Retry/pills). BẬT lại → re-attach không reload (`syncAccessibility` + `ensureDwellTracker` idempotent). 15 test mới (masterSwitch 9 + PopupApp 6 + quiz prompt gate); suite 293/293 |
| FE-16 | 4 | ✅ **done 2026-12-08** | **Pre-flight sensitive inspector + domain privacy gate.** `sensitiveDataInspector.ts` (pure, <5ms): API keys (`sk-`/`AIza`+35/`ghp_…`/`AKIA`/`xox…`), PEM private keys, credential assignments (`password =`/`SECRET:`), **credit card qua Luhn** (13–19 digits; số ngẫu nhiên không bị flag), SSN-shape; mỗi match có `snippet`/`redacted` (mask giữa, giữ ≤4 đầu + ≤2 đuôi)/`index`/`length` — raw secret không bao giờ vào UI state. `preflight.ts` — **defense-in-depth layer 2**: quét local từng phần (giữ index cho Edit) + `POST /ai/check-sensitive` (BE authority, chunk 150.000 chars — **phần dư không bao giờ bị bỏ qua**, join `\n\n` giữa prompt/history/page); **FAIL-CLOSED (D3)**: scan unreachable/5xx/4xx → chặn gửi ("Kiểm tra bảo mật tạm thời không khả dụng — yêu cầu chưa được gửi"), không bao giờ fail-open; BE block → strong variant khi hit chỉ nằm ở page content (không biết origin → conservative). `SensitiveDataModal.tsx`: 2 variant — **"edit"** (flagged text trong draft): Edit & Remove (focus composer + setSelectionRange đúng đoạn qua `requestComposerFocus` → PromptInputBox effect), Override "Vẫn gửi (ghi audit log)", Cancel; **"strong"** (page content KHÔNG sửa được): disclaimer audit log + CHỈ Override/Cancel; role=alertdialog + **focus trap WCAG** (focus vào dialog, Tab cycle trong, Esc → composer giữ draft); hiển thị BE `redacted_preview` + local matches (redacted, không bao giờ raw). `usePreflightStore`: block tập trung `{sensitive|domain|unavailable}` + **`retry` closure** — Override chỉ chạy bằng click user (never auto-send, manual resend). Wire **`runTurn`**: gate TRƯỚC khi append turn row bất kỳ + trước network; `bypass_protection: true` bỏ qua rescan cho ĐÚNG request đó (override loop-proof) nhưng **domain blacklist KHÔNG bao giờ bypass được** (check mọi request); Privacy history (≤10) cũng được quét; lỗi BE `SENSITIVE_DATA_DETECTED` (SSE error hoặc ApiError) → modal + banner turn; `DOMAIN_BLOCKED_BY_PRIVACY` → banner trung lập "ReadHead đang tắt trên miền này (Privacy Blacklist)" — không bao giờ có inline override. Wire **useQuizStore.generate**: client inspect page_text trước → strong modal; BE 400 SENSITIVE → fetch preview + modal; BE 400 DOMAIN → neutral; override → `generate(bypassProtection: true)`. **Domain gate**: `domainBlacklist.ts` shared (hostname match, `*.` wildcard DNS semantics, strip scheme/path) — AccessibilityRenderer re-export (FE-09 API giữ nguyên); **content script per-frame**: đọc cached settings TRƯỚC khi mount bất cứ gì — frame (top HOẶC iframe) có origin blacklist → **completely inert, zero DOM injection**; live re-eval qua storage.onChanged (unblock → boot surfaces không reload; block → teardown như master-off qua `applyActiveState` = masterEnabled && !domainBlocked, gates showSelection/extractAndBroadcast/proactiveGate/quiz prompt); **background `domainGate.ts`**: badge ⊘ nền xám per-tab (tabs.onActivated/onUpdated + settings change) — "icon grays out". 42 test mới (inspector 12 + preflight 7 + domainBlacklist 6 + domainGate 3 + modal 6 + runTurn gate 5 + quiz gate 4 + streamRunner mock pass); suite 335/335 |
| FE-17 | 4 | ✅ **done 2026-12-08** | **Draft autosave + offline resilience + session purge.** `draftRecoveryService.ts` — **unified draft-key scheme** (known-issues §8): `readhead_draft.<hash(page_url)>` (FNV-1a 32-bit), key CHỈ từ page_url → draft sống qua Ctrl+Shift+T + browser relaunch; `reading_session_id` nằm TRONG value; **debounce 300ms** (timer per page, chỉ trailing write); TTL **30 ngày** (lazy expire trên load + report `cleared:"expired"`); **LRU cap 50** (evict oldest `last_used_at`); **quota warning ≈80%** của 10MB (`getBytesInUse`, web fallback tính localStorage ×2) qua `onDraftQuotaWarning`; draft quá lớn → cap 50.000 chars + flag `truncated` (chip "draft too large"), không bao giờ fail write; local-only (FR-SYN-08 — không bao giờ vào outbox). Wire: `useTabContextStore` KHÔNG persist draft nữa (`PersistedTabContext` omits draft) — PromptInputBox autosave mỗi keystroke; `SidePanelApp` restore draft khi `view.pageUrl` đổi (banner "Đã khôi phục bản nháp · lưu <time>" / "Bản nháp cũ đã hết hạn (30 ngày)"); submit → `deleteDraft`. `networkMonitor.ts` + `useNetworkStore` — listener online/offline → `lastReconnectAt`; toast xanh "Đã kết nối lại Internet — bản nháp vẫn còn, hãy bấm Gửi khi sẵn sàng" 4s per transition (dedupe duplicate events); **KHÔNG BAO GIỜ auto-resend pending prompt (FR-ERR-04)**. `sessionPurgeService.ts` — master logout handler: abort in-flight (apiClient **master purge AbortController** — `AbortSignal.any` gắn vào mọi fetch + `purgeInflightRequests()` re-arm; streamRunner `stopAllStreams` qua dynamic import tránh cycle), wipe: drafts (kể cả pending debounce) + `useChatStore.purgeAll()` (state + mọi key `readhead.chat.*`) + tabContext clear + article cache `readhead.article.*` + settings cache + quiz caches session `quiz_*` + dwell state `readhead_proactive_state`; device-scoped prefs (accessibility, master switch) **sống sót**; broadcast `ACTION_PURGE_SESSION` (message mới + guard + background handler relay sang mọi tab qua tabs.query) — content script nhận → stop tracker + clear dwell; SidePanel nhận broadcast → `purgeLocalSessionData` mirror; `useAuthStore.logout` → `purgeSessionEverywhere` (import 1 chiều — purge service không import auth store). 2 test FE-05 cập nhật contract mới (draft không còn trong tabContext persistence); 15 test mới (draftRecovery 10 + sessionPurge 2 + networkMonitor 3); suite **350/350** |
| FE-18 | 4 | ✅ **done 2026-12-08** | **Sync client + conflict resolution + offline outbox.** `syncClient.ts` — **cursor OPAQUE tuyệt đối** (`next_cursor` store/echo verbatim, không bao giờ parse/decode/construct/repair); `pullChanges()` paging 100/trang, **loop guard 100 trang** (has_more lạ → warning "sync taking unusually long", giữ cursor cuối hợp lệ, không spin); tombstone `is_deleted` → xóa row local NGAY; settings apply **monotonic version** (không bao giờ regress) qua `applyServerSettings` mới của settings store; **dirty-field registry** (`markFieldUnderEdit`/`clearFieldUnderEdit`) — pull không bao giờ clobber field đang edit (record bị defer, apply on blur/submit). **410 CURSOR_EXPIRED / 400 INVALID_SYNC_CURSOR → full resync** (FR-SYN-02): clear cursor → full pull vào **staging cache** (`cursor:null`) → **atomic replace CHỈ sau pull thành công** (fail giữa chừng giữ cache cũ) → **outbox được giữ nguyên và re-push** (conflict surface lúc push). `outboxQueue.ts` — IndexedDB `sync_outbox` (fallback localStorage mirror giữ FIFO), **cap 500 refuse-to-queue** (enqueue #501 → `OutboxFullError`, KHÔNG BAO GIỜ FIFO-drop queued work), `create` mutations strip `base_version` (BE §2.7 — gửi kèm = `400 INVALID_SYNC_MUTATION`), flush batch 100 trên online event. `pushMutations` — batch all-or-nothing: **409 SYNC_CONFLICT → pause queue + raise conflict** (item đầu + `server_record` + `deletedElsewhere`); **400 INVALID_SYNC_MUTATION → quarantine** (BE field mapping `mutations[n]` hoặc per-item fallback; mutation lỗi bị DROP + toast, phần còn lại re-push); network/5xx → queue intact. `ConflictResolverModal.tsx` — diff side-by-side, **tombstone-aware**: "Bỏ thay đổi của tôi" (default, xóa row local — không bao giờ resurrect) / "Tạo lại trên máy chủ" (fresh-id create); version conflict: "Giữ thay đổi của tôi" (re-push cùng payload, base_version = server version) / "Nhận bản đám mây" (overwrite local); **settings per-field diff** (keep-mine/keep-theirs từng field → merge re-push bumped version); focus trap WCAG + **Esc defer** (chip "Xung đột cần xem lại" re-open, resolution stays pending). **Single-writer ADR-16** (`syncLeader.ts`): extension contexts = **Web Locks API** (retry 30s), web portal = **BroadcastChannel** claim/heartbeat — chỉ leader pull/flush, followers chỉ queue. `useSyncStatusStore` (isOnline mirror từ networkMonitor, outboxCount, outboxFull, lastSyncedAt, conflictPending, pagesWarning, lastQuarantined). Offline: settings PATCH thất bại khi offline → **enqueue sync update mutation** + optimistic local apply. Purge (FR-ACC-04): `sessionPurgeService` giờ xóa cả outbox + sync cursor (tenant-bound) + sync cache. Side Panel: offline banner + outbox-full banner đỏ (500/500) + conflict chip. 31 test mới (syncClient 19 + outboxQueue 5 + modal 5 + settings offline); suite **381/381** |
| FE-19 | 4 | ✅ **done 2026-12-08** | **In-page web highlights manager + dynamic SPA re-hydration.** `HighlightManager.ts` — `<mark class="readhead-highlight" data-highlight-id>` engine: **overlap split/merge** qua `extractContents` (mark tổ tiên bị split tự nhiên, mark lồng nhau được unwrap — cây phẳng, text không bao giờ đổi/lost); **merge same-id adjacent** với guard chống self-merge (jsdom để lại empty text node sau insertNode — guard `current !== mark`); **anchors**: text snippet + context ≤32 ký tự 2 bên (normalize whitespace), **re-attachment** tìm snippet trong flat-text map + **context-hash disambiguation theo WORD (last/first 3 từ)** — tolerance boundary drift; `findRange` normalize whitespace kèm position mapping (snippet khớp qua HTML reformat); **stale anchor** → "highlight no longer on page" (không force-apply, edit/delete vẫn dùng được); **re-hydration MutationObserver 300ms debounce** (SPA re-render/late ads re-inject không reload). `highlightService.ts` — REST `/reading/highlights` (GET paginate 100 + tombstone filter, POST/PATCH/DELETE): **create KHÔNG BAO GIỜ queue offline** (explicit action phải server-confirm, ADR-07 — `HighlightOfflineError`, không phantom `<mark>`), **edit/delete offline QUEUE vào FE-18 outbox** như sync mutations (version-aware); `422 field="page_url"` → `HighlightLimitError` (giới hạn 200/trang); **404 HIGHLIGHT_NOT_FOUND → remove mark + record NGAY** (xóa chéo thiết bị, không popover kẹt). `HighlightPopover.tsx` — popover gắn `<mark>`: 4 color swatches (canonical palette), note textarea (save on blur), delete, **Privacy Mode tag**, remaining-count warning gần cap 200, muted missing state; Escape restore focus. `highlightController.ts` — lifecycle: auth-gated boot re-hydration (`GET ?page_url=`), click-delegation mở popover trên host mark (bỏ qua overlay riêng), optimistic edits (setColor + record + popover instant, reconcile từ response), toast in-page 1 slot (3.5s), SPA `resetForNavigation` (drop marks + refetch), master switch OFF = pristine host DOM, purge xóa marks + records + anchors. Anchors persist `readhead_highlight_anchor.<hash(page_url)>` (key discipline như FE-17 drafts; highlight từ thiết bị khác vẫn re-hydrate bằng snippet-only matching). Bubble "Highlight" chip (FE-07) giờ live: capture live Range lúc bubble mở → POST → apply mark → attach popover. 20 test mới (HighlightManager 12 + highlightService 8); suite **401/401** |
| FE-27 | 4 | ✅ **done 2026-12-09 (new)** | **Conversation History Viewer, Tab Bind/Rebind & Bulk Wipe (Spec v2)** — Side Panel history experience trên nền bind service FE-35 đã có: **`ConversationHistoryDrawer.tsx`** — list `GET /conversations` (PageData 20/trang, soft-deleted không bao giờ xuất hiện), **search debounce 250ms** thành query param server, "Tải thêm" paginated (không full download), mỗi row có **Rename inline** (`PATCH /conversations/{id}`, validate 1..255 client-side, 422 path inline error; **404 tombstoned chéo thiết bị → refresh list + notice, không edit field chết**) và **Delete** (`409 CONVERSATION_BUSY` → notice "đang stream" giữ row, `404` → drop row + notice; xóa hội thoại ĐANG ACTIVE của tab → `stopStream` + `clearConversation` + toast — welcome view khôi phục, partial text giữ read-only qua feed mới). **`ConversationThread.tsx`** — thread read-only mở từ drawer: **bind ALWAYS explicit** qua `bindConversation` (FR-SYN-08 — sync không bao giờ tự gắn hội thoại vào tab); mọi bind outcome map đúng: `bound` → backfill 50 tin mới nhất vào feed (`loadRecentMessages` + `applyRebind`) + mở thread; `busy` → busy modal có sẵn; `mismatch` → toast "thuộc trang khác"; `degraded` → toast retry; `not-found` → toast + tombstone refresh; `unreachable` → toast offline. Thread **load-more khi cuộn lên**: initial `order=desc` page 1 (50 tin mới nhất) render chronological, scroll-up fetch desc page+1 **prepend + viewport anchor giữ nguyên tin** (skeleton row), 404 giữa view → `onNotFound` → cleanup feed nếu là hội thoại active + toast. **`BulkWipeDialog.tsx`** — focus trap đầy đủ (focus vào dialog, Tab cycle, Esc trả focus về trigger), scope line *"xóa vĩnh viễn tất cả hội thoại trên mọi thiết bị — lịch sử đọc KHÔNG bị ảnh hưởng"* + **backup disclosure** (FR-HIS-10), 1 destructive confirm, báo `{deleted_count, skipped_streaming}` ("{n} hội thoại vẫn đang stream và CHƯA bị xóa"); entry: overflow trong drawer footer. **HeaderBar** thêm nút Lịch sử (`data-rh-history-trigger`, gated theo tab view). Panel toast 6s cho mọi outcome bind/delete. 14 test mới (drawer 10: list/open/search debounce/rename validate+success+404/delete 204+409-active/busy/bulk wipe scope+trap+Esc; thread 4: chronological+head, scroll-up prepend, 404, error banner); suite **777/777**, type-check/lint/build/build:web/smoke 7/7, E2E **13/13** |
| FE-20 | 5 | ✅ **done 2026-12-08** | **Web portal scaffolding + dashboard logic nền (JWT thật).** Router Spec v2: public `/login`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email`, `/goodbye`, `/connect-extension` (FE-37) · user `/account`, `/dashboard`, `/dashboard/history`, `/highlights`, `/settings`, `/preferences`, `/conversations`, `/quiz` · admin `/admin/*` — guards: **RequireAuth** (booting → SPLASH, không bao giờ flash login giữa restore; anon → `/login?redirect=` nội bộ, chặn open-redirect qua `safeInternalRedirect`), **RequireAdmin** (role CHỈ từ `GET /users/me`; non-admin → `/dashboard` trước bất kỳ admin API call nào; 403 `FORBIDDEN_RESOURCE` giữa phiên = tín hiệu bị tước quyền → demote + clear cache admin + toast). **Auth JWT portal** (`tokenStore`): access token **in-memory only**, refresh token localStorage `readhead_web_refresh`, `POST /auth/refresh` **rotate** + write-back, logout best-effort revoke; `useWebAuthStore` (zustand) boot/login/logout/forceSignOut; WebApp boot + **bfcache `pageshow persisted` re-check**. `apiClient` thêm `bearer` option (X-User-ID của extension giữ nguyên — dual delivery). `webPortalService.ts`: `PATCH /users/me` (đổi email cần current password → unverified + resend notice; `409 EMAIL_ALREADY_EXISTS` inline), `PATCH /users/me/password` (401/400 NO_PASSWORD_SET hướng dẫn reset-link/422; thành công giữ thiết bị này, giải thích thiết bị khác bị đăng xuất), `DELETE /users/me` password-challenge → `/goodbye`, GDPR export (429 → disable nút + countdown), usage/reading-stats/insights/quiz-stats, history với **filter là query params** (`search/from/to/domain` — BE-28, ngày UTC `YYYY-MM-DD`), highlights portal (paginate + tombstone filter, optimistic PATCH color/note, 404 → drop row). `/dashboard`: metric cards (bài đọc/tuần, tổng thời gian đọc, điểm quiz TB) + **Recharts** (usage bar theo ngày group client-side, quiz line), Top domains, Tài liệu gần đây, **Domain Insights** table (trend ↑↓→, assist rate, sample_size + has_sufficient_data), xóa toàn bộ lịch sử cần confirm. Highlights page: jump-to-source, màu 4 swatch canonical, note save on blur, muted "Không còn trên trang". Settings page: hydration gate + cặp ngôn ngữ (`ui_language`/`target_language`, `400 UNSUPPORTED_LANGUAGE` graceful, `409 SETTINGS_VERSION_CONFLICT` → reload). FE-20 logic nền cho FE-38 tái cấu trúc bề mặt. 25 test mới (auth/token 17 + guards render 8); suite **423/423** |
| FE-21 | 5 | ✅ **done 2026-12-08** | **Admin Portal: telemetry, moderation user, review feedback.** Router `/admin` → `RequireAdmin` + `AdminLayout` (nav Telemetry/Users/Feedback; index → `/admin/telemetry`; **role display-only — KHÔNG có control đổi role**, ADR-019 CLI-only). `adminService.ts` (Bearer): `GET /admin/telemetry?timeframe=24h\|7d\|30d`, `GET /admin/users?page&status&search` (search gửi verbatim — ILIKE BE-27), `PATCH /admin/users/{id}/status`, `POST /admin/users/{id}/send-reset-link` (envelope message trung tính anti-enumeration), `GET /admin/feedback?page`. **TelemetryDashboard**: metric cards (total_requests, error_rate %, avg_latency_ms) + **Recharts pie** phân bố provider; `error_breakdown` (429/401/504 — BE-27) là **optional**: có → render 3 bucket, vắng → CHỈ total rate, **không bao giờ bịa zero**; `total_requests: 0` → zero-state; **`503 SERVICE_DEGRADED`** (Redis out) → banner "Telemetry tạm thời không khả dụng — thử lại" + **giữ charts lần fetch cuối dimmed**, retry CHỈ thủ công (`retry: false`, không auto-refetch loop), phần còn lại của /admin vẫn navigable; privacy isolation: chỉ aggregate counters, không bao giờ có text của user. **UserManagementPage**: bảng (Email, Tên, Role display-only, Ngày tạo, Status badge) — **KHÔNG cột Last Active, KHÔNG action revoke sessions**; search **debounce 300ms** compose AND với status filter + pagination; **self-row guard**: select + nút reset DISABLED trên row của admin đang đăng nhập (`CANNOT_MODIFY_SELF_STATUS` không bao giờ submittable); **PATCH optimistic** — `400 LAST_ADMIN_LOCKOUT` → toast "Không thể khóa quản trị viên hoạt động cuối cùng" + **rollback** row, `400 CANNOT_MODIFY_SELF_STATUS`/`404 USER_NOT_FOUND` toast riêng + refetch; **send reset link** qua Dialog confirm → success toast trung tính, `429` → per-row cooldown disable; empty state "Không có người dùng nào khớp". **FeedbackReviewPage**: stream phân trang, **helpful/unhelpful tally CHỈ trên trang đang load** (KHÔNG có "% satisfaction" — BE không có aggregate); reason canonical enum, giá trị lạ → `other`; **PII masking idempotent** (`piiMasking.ts`: WeakMap cache theo row — remount/re-render reuse kết quả; rules email/API-key/Bearer/hex-token tự tránh re-mask output của chính mình); empty "Chưa có phản hồi nào". Test theo spec: self-row guard, lockout rollback, debounce, empty states + masking. 11 test mới; suite **434/434** |
| FE-22 | 5 | ✅ **done 2026-12-08** | **Static Documentation, BYOK Handbook & Help Center (`/docs/*` — public, zero backend).** Content bundle đi kèm SPA build (`src/web/docs/articles.ts`, vi + en, BR-38) — chính bundle này là **offline fallback** (không CDN, không dead link). `DocsLayout`: sidebar nav + **search real-time** (tách token AND-match, **không phân biệt dấu tiếng Việt** qua NFD-strip — "cai dat" khớp "Cài đặt", "OpenAI key" khớp bài BYOK dù cụm từ không liền nhau; kết quả có `<mark>` highlight; zero-result → empty state "Không có bài nào khớp từ khóa", không bao giờ blank) + switcher vi/en (default `vi`, **thiếu bản dịch vi → fallback en**) + TOC "Trong trang này" cho bài đang mở + **version-drift banner**: chỉ khi **major** của extension (handoff qua `?ext_version=`, FE-37 sẽ wire thật) TRƯỚC stamp docs (`v0.1`) — patch/minor không bao giờ cảnh báo; dismiss được. 4 bài: **InstallationGuide** (yêu cầu, Load unpacked từng bước + cảnh báo không chạy 2 bản sao, first-run), **BYOKGuide** (nguyên tắc bảo mật vault, deep-link Google AI Studio/OpenAI/Anthropic + lưu ý free tier vs pre-paid, **Key Compromise section** đúng thứ tự: thu hồi tại console provider → tạo key mới → thay qua vault upsert last-write-wins → tùy chọn DELETE resets default provider), **AccessibilityFAQ** (OpenDyslexic, Bionic Reading, phím tắt Ctrl+Shift+Y / Alt+R / Ctrl+Shift+E / Escape — khớp manifest + FE-07), **TroubleshootingPage** (lỗi mạng + quy tắc offline của FE-19, CSP/isolation closed shadow DOM, Privacy Mode + blacklist + disclaimer copy ra ngoài). Renderer dùng chung `DocArticleView` (anchors, steps, warning callout, links external rel=noreferrer). Responsive flex lg/xl. 12 test mới (search + diacritics, highlight split, drift rule, layout smoke, switcher, empty states — nội dung copy không unit-test được theo spec); suite **446/446** |
| FE-26 | 5 | ✅ **done 2026-12-09 (re-implement)** | **Quiz History & Comprehension Progress** — phần lớn đã ship qua FE-38 (web `/quiz`: bảng history `GET /quiz` paginate + filter `from`/`to`/`status`, chart accuracy `GET /quiz/stats` 30 ngày mặc định, detail `GET /quiz/{quiz_id}` expand-in-row, **"Chưa làm" read-only — KHÔNG BAO GIỜ retry**, unsubmitted chỉ preview) + side panel `QuizHistoryList` per-tab (FE-13). **Gap cuối đóng trong lượt này: filter `domain`** trên bảng web (server-side query param theo contract §2.5, compose cùng from/to/status; input text + nút "Xóa lọc" reset toàn bộ filter) — 15 test web quiz pass trong suite 777/777 |
| FE-28 | 5 | `docs-only` | Listing spec done; submission deferred by owner |
| FE-23 | 6 | ✅ **done 2026-12-08** | **Unit & Integration Test Suite (Vitest/RTL/JSDOM) — coverage AC giờ đã được chứng minh.** Spec-named files đã tồn tại từ các FE trước (DOMExtractor, sensitiveDataInspector, sseStreamReader, ChatMessageItem, QuizCard) — FE-23 hoàn thiện phần còn thiếu: (1) **`vitest.config.ts`**: `setupFiles` + **coverage thresholds ≥80% lines/functions/statements, ≥70% branches scoped đúng AC "services, utilities and stores" (`src/shared/**`)**, provider `@vitest/coverage-v8@5.1.2` mới cài, script `test:coverage`; (2) **`src/tests/setup.ts`** (global) + **`src/tests/chromeMock.ts`** (opt-in mock harness: runtime/storage local+session Map-backed/tabs/sidePanel, `failNextStorage` mô phỏng `runtime.lastError` — headless CI không cần browser); (3) **DOMExtractor fixtures spec-named**: Medium-like (giữ body, bỏ social chrome), Wikipedia-like (infobox/references), paywalled mock → protected guidance; (4) **AuthForms.test.tsx** (spec file) nhắm LoginPage portal: trim credentials + route /dashboard, 401 INVALID_CREDENTIALS giữ nguyên form values, double-submit disable trong lúc in-flight, offline banner, 422 VALIDATION_ERROR → field error, admin → /admin (mock tầng `tokenStore`, store zustand thật); (5) test mới cho **syncLeader** (3 tier: Web Locks grant/hold, BroadcastChannel claim/heartbeat/take-over 350ms, bare-context fallback), **idb fallback** (FIFO, keyed delete, clear, corrupt-entry), **useAuthStore** phần còn lại (bootstrap, refreshUser, connectProfile, logout + purge, isSignedIn/setApiOriginOverride/resolvedApiOrigin). Kết quả: **470/470 tests (49 files)**, suite ~7s (<10s DevOps lens), coverage **Lines 87.03% / Statements 83.66% / Functions 80.68% / Branches 74.69%** — tất cả vượt ngưỡng; type-check, lint, build, build:web, smoke 7/7 xanh |
| FE-24 | 6 | ✓ **done 2026-12-08** | Production bundle optimization + security audit + CWS packaging: oxc `dropConsole`/`dropDebugger`, `codeSplitting` vendor groups (react / markdown / charts), content-script payload 82.7 KB gzip (< 150 KB AC), `scripts/package-extension.js` (manifest/CSP/permissions audit, eval+remote-code scan, HTML-sink review, secret scan, source-map purge, zip) — audit ALL PASSED, smoke 7/7, zero build warnings |
| FE-30 | 6 | ✅ **done 2026-12-08 (ported)** | **i18n Infrastructure — i18next shared instance, locale files & runtime switch** (`technical/i18n.md`, `FR-CFG-08`). Deps `i18next@27` + `react-i18next@18`; **một instance duy nhất** `src/shared/i18n/index.ts` dùng chung mọi surface (Side Panel, Popup, Web Portal, content bubble) — lookup/interpolation/pluralization/fallback đồng nhất (ADR-01). `vi` mặc định & đầy đủ (release blocker: thiếu key vi = chặn release), `en` fallback; **nested namespaces** `extension / sidepanel / web / admin / docs` (`sidepanel.chat.send`), resources bundle local (MV3 CSP — zero runtime fetch). **Hydration**: boot đọc cache `ui_language` (`readhead_settings`) — works signed-out, giá trị hỏng/unsupported → `vi` + warn, không crash. **Runtime switch reactive**: `I18nBridge` trong `AppProvider` (init + hydrate + subscribe zustand settings store) → local PATCH hoặc synced value từ thiết bị khác re-render mọi surface **không reload**; content script (ngoài React) dùng `translate()` + `watchUiLanguageStorage()` (`chrome.storage.onChanged`); `<html lang>` sync theo locale. **Missing-key discipline**: key thiếu ở cả vi lẫn en KHÔNG BAO GIỜ render raw key — `parseMissingKeyHandler` trả defaultValue (convention defensive `defaultValue` trong `t()`) hoặc segment cuối đọc được + warn dev-only. **Intl formatting** theo locale: `formatDateTime`/`formatNumber` (`vi-VN`/`en-US`), không hardcode format. Pluralization i18next Intl rules (`key_one/key_other`; vi chỉ `other`). 16 test mới (parity vi=en khóa-khóa, hydration order, reactivity không remount, unsupported value, plural, missing-key, Intl); suite **545/545**, type-check/lint/build/build:web/smoke 7/7 xanh. Chrome built-in i18n chỉ cho manifest strings (`extName`/`extDescription`) theo §1. PopupApp đã migrate sang `t()` |
| FE-31 | 6 | ✅ **done 2026-12-08 (new)** | **Client Error Telemetry (`VITE_ENABLE_ANALYTICS`)** — pipeline telemetry lỗi vận hành ẩn danh nuôi FE-21; **MVP: local ring buffer, KHÔNG có network transport** (BE ingestion endpoint không tồn tại — future work). `src/shared/services/errorTelemetry.ts`: batch reporter flush mỗi **30s hoặc 25 events** vào **ring buffer bounded 500** (FIFO evict), record shape `{ code, surface, endpoint?, timestamp }`; console echo **chỉ debug builds**. **Kill switch 2 lớp**: build-time flag `VITE_ENABLE_ANALYTICS === "true"` đọc MỘT lần lúc init (default `false` → inert hoàn toàn) + **Privacy Mode ON chặn hoàn toàn runtime** (hard guarantee, không phải filter — gate qua settings cache + `chrome.storage.onChanged`, wired trong `AppProvider`). **Anonymity Rule 05**: chỉ canonical codes (`backend-contract.md` §3 / SSE §2) hoặc fixed `CLIENT_*`/`NETWORK_ERROR` codes; `sanitizeErrorCode` TỪ CHỐI input chứa ký tự ngoài UPPER_SNAKE vocab (`=;@<>`…) — free text/PII không thể lọt qua code field; `sanitizeEndpoint` → route pattern only (query/hash stripped, UUID/numeric id → `:id`, cap 128); **exception/message KHÔNG BAO GIỜ được đọc** (chỉ existence) — payload với `sk-`/`Bearer`/JWT/email không thể leak (test-pinned). **Feeds**: global handlers `window error`/`unhandledrejection` (idempotent per surface, uninstallable), `TelemetryErrorBoundary` trong `AppProvider` (mọi React surface), `apiClient` report failed calls (canonical code + route). Surfaces: sidepanel/popup/content/background/web/admin/docs — entrypoints declare trước first paint (`setActiveTelemetrySurface`); `telemetrySnapshot()`/`telemetryCodeCounts()` cho FE-21 dashboard session-local. Offline: không special handling (destination là local ring). 24 test mới; suite **569/569**, type-check/lint/build/build:web/smoke 7/7 xanh |
| FE-32 | 6 | ✅ **done 2026-12-08 (new)** | **E2E Playwright Smoke Suite (TASK-FE-507, VAL-01→07)** — `e2e/playwright.config.ts`: 2 projects (`web` — built `dist-web/` qua `vite preview`; `extension` — REAL packed extension `dist-extension/` load qua `chromium.launchPersistentContext --load-extension`, channel `chromium` headless). **Mock BE** = Playwright route interception (`e2e/fixtures/mock-backend.ts`, subset §2/§3 + SSE frames `start/token/citation/done/error`); staging mode qua `E2E_BACKEND_URL` (không intercept). **Side Panel automation** theo spec fallback: mở `chrome-extension://<id>/src/extension/sidepanel/index.html` như tab thật + stub `chrome.tabs.query` qua init script; seeds ghi qua storage thật rồi reload (tránh race boot). **4 journeys chính**: (1) onboarding wizard profile→recovery→done + fast-path self-heal (VAL-01); (2) ask-AI SSE: tokens/citation/done metadata render, request body đúng `page_url`+`user_prompt` (VAL-02); (3) offline draft: banner, reload-restore, **no auto-send** sau reconnect (FR-ERR-04); (4) 409 SYNC_CONFLICT: outbox seed qua IDB thật → modal diff → keep-mine merged push → re-push 200 (ADR-13). **VAL journeys**: VAL-03 (không có article snapshot → quiz không bao giờ generate, 0 AI calls — notice path cover bởi QuizCard unit test), VAL-04 (credential modal, 0 stream tới khi override tường minh), VAL-05 (`UPSTREAM_KEY_INVALID` banner + partial text preserved + never auto-retry), VAL-07 (`USER_SUSPENDED` → purge toàn bộ → account B thấy 0 dữ liệu của A). Web project: auth-gate redirect + login→dashboard. **2 prod bugs E2E phát hiện (đã sửa)**: (a) `outboxQueue.enqueue` `put(item, nextId)` throw DataError trên IDB in-line keys → outbox KHÔNG BAO GIỜ ghi được trên IDB thật (unit tests chỉ che fallback store); (b) SidePanelApp không mirror view vào tabContext store → draft autosave FE-17 không có page key. Suite **12/12 trong ~16s**, strict mode, retry-on-CI, polling assertions (không fixed sleeps cho SSE); scripts `e2e`/`e2e:extension`/`e2e:web`/`e2e:staging` |
| FE-33 | 6 | ✅ **done 2026-12-08 (new)** | **In-Page Toast Renderer — Quick-Action Results (Spec v2 §3.3)** — 4 action AI (`Explain`/`Summarize`/`Translate`/`simplify` từ dwell chip) **không còn dispatch sang panel**; stream chạy NGAY TRONG content script (ADR-02: SSE chỉ trong UI document context — content script là document context) và render **1 toast in-page duy nhất** (`QuickActionToast.tsx`, closed Shadow DOM, góc phải-dưới): progress bar khi stream, text stream trực tiếp, nút đóng, **"Xem trong hội thoại"** (mở Side Panel — chat surface FE-34 sẽ thay), feedback thumbs FE-14 (optimistic, re-click no-op, chỉ khi có `message_id`). **Lưu vết đúng spec**: toast KHÔNG phải nơi lưu trữ — turn (user + assistant) luôn được ghi vào **session chat của trang** qua `chatTurnRecorder.ts` (read-modify-write merge trên `readhead.chat.<sessionId>`; panel **adopt external writes** cho session active qua `chrome.storage.onChanged` → `useChatStore.hydrateOne` mới — skip khi panel đang stream chính session đó). **Session id dùng chung**: `tabSession.ts` (extract từ TabIsolationCoordinator) — content script resolve CÙNG `reading_session_id` qua `readhead.tabsession.<tabId>` nên toast turn nằm đúng hội thoại panel. **Gates** (mỗi gate hiển thị lý do, không bao giờ toast trắng): offline → FE-17 offline toast (không quick-action toast); unauth → mở panel (login view); master switch OFF; domain blacklist; pre-flight FE-16 fail-closed (block → toast lỗi, không stream, không ghi turn); summarize không có snapshot extraction → toast "không trích xuất được". **Đóng toast KHÔNG hủy stream** (background-tab rule): generation-token guard — update stale token = no-op nhưng record tiếp vào session chat; toast mới thay toast cũ (single slot). Privacy Mode → hiển thị ephemeral, KHÔNG bao giờ persist (contract §2.4). `Ask AI` KHÔNG toast: stage selection vào page draft (FE-17) + `OPEN_SIDE_PANEL`; `READHEAD_ACTION` giữ làm legacy contract. **Sửa phụ thuộc**: identity trong content script giờ dùng adapter store (`setIdentityStore(createAdapterIdentityStore())` — `window.localStorage` của content script là origin CỦA TRANG HOST, không phải extension → gate authed của dwell chip trước giờ luôn false). Payload builder + ERROR_POLICY tách ra `shared/services/aiStreamPolicy.ts` (content không import ngược sidepanel); `buildStreamPayload` thêm `task`/`selectedText`/`targetLanguage`. Session-purge mirror: `USER_SUSPENDED`/`UNAUTHORIZED` → broadcast `ACTION_PURGE_SESSION`. 29 test mới (recorder 10 + toast 7 + runner 14: gates/happy/error/purge/privacy/mid-stream-dismiss); suite **598/598**, type-check/lint/build/build:web/smoke 7/7, E2E 12/12 xanh |
| FE-34 | 6 | ✅ **done 2026-12-08 (new)** | **Chat Surface 2 Chế Độ — Bong Bóng Chat & Side Panel (Spec v2 §3.6)** — CÙNG một bộ component chat (`SidePanelApp`: composer/stream/citations/quiz card/onboarding wizard), 2 cách gắn vào trang, chọn bằng setting **"Kiểu trình bày"** `presentation_mode` (`"bubble"` mặc định theo quyết định owner / `"side_panel"`, live since BE-36; field thêm vào `Settings` type, đọc qua `resolvePresentationMode` để record cũ thiếu field vẫn default bubble). **(a) Bubble mode**: trang extension mới `src/extension/chatsurface/index.html` mount nguyên `SidePanelApp` — iframe `chrome-extension://` full extension context (tự gọi chrome.storage/worker, KHÔNG cần postMessage bridge), nhúng vào closed Shadow DOM của content script qua `ChatBubbleSurface.tsx`: launcher icon tròn (góc phải-dưới) ↔ panel iframe 380×600, nút thu gọn trên mép panel, **nhớ trạng thái per-tab** (`readhead.chatsurface.<tabId>`, restore khi boot). **Two-way isolation**: iframe cross-origin với host page — host không đọc được DOM iframe, iframe không đụng host DOM (acceptance). **(b) Side panel mode**: `chrome.sidePanel` như cũ. **Điều hướng mode-aware**: `openChatSurface()` thay mọi điểm mở chat (Ask AI chip, toast "Xem trong hội thoại" FE-33, unauth fallback) — cross-origin frame/PDF path luôn fallback side panel; bubble chỉ mount ở top frame. **Live switch KHÔNG cần reload** (acceptance): `subscribePresentationMode` nghe `chrome.storage.onChanged` của settings key — bubble→side_panel: teardown bubble + auto mở panel (conversation giữ nguyên vì session chat persist); side_panel→bubble: re-mount launcher; master switch OFF cũng teardown bubble. **Ctrl+Shift+Y** giữ nguyên mở side panel. FE-01 manifest: `web_accessible_resources` thêm trang chat surface (build check: entry + assets đều web-accessible). i18n `extension.chatSurface.*` vi+en parity. 17 test mới (presentationMode 8 + bubble surface 9: lifecycle/persistence/restore/isolation/fail-safe); suite **615/615**, type-check/lint/build/build:web/smoke 7/7, E2E 12/12 xanh |
| FE-35 | 6 | ✅ **done 2026-12-08 (new)** | **Session-per-URL Resumption & Auto-Rebind (Spec v2 §4.1)** — **Local index `page_url → conversation_id`** (`conversationUrlIndex.ts`, key `readhead.convindex.<userId>` **per profile**, LRU cap 200 entries, URL identity = URL cuối cùng chính xác — SPA đổi URL = ngữ cảnh mới; Privacy Mode KHÔNG bao giờ ghi index). **Index write points**: panel `streamRunner` (FE-12) + content `quickActionRunner` (FE-33) đều ghi tại SSE `start` event (fire-and-forget, best-effort). **Auto-rebind** (`sessionResumption.ts` orchestrator, dependency-injected): khi panel/chat surface activate một tab session CHƯA có conversation → lookup index theo page_url → `POST /ai/conversations/{id}/bind` (`conversationBindService.ts`, wrap `{reading_session_id mới, page_url}`) → thành công: `applyRebind` vào `useChatStore` (adopt conversationId + **backfill 50 message gần nhất** từ `GET /conversations/{id}/messages` order=desc, đảo ngược thành chronological, map sang ChatTurn). **Mỗi failure path explicit, KHÔNG bao giờ force**: `400 TAB_CONTEXT_MISMATCH` → bỏ qua im lặng, session mới (KHÔNG tự đổi page_url để ép khớp — acceptance); `409 CONVERSATION_BUSY` → modal chờ (`busyModal`); `503 SERVICE_DEGRADED` → bỏ qua, giữ index entry để lần sau retry; `404 CONVERSATION_NOT_FOUND` → drop stale entry; offline/network → bỏ qua, giữ entry. **Guards**: Privacy Mode / đang stream / đã có conversation / anonymous → skip. **Purge protocol**: `readhead.convindex.*` vào danh sách xóa khi account switch (không bao giờ resume hội thoại của user A cho user B). FE-27 note: phần bind/rebind giữ lại trong extension chính là các service này (history viewer/rename/delete/bulk chuyển Web Portal 5f). 29 test mới (index 10 + bind service 8 + resumption orchestrator 12 gồm mọi nhánh guard/outcome + index-write content path); suite **644/644**, type-check/lint/build/build:web/smoke 7/7, E2E 12/12 xanh |
| FE-36 | 6 | ✅ **done 2026-12-08 (new)** | **Quiz UX v2 — Toast, Selection-Gen, Auto-Gen (Spec v2 §4.4)** — **(1) Gen trong chat**: FE-13 QuizCard (header trigger, page context ≥300 từ) giờ cũng **record client-side quiz turn** vào session chat (`useChatStore.addQuizTurn`, idempotent per quiz id) sau khi gen thành công. **(2) Gen từ bài chọn**: chip "Quiz" mới trong FloatingActionMenu (BE min **20 từ** — dưới ngưỡng → chip **disabled + hint**; runner re-guard); `quizGeneration.ts` (content wrapper: local preflight fail-closed + `POST /quiz/generate` + map mọi outcome explicit, không throw) → **QuizToast tương tác** (trả lời ngay trên toast: options → submit → score + review; 400 `QUIZ_ALREADY_SUBMITTED` → notice "đã nộp trước đó"; 404 `QUIZ_NOT_FOUND` Privacy TTL → "không còn khả dụng"; "Xem trong hội thoại" → chat surface) + record quiz turn (skip nếu Privacy Mode). **(3) Auto-gen theo dwell**: setting `auto_quiz_enabled` (BE-35, **mặc định TẮT**, thêm vào Settings type; toggle web đến FE-38) + dwell ≥45s + cuộn ≥92% + bài ≥300 từ → tự gen **1 lần/bài/phiên** (marker `readhead.autoquiz` trong chrome.storage.session, reservation release khi gen fail; evaluate throttle 1.5s, đọc setting fresh mỗi lần — tắt giữa phiên ngừng gen bài mới). **Quiz card trong luồng chat** (`QuizInlineCard.tsx` render ở TimelineItem): fetch live `GET /quiz/{id}` khi mount (**card đúng dữ liệu sau reload** — acceptance), unsubmitted → interactive submit-once (400 → resync submitted view), submitted → score banner, 404 → "no longer available". **Card client-side thuần** — BE không có API append message, turn chỉ tham chiếu `quiz_id`, dữ liệu thật ở `GET /quiz` (quyết định owner). i18n `extension.quizToast.*` + `extension.chat.quizCard.*` + `bubble.quiz*` (vi+en). 36 test mới; suite **680/680**, type-check/lint/build/build:web/smoke 7/7, E2E 12/12 xanh |
| FE-37 | 6 | ? **done 2026-12-09 (new)** | **Extension Token Handoff (Spec v2 §2.6 + §5)** - wizard thêm bước **Auth làm bước đầu** (`OnboardingStep` + `"auth"`, resume lưu đúng bước): nút "Đăng nhập / Đăng ký qua Web Portal" deep-link mở tab `${WEB_PORTAL_URL}/login`; sau sign-in, portal phát `{type: 'READHEAD_TOKEN_HANDOFF', access_token, refresh_token, expires_in}` qua `chrome.runtime.sendMessage(EXTENSION_ID, …)` (manifest mới: `externally_connectable.matches` CHỈ origin portal). Worker nhận qua `chrome.runtime.onMessageExternal` (`externalHandoff.ts`): validate `sender.url` origin - **origin lạ → bỏ im lặng** (không response, không state change), access token **in-memory**, refresh vào `chrome.storage.local` (`readhead_ext_refresh` qua storage adapter), verify `GET /users/me` (Bearer) → broadcast `AUTH_HANDOFF_COMPLETED` (chỉ user id) → wizard **tự advance**; **idempotent** (handoff lặp → cùng session; 401/403 → purge, lỗi mạng → giữ token cho refresh lifecycle); `extensionTokenStore` refresh **single-flight có rotation**; 2 client độc lập - logout web không thu hồi phiên extension; token **không bao giờ log** (test-pinned trên cả 2 store). Fallback: `/connect-extension` là route thật (anon → prompt login; authed → detect extension qua handshake postMessage - content script CHỈ pong origin portal và trả public extension id; chưa cài → **ẩn handoff UI** + hướng dẫn cài; giao thất bại → trang `chrome-extension://<id>/handoff.html#…` **web-accessible chỉ cho origin portal** đọc fragment → cùng applyHandoff pipeline → tự đóng tab). LoginPage phát handoff ngay sau sign-in (không có extension → silent, không UI); nút "Kết nối với extension" trên Dashboard cho case cài extension sau login. 39 test mới (extensionTokenStore 12 + externalHandoff 9 + portal handoff 11 + AuthStep/connect page 7); suite **719/719**, type-check/lint/build/build:web/smoke 7/7, E2E 12/12 xanh (onboarding spec seed session handoff) |
| FE-38 | 6 | ✅ **done 2026-12-09 (new)** | **Web Portal Restructure - Trang Chủ + 7 Sub-Pages (Spec v2 §3/§4/§5)** - router Spec v2 hoàn chỉnh: **Trang chủ `/` = Help Center** (sau login user thường về đây, admin về `/admin`): thẻ hướng dẫn dựng từ docs bundle FE-22 (offline-first, không CDN), search full-text + empty state zero-kết-quả, version-drift banner (chỉ MAJOR drift, dismissible), disclosure Privacy FAQ, **card "Kết nối với extension" chuyển từ Dashboard về đây** (FE-37 - detect-on-load nhưng CHỈ phát token khi bấm nút; chưa cài → hướng dẫn cài, ẩn handoff UI; fail → fallback handoff.html). **7 sub-page**: `/account` (giữ FE-20), `/dashboard` (số liệu + **HistoryPanel gộp vào** - filter là query params, from>to chặn client-side, empty + Clear filters; `/dashboard/history` → redirect), `/settings` **full rebuild** (`src/web/pages/settings/`): BYOK vault (`GET/POST/DELETE /api-keys`, **Test Key** `POST /api-keys/test` không lưu, stale badge >30 ngày + Re-validate, xóa default provider cảnh báo reset "None", `400 KEY_VALIDATION_FAILED` inline giữ form, `502` "tạm thời không truy cập"), kiểu trình bày (bubble default), persona + explanation level, dwell/proactive/sensitivity, gaze (bật lần đầu → consent card camera), auto-quiz, re-render accessibility profile (ghi chú thử nghiệm FE-40), **quyền truy cập read-only stub** (interactivity là FE-39), Privacy Mode (TẮT qua confirm), blacklist tag-input (≤100×≤255, cấm URL/`/`/`:`), Data Protection (preflight modal), Personalization (revoke → prompt deep-link CHỈ, không tự xóa), **Privacy Center** (xóa history/conversations riêng + báo `skipped_streaming`, deep-link xóa tài khoản); PATCH luôn kèm `version`, `409 SETTINGS_VERSION_CONFLICT` → refetch + dialog "dùng bản server / áp dụng lại thay đổi" (retry dùng version MỚI), hydration gate skeleton; `/preferences` (theme qua ThemeProvider FE-02 instant + persist local; ui_language PATCH + `setInterfaceLanguage` reactive + mirror cache), `/conversations` (list PageData counters + search, view messages ASC "load older", rename PATCH không version, delete 409 CONVERSATION_BUSY → toast chờ KHÔNG auto-retry, bulk wipe destructive verbatim), `/quiz` (history + filter from/to/status, un-taken "Chưa làm" read-only KHÔNG retry, review ẩn đáp án trước submit, 404 TTL → "không còn khả dụng", biểu đồ accuracy from/to bắt buộc); **`/register` thật** (§2.1: strength hint advisory, 409 anti-enumeration, 422 inline, success → `/verify-email` pending kèm email + resend gửi `{email}`); VerifyEmailPage hiển thị email từ `?email=`. Login redirect: user → `/`, admin → `/admin`. mock-backend fixture settings đúng shape profile object. 39 test mới (Register 5 + Home 6 + Conversations 5 + Quiz 5 + Settings 6 + Preferences 2 + e2e sub-pages); suite **748/748**, type-check/lint/build/build:web/smoke 7/7, E2E **13/13** |
| FE-39 | 2 | ✅ **done 2026-12-09 (new)** | **Permission Access Panel — Checkbox Tổng Hợp (Spec v2 §4.3)** - nhóm "Quyền truy cập" trong `/settings` chuyển từ read-only stub (FE-38) thành **4 checkbox tương tác**, mỗi ô map đúng 1 settings field có sẵn (KHÔNG có quyền mới): ☑ "Đọc nội dung trang" (disabled, luôn bật — bắt buộc khi extension bật), ☐ "Thời gian đọc / lịch sử" → `dwell_tracking_enabled`, ☐ "Camera gaze" → `gaze_assist_enabled` (bật lần đầu → consent card camera **trước** khi PATCH, tái dụng dialog của shell), ☐ "Cá nhân hóa" → `personalization_consent` (bỏ chọn → revoke prompt deep-link-only — tách `RevokeConsentDialog` dùng chung với Personalization section, KHÔNG bao giờ tự xóa). Trạng thái phản ánh giá trị hydrated (hydration gate, sync từ thiết bị khác hiển thị đúng); mọi checkbox `disabled` khi PATCH đang chạy (`writer.pending`); gaze ON + Privacy Mode ON → note "engine tạm dừng, không mâu thuẫn". +6 test (4-box mirror, dwell PATCH chỉ 1 field, gaze consent trước PATCH, revoke prompt không implicit delete, pause note, disabled-in-flight); suite **754/754**, type-check/lint/build/build:web/smoke 7/7, E2E **13/13** |
| FE-40 | 3 | ✅ **done 2026-12-09 (new)** | **Pretext Reader Overlay — Feasibility Spike (Spec v2 §4.3, EXPERIMENTAL)** — spike kỹ thuật `@chenglou/pretext` (pin `1.0.0` devDependency, KHÔNG vào bundle extension/web — đã verify dist sạch) cho hướng re-render theo ADR-20. Harness đo chạy trong **Chromium thật** (Playwright, `about:blank` + IIFE bundle `dist-spike/` gitignored, tách biệt hoàn toàn khỏi 2 build chính qua `vite.spike.config.ts`): fixtures 5 bài test authored local tại `src/spike/pretext/articles.ts` (Medium-style EN, Wikipedia-style EN, NYTimes-style EN, **tiếng Việt dài 522 từ**, **Arabic RTL** — tổng 2018 từ, không CDN); bionic segmentation pure-logic (`bionic.ts`, bold prefix ceil(40%), unit-test được vì jsdom không có canvas). **Kết quả — GO toàn bộ gate**: (1) **parity 0px** — 40 đoạn, pretext `layout()` height vs browser `offsetHeight` max delta 0px, 0 mismatch line-count (RTL theo README: chỉ parity height/lineCount, overlay vẽ cả đoạn 1 element có direction); (2) **CPU 45.04ms/1000 từ** < 50 gate (prepare 90.3ms one-time + layout hot path 0.6ms); (3) **font-load sync PASS** — prepare trước `document.fonts.load` sai 7/7 đoạn (flash có thật), sau load + `clearCache()` + re-prepare khớp 0/7 fail → quy tắc bắt buộc: luôn `fonts.load(font, sampleText)` trước `prepare()`; (4) **DPR/zoom PASS** — CDP deviceScaleFactor 1→3, `clearCache()` + re-prepare khôi phục parity 0 fail (emoji caveat macOS-only, ghi note); (5) **overlay demo PASS** — closed Shadow DOM (ADR-03) trên host page CSS hung hãn (sidebar float, Georgia, letter-spacing): 54 dòng bionic qua rich-inline path, layout host byte-identical (scrollW/H + marker rect ≤1px), attach 25.4ms, **tắt tức thì 0.3ms**; (6) **finding then chốt**: browser tự wrap span rich-inline tĩnh lệch pretext **4/4** đoạn (kerning caveat README xác nhận) → overlay BẮT BUỘC vẽ từng line do pretext tính (`white-space: pre`), không bao giờ để browser re-wrap span. **Kết luận ADR-20: GO** — task FE tiếp theo xây Reader overlay đầy đủ (ADR-10 span injection vẫn là fallback + dùng cho vùng overlay không che được). Run lại: `npm run spike:pretext`; kết quả JSON `.test-reports/spike-pretext-results.json`; 9 unit test logic spike; suite **763/763**, type-check/lint/build/build:web/smoke 7/7, E2E **13/13** |
| FE-42 | 2 | ✅ **done 2026-12-09 (port-from-backup)** | **Support Profile Card — Persona & Assist Toggles (BE-35)** — bề mặt chuyển sang **Web Portal `/settings`** theo Spec v2 (Options page đã bỏ; superseded note tại spec FE-42), các thành phần đã ship qua FE-38 + FE-39 và được verify end-to-end trong lượt này: **`persona` select đủ 5 giá trị BE** `general \| student \| researcher \| accessibility \| language_learner` (default `general`), label đổi thành **"Hồ sơ hỗ trợ (Persona)"** đúng spec FE-42 + hint ghi rõ scenario *"áp dụng cho các yêu cầu AI tiếp theo (BE điều phối prompt từ settings đã sync), không áp dụng hồi tố"*; **`dwell_tracking_enabled`** toggle (default `true`) + checkbox FE-39; **`gaze_assist_enabled`** toggle (default `false`) + consent card camera + checkbox FE-39 (vượt placeholder "Coming soon" của spec gốc — field được ghi thật, engine gaze vẫn chờ gate TASK-GZ-001). **PATCH + version + 409 conflict flow** dùng chung `useSettingsWriter` (FE-38). **Sync**: BE-35 fields thuộc settings payload của `/sync` (extension-backend-contract.md L151-152); extension **pull** qua `syncClient.applySettingsRecord` → `useSettingsStore.applyServerSettings` → mirror `chrome.storage.local` (`STORAGE_KEYS.settings`) — extension không PATCH settings (write-side thuộc portal). **Consumption verify**: `dwell_tracking_enabled: false` → `proactiveGate()` (content/index.ts L307, đọc cache mỗi lần refresh — reactive, không reload) tắt dwell hint; `persona` **không có field trong AIStreamRequest** theo contract — BE-owned prompt steering đọc settings đã sync phía server (đúng thiết kế BE-35); `gaze_assist_enabled` được sync nhưng chưa engine nào đọc (GZ deferred). Label aria giữ "Persona" (e2e getByLabel exact) — chỉ đổi visible title. type-check/lint/build/build:web/smoke 7/7, E2E **13/13**, suite **763/763** |
| GZ-001..009 | - | GZ-001 ✅ **done 2026-12-09 (spike GO)**; GZ-002 demo step ✅; **GZ-002 engine + GZ-003..009 `paused` 2026-12-09 (owner test toàn bộ app trước)** | **GZ-001 feasibility spike GO** — TS preprocessing port + ONNX ensemble match the Python pipeline at MAE 0.184° (gate <1°) over 500 samples; see ADR-18 spike outcome + `tools/gaze-spike/` (harness `npm run gaze:parity`). GZ-002 demo step done: real model runs in the demo page, in-browser parity self-test 0.1675° PASS (`node tools/gaze-spike/smoke-demo.mjs`). **Deferred: offscreen engine (GZ-002) + GZ-003..009 — owner is hand-testing the full app first; resume with GZ-002 engine** |

> **Legacy delivery notes (2026-12-05, kept for history — superseded by the REBUILD BASELINE above)**: read [Contract backend cho extension](../api/extension-backend-contract.md), verified against backend `450a457`, before FE-01/FE-03/FE-04. The linked acceptance checklist is pending implementation, not completed work.

## Roadmap Overview

```
Phase 1: Project Scaffolding & Core Shared Infrastructure
  ├── [FE-01] Multi-Target Vite Scaffolding, TypeScript Config & Manifest V3 Engine (TASK-FE-101, 102)
  ├── [FE-02] Design System, Tailwind CSS & Accessible Shadow-Compatible UI Primitives (TASK-FE-103)
  ├── [FE-03] Domain TypeScript Contract & Typed Axios Client with JWT Lifecycle (TASK-FE-104, 105)
  ├── [FE-04] Native Fetch SSE Streaming Engine, Parser & Concurrency Guard (TASK-FE-106)
  └── [FE-05] Global State Architecture (Zustand), Storage Abstraction Layer & Auth Gate (TASK-FE-107, 108)

Phase 2: Chrome Extension Surfaces & In-Page Injection (Manifest V3)
  ├── [FE-06] Background Service Worker, Chrome Lifecycle & Cross-Context Bus (TASK-FE-201)
  ├── [FE-07] Closed Shadow DOM Floating Action Menu & Selection Watcher (TASK-FE-202)
  ├── [FE-08] In-Page Article Extractor, SPA Interceptor & PDF Text Ingestion (TASK-FE-203)
  ├── [FE-09] Non-Destructive In-Page Accessibility Modifiers (OpenDyslexic & Bionic) (TASK-FE-204)
  ├── [FE-10] Local-First Dwell Time Tracker & Proactive Reading Cues Engine (TASK-FE-205)
  ├── [FE-25] First-Run Onboarding Wizard (Auth → Mandatory BYOK → Defaults) (TASK-FE-210; depends on FE-11 Side Panel)
  └── [FE-29] Reading History Recorder — content script + background (post-audit addition, TASK-FE-205b; depends on FE-06)

Phase 3: Chrome Side Panel, Chat Interaction & Comprehension Quizzes
  ├── [FE-11] Chrome Side Panel Workspace, Tab Isolation & AI Model Switcher (TASK-FE-206a)
  ├── [FE-12] Real-Time Streaming Chat, KaTeX Math & Interactive Citations (TASK-FE-206b)
  ├── [FE-13] Interactive Comprehension Quiz Card Subsystem & Evaluation Review (TASK-FE-207)
  ├── [FE-14] AI Response Feedback & Accuracy Reporting Widget (TASK-FE-206c)
  └── [FE-15] Action Toolbar Popup & Options Page (BYOK Vault & Settings) (TASK-FE-208, 209)

Phase 4: Privacy Guardrails, Offline Resilience & Multi-Device Sync
  ├── [FE-16] Client-Side Pre-Flight Sensitive Content Inspector & Domain Privacy Gate (TASK-FE-301, 303, 304)
  ├── [FE-17] Continuous Prompt Draft Autosave, Offline Resilience & Session Purge (TASK-FE-302, 305)
  ├── [FE-18] Multi-Device Incremental Sync Client, Conflict Resolution & Offline Outbox (TASK-FE-306, 307)
  ├── [FE-19] In-Page Web Highlights Manager & Dynamic SPA Re-Hydration (TASK-FE-203b)
  └── [FE-27] Conversation History Viewer, Tab Bind/Rebind & Bulk Wipe (TASK-FE-308)

Phase 5: Web Management Portal (User Dashboard, Admin Telemetry & Documentation)
  ├── [FE-20] Web Portal Application Scaffolding & User Reading Analytics Dashboard (TASK-FE-401, 402)
  ├── [FE-21] Admin Portal Telemetry, User Moderation & Quality Feedback Review (TASK-FE-403)
  ├── [FE-22] Static Documentation, BYOK Handbook & Help Center (TASK-FE-404)
  ├── [FE-26] Quiz History & Comprehension Progress Views (TASK-FE-405)
  └── [FE-28] CWS Compliance & Store Listing Prep (TASK-FE-406)

Phase 6: Quality Assurance, End-to-End Testing & Extension Packaging
  ├── [FE-23] Comprehensive Unit & Integration Test Suite (Vitest & RTL) (TASK-FE-501, 502)
  ├── [FE-24] Production Bundle Optimization, Security Audit & Web Store Packaging (TASK-FE-503, 504)
  ├── [FE-30] i18n Infrastructure — i18next Shared Instance, Locale Files & Runtime Switch (TASK-FE-505)
  ├── [FE-31] Client Error Telemetry (VITE_ENABLE_ANALYTICS) (TASK-FE-506)
  └── [FE-32] E2E Playwright Smoke Suite (Onboarding, Ask AI, Offline, Sync Conflict) (TASK-FE-507)
```

---

## Phase 1: Project Scaffolding & Core Shared Infrastructure

### [FE-01] Multi-Target Vite Scaffolding, TypeScript Config & Manifest V3 Engine
- **Task ID & Feature Reference**: `TASK-FE-101`, `TASK-FE-102` | Feature L (`FR-OPS-01~05`), `ADR-01`, `ADR-02`, `NFR-MNT-01`
- **Dependencies**: — none (repository scaffolding; no FE or BE prerequisite)
- **Description**: Configure a dual-build repository producing two distinct artifacts from a shared core (`src/shared/`):
  1. Chrome Extension (Manifest V3) running Background Service Worker, Content Scripts, Side Panel, Popup, and Options.
  2. Standalone Web Management Portal SPA for user analytics, documentation, and platform admin.
- **Plan & Codebase**:
  - `package.json`: Pin dependencies (`react@^18.2.0`, `vite@^5.1.4`, `@crxjs/vite-plugin@^2.0.0-beta.23`, `typescript@^5.3.3`, etc.).
  - `tsconfig.json` & `tsconfig.node.json`: Strict TypeScript mode, path aliases (`@/shared/*`, `@/extension/*`, `@/web/*`).
  - `vite.config.ts`: Multi-configuration build pipeline. Use `@crxjs/vite-plugin` for extension builds (`manifest.json`) and a dedicated build target for the Web Portal.
  - `manifest.json`: Manifest V3 specification:
    - Permissions: `activeTab`, `sidePanel`, `storage`, `scripting`, `contextMenus`, `alarms`.
    - Host permissions: `https://*/*`, `http://*/*`.
    - `side_panel`: `{"default_path": "src/extension/sidepanel/index.html"}`.
    - `background`: `{"service_worker": "src/extension/background/index.ts", "type": "module"}`.
    - `web_accessible_resources`: Expose **only the OpenDyslexic font assets** (`assets/fonts/*.woff2`) for all origins (`<all_urls>`) — fonts must be reachable from injected host-page stylesheets (bypassing host CSP `font-src`, FE-09). Extension icons are **not** web-accessible: they load directly inside extension pages (Popup/Options/Side Panel) and need no web exposure, matching `technical/cws-listing.md` §2.2.
    - `commands`: declare the **`Ctrl+Shift+Y`** shortcut as the "Open ReadHead Side Panel" command (FE-06 handles it via `chrome.sidePanel.open`); `default_popup` points at the Action Popup (toolbar click opens the Popup — FE-06).
- **Scenarios & Edge Cases**:
  - *Dev HMR in Extension*: `@crxjs/vite-plugin` WebSocket reconnects reliably when modifying React components in Side Panel without killing background worker.
  - *Host CSP Font Block*: Webpages with strict Content Security Policy (`font-src 'self'`) fail to load remote fonts; bundling fonts inside `web_accessible_resources` and accessing via `chrome-extension://` bypasses host restrictions.
  - *Build Artifact Segregation*: Running `pnpm run build:extension` outputs strictly to `dist-extension/`; `pnpm run build:web` outputs to `dist-web/`.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Guarantees zero friction installation for end users, meeting Chrome Web Store compliance requirements from day one.
  - 🛠️ **TechLead Lens**: Strict TypeScript configuration (`noImplicitAny`, `strictNullChecks`) and path alias hygiene eliminate cross-context import errors.
  - 🚀 **DevOps Lens**: Multi-target Vite configuration enables unified repository management with separate CI artifact outputs and independent cache invalidation.
  - 🏛️ **Software Architecture Lens**: Concrete enforcement of `ADR-01` (Dual Delivery with Shared Core) ensuring business logic and API contracts in `src/shared/` are never contaminated with Chrome-specific extension globals.
- **Acceptance Criteria**:
  - `pnpm run build` cleanly builds both the extension bundle (`dist-extension/`) and web portal (`dist-web/`) without TypeScript errors.
  - Loading `dist-extension/` as an unpacked extension in `chrome://extensions` generates zero manifest errors or warnings.
  - Service Worker registers as active ES module; Side Panel opens successfully via Chrome extension toolbar.
- **Verification / Screenshot**:
  - Command: `pnpm run build && pnpm run type-check`
  - Screenshot: Chrome `chrome://extensions` screen showing "ReadHead" loaded unpacked with ID, permissions, and active background worker.

---

### [FE-02] Design System, Tailwind CSS & Accessible Shadow-Compatible UI Primitives
- **Task ID & Feature Reference**: `TASK-FE-103` | Feature B (`FR-CFG-01~07`), `ADR-03`, `NFR-ACC-01~04`
- **Dependencies**: FE-01 (blocker) | — none (design tokens & local rendering only)
- **Description**: Configure Tailwind CSS, PostCSS, and accessible UI component primitives (Shadcn/ui & Radix UI). Ensure style encapsulation works seamlessly both in standard DOM (Side Panel & Web Portal) and within the closed Shadow DOM injected into host webpages.
- **Plan & Codebase**:
  - `tailwind.config.ts`: Configure palette (ReadHead indigo/violet, accessibility high-contrast tokens, dark mode classes).
  - `postcss.config.js`: Setup autoprefixer and Tailwind.
  - `src/shared/styles/globals.css`: Base styles, typography variables, CSS reset.
  - `src/shared/styles/shadow-dom.css`: Scoped CSS bundle compiled specifically for injection into `attachShadow({ mode: 'closed' })` without leaking into host page or being affected by host CSS resets.
  - `src/shared/components/ui/`: Radix-based primitives: Button, Dialog, Dropdown, Tooltip, Switch, Tabs, Badge, Progress, Toast.
  - `src/shared/components/feedback/`: the shared status system required by `ui/extension-surfaces.md` §5 — **Skeleton** (shimmer placeholder used by every surface's loading state: Side Panel boot, Popup first-open, Options hydration gate, Web Dashboard cards), **EmptyState** (icon + title + description + optional CTA, e.g. "Nothing here yet", welcome pills, "No users match"), and **ErrorBanner** (dismissible generic error surface consumed by the per-surface error states, including the catch-all unmapped-error banner of FE-12/FE-20). These are built once here and reused everywhere — no surface rolls its own loading/empty/error visuals.
  - `src/shared/components/__tests__/uiPrimitives.test.ts`: render smoke-check enumerating every primitive (Button, Dialog, Dropdown, Tooltip, Switch, Tabs, Badge, Progress, Toast, Skeleton, EmptyState, ErrorBanner) — each mounts and unmounts without crashing, in both light and dark tokens.
- **Scenarios & Edge Cases**:
  - *Host CSS Reset Interference*: Aggressive host CSS resets (e.g. `* { all: unset; box-sizing: content-box; }` on Wikipedia or Medium) attempt to distort extension buttons; `:host { all: initial; }` and closed shadow boundary nullify external influence.
  - *Z-Index Wars*: Webpages with floating navbars at `z-index: 2147483647`; Shadow container mounts at max 32-bit signed int `z-index: 2147483647` with viewport boundary collision detection.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Meets WCAG 2.1 AA standards for color contrast ratio (minimum 4.5:1 for normal text, 7:1 for high-contrast mode), providing accessible UX for dyslexic and visually impaired readers.
  - 🛠️ **TechLead Lens**: Modular Radix UI primitives prevent accessible keyboard navigation bugs (`aria-expanded`, keyboard focus trap, `Esc` dismiss).
  - 🚀 **DevOps Lens**: Tailwind purged output generates minimal CSS footprint (< 30KB gzip) to maintain lightning-fast Content Script injection times.
  - 🏛️ **Software Architecture Lens**: Adheres to `ADR-03`, strictly isolating in-page UI via closed Shadow DOM while sharing underlying design tokens across Extension and Web.
- **Acceptance Criteria**:
  - Tailwind utilities render identically in standalone web pages and inside closed Shadow DOM containers.
  - All UI primitives pass keyboard accessibility tests (Tab order, Enter/Space activation, Escape dismissal).
  - Dark mode and High Contrast themes toggle instantly via CSS variable re-binding.
- **Verification / Screenshot**:
  - Command: `pnpm run test src/shared/components/__tests__/uiPrimitives.test.ts` (render smoke-check; interactive behavior can also be spot-checked manually via `pnpm run dev:web`).
  - Screenshot: Side Panel rendering all UI components (buttons, switches, dialogs) alongside an injected host page showing identical floating UI styling.

---

### [FE-03] Domain TypeScript Contract & Typed Axios Client with JWT Lifecycle

> [!WARNING]
> **LEGACY AUTH BODY (annotation 2026-12-07)**: the current build mode is **`X-User-ID` only** — no JWT, no OAuth, no refresh token. See the banner in [extension-backend-contract.md](../api/extension-backend-contract.md). For the rebuild, implement the **typed contract + typed client** ( Axios/fetch, envelope types, error mapping) but **skip every JWT lifecycle requirement below** (Bearer attach, proactive refresh, `/auth/refresh`, OAuth, token purge). Identity is the persistent `X-User-ID` header + named profile from `POST /profiles`. The JWT design below applies only if `DEV_USER_ID_AUTH_ENABLED=false` is ever re-enabled.
- **Task ID & Feature Reference**: `TASK-FE-104`, `TASK-FE-105` | Feature A (`FR-ACC-01~06`, `FR-SEC-01~03`), `FR-ERR-01~04`
- **Dependencies**: FE-01 (blocker) | `/auth/*` (login, refresh, OAuth), `GET/PATCH /users/me`, `GET/PATCH /users/me/settings` (required)
- **Description**: Define TypeScript data contracts matching ReadHead-BE Pydantic schemas. Implement a typed Axios HTTP client equipped with automatic JWT token management: clock-drift leeway, proactive refresh, concurrent request queuing on 401, and immediate multi-tab session purge upon revocation.
- **Plan & Codebase**:
  - `src/shared/types/api.ts`: Response envelopes (`ApiResponse<T>`, `ApiErrorResponse`, `PaginatedResponse<T>`).
  - `src/shared/types/auth.ts`: `User`, `AuthTokens`, `LoginPayload`, `RegisterPayload`, `OAuthPayload`.
  - `src/shared/types/settings.ts`: `UserSettings`, `AccessibilityProfile`.
  - `src/shared/services/apiClient.ts`:
    - Base URL configured via `VITE_API_BASE_URL`.
    - Request interceptor: Appends `Authorization: Bearer <access_token>` from `authStore`.
    - Proactive refresh timer: Detects token expiry and refreshes **2 minutes before `expires_in: 900`** (15-minute access token TTL, accounting for 60s server clock drift).
    - Response interceptor: On `401 Unauthorized`:
      - If error code is `USER_SUSPENDED` or `REFRESH_TOKEN_REVOKED`: Purges local tokens immediately and redirects to login.
      - Standard 401: Queues concurrent pending requests in a subscriber list while executing a single `POST /api/v1/auth/refresh` call. Dispatches queued calls once new access token is acquired within the 30-second concurrency grace period.
    - Response interceptor: On `403 EMAIL_NOT_VERIFIED` (login/OAuth, response includes `can_resend: true`): Redirects to the **verify-pending** view instead of showing a generic error.
    - Response interceptor: On `401 REFRESH_TOKEN_MISMATCH` from `/auth/logout` (the submitted refresh token was already rotated on another device): **treat it as a successful local logout** — run the full purge protocol (`technical/auth-flow.md` §7) and complete the sign-out flow; never block the user on logout and never retry with a different token. (BE status, updated 2026-12-05: the backend returns `401 REFRESH_TOKEN_MISMATCH` — uniform anti-enumeration 401, **Live since BE-32**; undecodable tokens keep `401 TOKEN_INVALID`. Either reply is treated as logout success.)
    - Response interceptor: On `503 REFRESH_TEMPORARILY_UNAVAILABLE` from `/auth/refresh`: Retries refresh **at most 2 times** honoring the `Retry-After` header; **never replays AI/SSE stream requests**; keeps session tokens and drafts on exhaustion (transient banner, no forced logout).
- **Scenarios & Edge Cases**:
  - *Multi-Tab Refresh Race*: 4 browser tabs fire simultaneous requests as the access token expires. Only one `/auth/refresh` call is made; the remaining 3 wait and replay with the new token.
  - *Suspended Account*: Server returns `401 USER_SUSPENDED`. Client aborts all pending retries, clears storage, and broadcasts an alert banner.
  - *Redis Outage on Refresh*: `/auth/refresh` returns `503 REFRESH_TEMPORARILY_UNAVAILABLE` with `Retry-After`. Client retries ≤ 2 times with the given delay; if both fail, shows a transient "Service temporarily unavailable" banner while preserving tokens and drafts (no logout, no request storm).
  - *Login Before Verification*: `POST /auth/login` returns `403 EMAIL_NOT_VERIFIED` (`can_resend: true`). Interceptor redirects to the verify-pending view with a resend button (3/hour countdown) instead of surfacing a generic 403.
  - *Offline / Network Dropout*: Client catches network disconnect (`ERR_NETWORK_CHANGED` or offline), halts automated retry storm, and shows a non-intrusive offline toast.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Seamless user experience—users are never abruptly booted out to the login screen while actively reading or drafting notes.
  - 🛠️ **TechLead Lens**: Queue-based subscriber pattern in Axios interceptor prevents token refresh stampedes and race conditions.
  - 🚀 **DevOps Lens**: Reduces backend load and Redis grace period pressure by deduplicating refresh calls on the client side.
  - 🏛️ **Software Architecture Lens**: Enforces strict backend contract parity with `ReadHead-BE` (`/api/v1/*`), ensuring zero schema drift between Python Pydantic models and TypeScript types.
- **Acceptance Criteria**:
  - Requests automatically include Bearer token.
  - Expired access tokens trigger silent token rotation without user interruption; the proactive timer fires at the 13-minute mark of the 15-minute TTL.
  - Simultaneous 401 requests are cleanly resolved with exactly one `/auth/refresh` call.
  - `503 REFRESH_TEMPORARILY_UNAVAILABLE` triggers ≤ 2 refresh retries honoring `Retry-After`, with no AI/SSE request replay.
  - `403 EMAIL_NOT_VERIFIED` routes to the verify-pending view with a working resend countdown.
  - `401 REFRESH_TOKEN_MISMATCH` on logout (or the current `403` mapping) completes the local purge and sign-out silently — the user is never blocked on logout, and no retry with a different token is attempted.
  - Terminal 401s (`USER_SUSPENDED`, `REFRESH_TOKEN_REVOKED`) immediately clear auth state and navigate to `/login`.
- **Verification / Screenshot**:
  - Test: `pnpm run test src/shared/services/__tests__/apiClient.test.ts`
  - Screenshot: Chrome DevTools Network tab showing 3 concurrent 401 requests, followed by 1 `/auth/refresh` (200 OK), and automatic 200 OK replay of the original 3 requests.

---

### [FE-04] Native Fetch SSE Streaming Engine, Parser & Concurrency Guard
- **Task ID & Feature Reference**: `TASK-FE-106` | Feature E (`FR-AI-01~12`), `ADR-05`, `ADR-09`, `ISSUE-001`
- **Dependencies**: FE-03 (blocker) | `POST /ai/stream` (required)
- **Description**: Build an industrial-grade Server-Sent Events (SSE) streaming engine using native `fetch` and `ReadableStream.getReader()`. Supports `POST` payloads with JWT authentication, typed event parsing (`start`, `token`, `citation`, `done`, `error`), client-side cancellation via `AbortController` (preserving partial outputs), and a strict client concurrency guard limiting active streams to max 2.
- **Plan & Codebase**:
  - `src/shared/services/sseStreamReader.ts`:
    - Core class `SSEStreamReader` managing the HTTP connection, UTF-8 chunk decoding, and SSE line buffering (`event:`, `data:`).
    - Dispatches typed callbacks: `onStart(meta)`, `onToken(token)`, `onCitation(citation)`, `onDone(summary)`, `onError(error)`.
  - `src/shared/hooks/useAIStream.ts`: React hook encapsulating streaming lifecycle, live text buffer accumulation, typing cursor state, and abort triggers.
  - Enforce execution within UI document contexts (Side Panel only — the Action Popup does **not** open SSE streams, per `api/sse-streaming.md` §1) rather than Background Service Worker, eliminating MV3 30-second worker termination risks.
  - Track active stream count globally: reject new stream requests with client toast if 2 streams are already running.
- **Scenarios & Edge Cases**:
  - *Fragmented Multi-Byte Chunks*: Multi-byte UTF-8 characters (e.g. Vietnamese accents, emoji) split across chunk boundaries are safely buffered and decoded without replacement glyph errors (``).
  - *Mid-Stream User Cancellation*: User clicks "Stop Generating". `AbortController.abort()` cleanly severs the socket; partial text received up to that millisecond is preserved in chat history; backend is notified to abort upstream LLM inference (`ISSUE-001`).
  - *Server 429 Concurrency Exceeded*: Backend returns `429 STREAM_CONCURRENCY_EXCEEDED`; engine surfaces a clear message: *"You have reached the maximum of 2 simultaneous streaming requests. Please wait for one to finish."*
  - *Provider Rejects Key Mid-Session*: `event: error` carries `UPSTREAM_KEY_INVALID`; the engine emits the typed error to the UI which renders the banner *"API key invalid for {provider} → Open Settings"* with a provider-switch suggestion (`FR-KEY-05`).
  - *Token Expiry During Open Stream*: SSE auth happens only at the handshake (the stream uses a standalone `fetch`, bypassing the Axios interceptor). An access token expiring mid-stream never cuts the connection; the engine performs no mid-stream re-authentication. The engine checks token validity before opening a stream and waits for any in-flight proactive refresh first.
  - *Nullable Usage Metadata*: `done` events carry `total_tokens` / `input_tokens` / `output_tokens` as `null` when the provider returns no usage data or the stream was cancelled midway; the hook exposes them verbatim and the UI renders token counters only for non-null values.
  - *Idle Watchdog (silent-disconnect detection, `api/sse-streaming.md` §6.1)*: the reader maintains a **30-second idle timer reset on every byte received — including the BE's 8-second heartbeat comments**; 30 seconds with zero bytes classifies the stream as a **silent disconnect** and hands the turn to the interrupted + Retry recovery (§7 re-stream from beginning). The timer is reset only by network bytes, never by local UI activity.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Gives readers real-time feedback with instant perceived responsiveness (< 500ms TTFT) and complete control to stop generation at will.
  - 🛠️ **TechLead Lens**: Chunk boundary buffer assembly prevents malformed JSON payloads in event data; unbinds event listeners on React component unmount.
  - 🚀 **DevOps Lens**: Client-side cancellation immediately frees backend FastAPI connection pool slots and prevents wasted upstream LLM tokens.
  - 🏛️ **Software Architecture Lens**: Implements `ADR-05` to bypass standard browser `EventSource` limitations (`GET` only, no custom auth headers), fully adhering to ReadHead-BE SSE specifications.
- **Acceptance Criteria**:
  - Connects to `POST /api/v1/ai/stream` with custom JSON payload and Bearer token.
  - Emits incremental text chunks smoothly with zero dropped or corrupted characters.
  - Clicking "Stop" aborts the network connection immediately while retaining partial text.
  - The 30s idle watchdog resets on every received byte (including heartbeat comments) and triggers silent-disconnect recovery after 30s without bytes.
  - Client blocks attempts to trigger a 3rd concurrent stream.
  - **Duplicate-submit guard (`NFR-PER-03`)**: a submit trigger (chip click, Enter key, send button) cannot open a second stream for the same turn while one is in-flight — the hook's lifecycle state (idle/streaming) gates re-entry, so a double-click or key-repeat never produces duplicate requests.
- **Verification / Screenshot**:
  - Test: Vitest test verifying mock SSE chunk assembly with broken packet boundaries.
  - Screenshot: Side Panel displaying real-time streaming with animated cursor and active token count.

---

### [FE-05] Global State Architecture (Zustand) & Storage Abstraction Layer
- **Task ID & Feature Reference**: `TASK-FE-107`, `TASK-FE-108` | Feature B (`FR-CFG-01~07`), Feature D (`FR-CNT-05~07`), Feature J (`FR-SYN-01~08`)
- **Dependencies**: FE-01 (blocker) | — none (local storage abstraction; no endpoint — **guest mode is removed: 100% of users must sign in**)
- **Description**: Implement synchronous client-side state management using **Zustand** alongside a unified storage abstraction layer that harmonizes `chrome.storage.local`, `chrome.storage.session`, and standard browser `localStorage`/`sessionStorage` across Extension and Web contexts.
- **Plan & Codebase**:
  - `src/shared/services/storageAdapter.ts`: Unified async key-value interface with fallback detection (`isChromeExtensionEnvironment() ? chrome.storage.local : localStorage`).
  - `src/shared/stores/useAuthStore.ts`: Tracks `user`, `tokens`, `isAuthenticated`, `isLoading`, and `logout()`.
  - `src/shared/stores/useTabContextStore.ts`: Manages active `tabId`, `reading_session_id`, `page_url`, `page_title`, extracted article DOM snapshot, active text selection, and prompt draft.
  - `src/shared/stores/useSettingsStore.ts`: Manages reading preferences, AI provider defaults, accessibility profile (OpenDyslexic, bionic reading, line spacing), proactive assistance sensitivity, and domain blacklist. All settings require an authenticated session — no pre-login local editing.
- **Scenarios & Edge Cases**:
  - *Authentication Gate (no guest mode)*: Without an authenticated session, every protected surface (AI calls, quiz, dashboard, sync, BYOK vault, settings editing) is blocked with a sign-in prompt; only the auth routes (`/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password`), the Help Center (`/docs/*`), and the onboarding wizard (which **starts at the Auth step**) are reachable. See the **Authentication Gate contract** below.
  - *Hydrated Store on Login*: On successful login, `useAuthStore` is hydrated first; `useSettingsStore` fetches the cloud profile (`GET /users/me/settings` / `/sync/pull`) and normal authenticated operation begins. There is no local-pre-login state to merge (guest mode is removed).
  - *Storage Quota Exceeded*: Gracefully catches `QUOTA_BYTES` exceptions in `chrome.storage.local` with automatic eviction of stale article context caches.
- **Authentication Gate (no guest mode contract)**:

  | Capability | Not signed in | Notes |
  |---|---|---|
  | Edit settings | **Blocked** | `useSettingsStore` writes require an authenticated session; the UI shows a sign-in prompt instead |
  | Read public routes | **Allowed** | `/docs/*` (Help Center), `/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password` |
  | Onboarding wizard (FE-25) | **Starts at the Auth step** | The wizard cannot progress past the Auth step without signing in — there is **no path to the BYOK key step unauthenticated** |
  | AI calls (`/ai/*`, `/quiz/*`) | **Blocked** | Every AI surface requires an authenticated session — the UI shows a sign-in prompt instead of issuing the call |
  | Dashboard (`/dashboard/*`) | **Blocked** | `RequireAuth` guard redirects to `/login` |
  | Sync (`/sync/*`) | **Blocked** | No cloud sync without a session; any stray `401` redirects to `/login` (no retry storm) |
  | BYOK vault (cloud, `/api-keys`) | **Blocked** | Key entry happens only after authentication, inside the wizard's key step |
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Ensures user accessibility preferences persist across browser restarts and sync across devices for signed-in users; the auth gate makes sign-in mandatory before any AI or data surface.
  - 🛠️ **TechLead Lens**: Zustand's selector pattern (`useAuthStore(state => state.user)`) eliminates unnecessary component re-renders.
  - 🚀 **DevOps Lens**: Zero runtime dependencies on heavy external state sync servers; lightweight local serialization.
  - 🏛️ **Software Architecture Lens**: Enforces `ADR-04` by cleanly separating synchronous UI state (Zustand) from asynchronous server caching (TanStack Query).
- **Acceptance Criteria**:
  - Stores initialize instantly from persistent storage on extension boot.
  - State changes in settings immediately trigger reactive UI updates across all open views.
  - Storage adapter functions identically in Extension environment and Web Management Portal.
  - The Authentication Gate contract is honored: with no session, settings editing, AI calls, dashboard, sync and the BYOK vault are blocked with sign-in prompts; only public routes and the wizard's Auth step are reachable; after login the settings store hydrates from the cloud profile (no pre-login merge path exists).
- **Verification / Screenshot**:
  - Test: `pnpm run test src/shared/stores/__tests__/stores.test.ts`
  - Screenshot: DevTools storage inspector showing normalized keys (`readhead_auth`, `readhead_settings`) stored cleanly.

---

## Phase 2: Chrome Extension Surfaces & In-Page Injection (Manifest V3)

### [FE-06] Background Service Worker, Chrome Lifecycle & Cross-Context Bus
- **Task ID & Feature Reference**: `TASK-FE-201` | Manifest V3 Constraints, `ADR-02`, `Rule 08`
- **Dependencies**: FE-01 (blocker) | — none (Chrome lifecycle only)
- **Description**: Implement the central Background Service Worker (`background.ts`) acting as the message bus and lifecycle manager. Handles extension install/update events, tab activations, programmatic Content Script injection into pre-existing tabs, Chrome alarms for background sync, and opening the Side Panel.
- **Plan & Codebase**:
  - `src/extension/background/index.ts`: Service worker entry point.
  - `src/extension/background/messageBus.ts`: Typed message router handling `ExtensionMessage` events between Content Scripts, Side Panel, and Popup.
  - `src/extension/background/__tests__/messageBus.test.ts`: typed message routing (discriminator dispatch to the right surface) and lifecycle event handling with mocked `chrome.runtime`/`chrome.tabs`.
  - `src/extension/background/tabTracker.ts`: Tracks active tab changes (`chrome.tabs.onActivated`, `chrome.tabs.onUpdated`) and signals Side Panel to switch reading contexts.
  - Programmatic script injection: On `chrome.runtime.onInstalled`, queries all existing `http://*/*` and `https://*/*` tabs and executes `chrome.scripting.executeScript` to inject Content Scripts immediately, eliminating the need for users to manually refresh their open tabs.
  - **Toolbar action opens the Popup (default)**: the toolbar icon is bound to the **Action Popup** (`default_popup` in the manifest) — clicking the icon never opens the Side Panel directly. The worker registers the two auxiliary Side Panel openers: the **context menu "Open ReadHead Side Panel"** (`chrome.contextMenus.create`) and the **`commands` shortcut `Ctrl+Shift+Y`** (declared in the manifest; the command handler calls `chrome.sidePanel.open({ tabId })`). The Popup's *"Open Side Panel"* button (FE-15) calls the same `chrome.sidePanel.open` path.
- **Scenarios & Edge Cases**:
  - *Service Worker Inactivity Termination*: MV3 service workers terminate after ~30 seconds of inactivity. Worker holds zero persistent in-memory variables; all cross-turn state is hydrated from `chrome.storage.local`.
  - *Restricted Browser Schemes*: Worker skips injection on `chrome://`, `chrome-extension://`, `edge://`, `about:blank` to prevent security permission exceptions.
  - *Extension Update Re-Injection (Draft Survival)*: On `chrome.runtime.onInstalled` (including updates), the worker re-queries open tabs and re-injects content scripts **without waiting for a manual reload**. Because drafts persist in `chrome.storage.local` (which survives updates — see FE-17), the freshly re-injected scripts and Side Panel rehydrate the in-progress draft immediately: an update never costs the user their typed prompt.
  - *Extension Context Invalidated (dead port handling)*: When the extension is reloaded/updated, content scripts and open surfaces from the previous generation hold `chrome.runtime` ports bound to a dead context — every call throws `Extension context invalidated`. Pattern: all `chrome.runtime` calls go through a guarded helper that catches this error and surfaces an **"Extension was updated — reload this page" banner** instead of crashing or silently retrying. The in-progress draft is never at risk (persisted to `chrome.storage.local`, see FE-17).
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Immediate usability upon installation without confusing "Please refresh your page to use ReadHead" error banners.
  - 🛠️ **TechLead Lens**: Exhaustive message discriminator typing (`type: 'EXTRACT_PAGE_CONTENT' | 'TAB_URL_CHANGED' | ...`) prevents unhandled runtime exceptions.
  - 🚀 **DevOps Lens**: Service worker bundle size kept strictly below 50KB with zero bloated external libraries to ensure instant wake-up execution.
  - 🏛️ **Software Architecture Lens**: Acts strictly as a stateless router; never performs heavy DOM parsing or runs long-lived streaming connections.
- **Acceptance Criteria**:
  - Fresh installation automatically injects Content Scripts into pre-opened browser tabs.
  - Clicking the extension icon opens the **Action Popup** (not the Side Panel); the Side Panel opens through exactly three paths: (1) the **"Open Side Panel" button in the Popup**, (2) the **context menu "Open ReadHead Side Panel"**, and (3) the **`Ctrl+Shift+Y` keyboard shortcut** (manifest `commands`).
  - Switching browser tabs broadcasts active tab information to Side Panel without memory leaks.
- **Verification / Screenshot**:
  - Command: Reload extension in `chrome://extensions` and check Service Worker console.
  - Automated test: `pnpm run test src/extension/background/__tests__/messageBus.test.ts` (visual/lifecycle checks remain manual).
  - Screenshot: DevTools Service Worker console showing successful lifecycle initialization and clean message dispatch logs.

---

### [FE-07] Closed Shadow DOM Floating Action Menu & Selection Watcher
- **Task ID & Feature Reference**: `TASK-FE-202` | Feature D (`FR-CNT-01~04`), Feature E (`FR-AI-01`), `ADR-03`
- **Dependencies**: FE-03, FE-05, FE-06 (blockers) | `POST /ai/stream` (required — invoked by the Side Panel the bubble dispatches to), `POST /reading/highlights` (required by the *Highlight* chip, handled with FE-19)
- **Description**: Build the in-page text selection detector and floating quick-action bubble. Encapsulate the entire UI inside a **closed Shadow DOM** (`attachShadow({ mode: 'closed' })`) to guarantee absolute style isolation from host webpages. Employ **Event Capturing** to defeat aggressive host `stopPropagation()` blockers, and support full WCAG 2.1 AA keyboard navigation.
- **Plan & Codebase**:
  - `src/extension/content/SelectionWatcher.ts`: Detects text selection changes (`selectionchange`, `mouseup`, `keyup`).
  - `src/extension/content/__tests__/SelectionWatcher.test.ts`: selection detection, capture-phase interception, micro-selection/whitespace filtering, 10KB truncation, and editable-field skipping (visual placement of the bubble remains manual).
  - `src/extension/content/FloatingActionMenu.tsx`: Floating action bubble offering instant action chips: *"Explain"*, *"Summarize"*, *"Translate"*, *"Ask AI"*, *"Highlight"* (the 5th chip is handled in-page by `HighlightManager`, FE-19 — it does **not** dispatch to the Side Panel).
  - `src/extension/content/shadowRoot.ts`: Creates custom element `<readhead-overlay-root>`, attaches closed Shadow DOM, and injects `shadow-dom.css`.
  - Event Capturing: Attach selection listeners with `{ capture: true }` on `window` and `document` to intercept selections even on platforms like Google Docs, Medium, and Substack that consume bubbling events.
  - Positioning & Collision Engine: Computes bounding rect of selection (`Range.getBoundingClientRect()`), positioning bubble 8px above selection, clamped within viewport boundaries.
  - Keyboard Hotkeys: Global shortcut (`Alt+R` / `Ctrl+Shift+E`) to invoke menu on selected text, `Tab` focus trapping within bubble, and `Escape` to dismiss.
  - **Message Schema (Bubble → Side Panel)**: typed message `READHEAD_ACTION` (`{ type, action: 'explain' | 'summarize' | 'translate' | 'chat', selectedText, pageUrl, tabId }`) defined in `src/shared/types/messages.ts` and dispatched **directly from the content script** via `chrome.runtime.sendMessage` with the originating `tabId` in the payload; the Side Panel listens on `chrome.runtime.onMessage` and **filters by its bound `tabId`** so only the panel instance for that tab processes the action. (`chrome.tabs.sendMessage` is not used — it targets content scripts, not extension pages.)
- **Scenarios & Edge Cases**:
  - *Host Event Cancellation*: Websites invoking `e.stopPropagation()` in bubble phase fail to stop our captured listener; selection is registered reliably.
  - *Micro-Selections / Trailing Whitespace*: Highlights < 3 characters or pure whitespace are filtered out, preventing annoying phantom popups.
  - *Screen Edge Collisions*: Selections at the very top or bottom of the viewport flip the popup vertically to stay completely visible.
  - *Selection Size Cap*: Selections > **10,000 bytes** are truncated to the limit and the bubble shows a warning chip *"Selection truncated to 10 KB"* before dispatching.
  - *Editable Field Skip*: Selections inside `<input>`, `<textarea>`, or `contenteditable` elements never trigger the bubble — no AI actions fire on text the user is currently composing.
  - *Iframe Selections*: With `all_frames: true` content script registration, the bubble works inside iframes; the domain gate evaluates the **iframe's own origin** (not just the top page); **K5 (2026-12-16)**: only subframes with a readable viewport (≥ 320×200 px) mount the in-page stack — ad slots, widgets and pixels stay inert, and a lazily-resized embed boots once it crosses the threshold (`content/frameEligibility.ts`) against the blacklist.
  - *PDF Viewer Selection*: Text selection inside Chrome's built-in PDF viewer is **NOT supported** — content scripts do not run in the PDF viewer, so no selection bubble or actions are available there. PDF documents are supported only via the pdfExtractor path (`content_type: "pdf_text"`, FE-08) with its own trigger — the **`contextMenus` entry "ReadHead: extract PDF text"** registered by FE-08 — never via the selection bubble.
  - *Double-Click Single Word*: A double-click selecting one word does **not** open the bubble (only the hotkey can invoke it for single words).
  - *Hotkey Conflict Policy*: If the host page already bound the same combo (e.g. `Alt+R`), ReadHead **yields** to the host page (documented limitation; the selection bubble remains available).
  - *SPA Navigation*: URL changes detected by the SPA interceptor immediately dismiss any open bubble (stale selection anchor).
  - *Not Signed In*: The bubble still appears (selection detection is local), but tapping an AI action simply **dispatches to the Side Panel**, which shows the login view. The *Highlight* chip instead shows the sign-in requirement inline (it is the one bubble action whose call would originate in the content script) — no highlight is created while signed out.
  - *Offline*: Tapping an AI action dispatches to the Side Panel as usual; the panel shows the offline toast (FE-17 `networkMonitor`) and does not open a stream. Tapping *Highlight* does **not** queue an outbox mutation — it shows a toast that the highlight could not be created offline (`ADR-07`).
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Delightful, friction-free reader experience—highlighting text immediately surfaces contextual assistance without forcing the user to leave their reading flow.
  - 🛠️ **TechLead Lens**: Closed Shadow DOM ensures zero CSS pollution to or from host websites; proper listener teardown on window blur avoids zombie handlers.
  - 🚀 **DevOps Lens**: Minimal inline CSS footprint with pre-compiled Tailwind utilities injected directly into the shadow root.
  - 🏛️ **Software Architecture Lens**: Decoupled content script UI communicates with the Side Panel exclusively via background message dispatch, preserving strict separation between host DOM and extension state.
- **Acceptance Criteria**:
  - Selecting text on any website displays the floating action bubble within 50ms.
  - Clicking *"Explain"* opens the Side Panel and initiates the explanation stream with the selected text.
  - Pressing `Escape` instantly dismisses the menu and restores original focus.
  - Floating menu styling remains 100% immune to host page CSS resets.
  - Selections > 10KB are truncated with a visible warning chip; editable-field selections and double-click single words never trigger the bubble.
  - Unauthenticated AI-action taps dispatch to the Side Panel, which shows the login view; offline AI-action taps dispatch to the panel, which shows the offline toast (FE-17). The *Highlight* chip creates the highlight via `POST /reading/highlights` (FE-19) — signed-out taps prompt sign-in, offline taps are never queued and show a toast.
- **Verification / Screenshot**:
  - Test: Manual selection on complex websites (e.g. Medium, GitHub, Wikipedia, NYTimes).
  - Automated test: `pnpm run test src/extension/content/__tests__/SelectionWatcher.test.ts` (selection/truncation logic; cross-site visual checks remain manual).
  - Screenshot: In-page screenshot showing the floating bubble rendered cleanly over selected text on a heavily styled webpage.

---

### [FE-08] In-Page Article Extractor, SPA Interceptor & PDF Text Ingestion
- **Task ID & Feature Reference**: `TASK-FE-203` | Feature D (`FR-CNT-01~07`), `ADR-06`, `ADR-11`, `ISSUE-001`
- **Dependencies**: FE-01, FE-06 (blockers) | — none for article extraction (100% local); the PDF path additionally requires FE-11 (Side Panel surface hosts the pdfExtractor)
- **Description**: Implement clean web article text and metadata extraction using `@mozilla/readability`. Support modern Single Page Applications (SPAs) by intercepting the HTML5 History API, enforce tiered fallback for paywalls/protected DOMs, and provide local zero-binary PDF text extraction via `pdfjs-dist` **running inside the Side Panel** (content scripts do not execute in Chrome's PDF viewer).
- **Plan & Codebase**:
  - `src/extension/content/DOMExtractor.ts`:
    - Clones DOM and feeds into `@mozilla/readability` to extract `title`, `byline`, `content`, `textContent`, `excerpt`.
    - Tiered Fallback Engine:
      1. Primary: `@mozilla/readability` parses `<article>` / `<main>`.
      2. Fallback 1: High-density text node container scanning (`div`, `section`).
      3. Fallback 2: If extracted text < 150 characters (gated / paywall), display user guidance banner: *"Protected page. Highlight specific text to ask questions."*
  - `src/extension/content/spaInterceptor.ts`: Hooks `history.pushState`, `history.replaceState`, `popstate`, and observes `MutationObserver` on `document.title` and `location.href`. Informs background worker of URL path changes to reset stale conversation context.
  - **`src/extension/sidepanel/pdfExtractor.ts` — Side Panel-owned (NOT in `src/extension/content/`)**: content scripts **do not run inside Chrome's built-in PDF viewer** (no DOM access, no message channel), so PDF parsing lives in the **Side Panel** — an extension page with full DOM and `fetch`. Uses bundled **`pdfjs-dist`** (lazily loaded, FE-24) to parse the PDF bytes into plain text (max 100 KB, strictly rejecting raw binary uploads — `ADR-011`). **MVP limitation: http(s) PDFs only** — `file://` PDFs additionally require the user to enable *"Allow access to file URLs"* for the extension; this is recorded as an **optional enhancement, not an MVP blocker**.
  - **PDF Trigger & Flow (context menu, `contextMenus` permission + Background `tabs`)**: FE-08 registers the context-menu entry **"ReadHead: extract PDF text"** (`chrome.contextMenus.create`, shown on `application/pdf` pages). On click: (1) the **Background** reads the triggering tab's URL via the `tabs` permission (also the domain-blacklist gate — a blacklisted domain never triggers extraction), (2) the Background **opens/activates the Side Panel** for that tab, (3) the panel **`fetch(url)`**s the PDF bytes, (4) `pdfjs-dist` parses the text locally, truncates at 100 KB, and (5) hands the clean text to the Side Panel composer as `content_type: "pdf_text"`. This context menu is the documented PDF ingestion trigger (`ui/extension-surfaces.md` §2.1) — the selection bubble never appears in the PDF viewer.
  - Cross-Origin Iframe Guard: Checks `window !== window.top`. Bypasses inaccessible sandboxed frames and displays selective guidance.
- **Scenarios & Edge Cases**:
  - *Dynamic Client Navigation*: User transitions from Article A to Article B on Substack/Twitter without page reload. Extractor detects URL change, purges old cache, extracts new text, and updates `useTabContextStore`.
  - *Heavy Paywalled Sites*: Bloomberg/WSJ obfuscated content yields empty readability result. Fallback 2 triggers, allowing user to manually highlight visible paragraphs without crashing.
  - *PDF Ingestion*: When viewing an **http(s)** PDF (`application/pdf`), the Side Panel's pdfExtractor fetches the bytes, extracts page text sequentially via `pdfjs-dist`, truncates at 100KB with a warning chip, and passes clean text to the Side Panel composer. `file://` PDFs work only after the user grants "Allow access to file URLs" (optional enhancement); without the grant the panel shows a guidance note instead of a silent failure.
  - *Scanned / Image-Only PDF*: When extraction yields fewer than **150 characters** of text for the whole PDF (image-only / scanned document — `pdfjs-dist` finds no text layer), the Side Panel shows an explicit notice instead of an empty composer: *"This PDF appears to be a scanned image — no extractable text was found. OCR is not supported; try a text-based PDF or paste the content manually."* (i18n `vi`/`en`). The panel never sends a near-empty `pdf_text` payload to `/ai/stream` — the send action stays disabled for this PDF.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Reliable article understanding across 99% of web content, including complex SPAs and PDFs, eliminating cryptic empty response errors.
  - 🛠️ **TechLead Lens**: Cloning DOM before passing to Readability avoids destructive mutations to host live elements.
  - 🚀 **DevOps Lens**: Zero server-side headless browser rendering costs; 100% of DOM extraction and PDF parsing occurs locally on the client machine.
  - 🏛️ **Software Architecture Lens**: Upholds `ADR-011` (Zero Binary Uploads) by converting PDFs to plain text client-side, guaranteeing lightweight backend payloads.
- **Acceptance Criteria**:
  - Readability extracts clean text, stripping navigation menus, ads, and footers.
  - SPA navigation triggers automatic context re-extraction within 250ms of URL change.
  - The context-menu "ReadHead: extract PDF text" entry opens/activates the Side Panel, the panel fetches the http(s) PDF bytes, parses them locally with `pdfjs-dist`, renders a text preview, and transmits clean text to `/api/v1/ai/stream` as `content_type: "pdf_text"`; `file://` PDFs require the "Allow access to file URLs" grant (optional enhancement).
  - A scanned/image-only PDF (< 150 extracted characters) shows the "scanned image, no extractable text" notice (vi/en) and keeps the send action disabled — no near-empty `pdf_text` payload is ever sent.
  - Total extracted payload never exceeds 100KB.
- **Verification / Screenshot**:
  - Test: `pnpm run test src/extension/content/__tests__/DOMExtractor.test.ts`
  - Screenshot: Console output and Side Panel banner showing extracted article title, word count, and reading time.

---

### [FE-09] Non-Destructive In-Page Accessibility Modifiers (OpenDyslexic & Bionic)
- **Task ID & Feature Reference**: `TASK-FE-204` | Feature B (`FR-CFG-01~07`), `ADR-06`, `ADR-10`, `NFR-ACC-01~04`
- **Dependencies**: FE-02, FE-06 (blockers) | — none (local DOM rendering)
- **Description**: Provide in-page typography and reading flow enhancements directly on the host website: OpenDyslexic font injection and Bionic Reading fixation bolding. Modifications must be 100% non-destructive and easily reversible, without breaking host React/Vue Virtual DOM nodes or causing layout shifts.
- **Plan & Codebase**:
  - `src/extension/content/AccessibilityRenderer.ts`: Core accessibility injection engine.
  - `src/extension/content/__tests__/AccessibilityRenderer.test.ts`: bionic text-node traversal & interactive-element skip rules, WeakMap restoration fidelity, and line-height preset enforcement.
  - OpenDyslexic Injection:
    - Bundles `.woff2` font assets inside extension package.
    - References secure local URL scheme: `chrome-extension://<EXTENSION_ID>/assets/fonts/OpenDyslexic-Regular.woff2`.
    - Injects custom stylesheet targeting article content paragraphs with enhanced `letter-spacing: 0.05em` and a **line-height preset from the design system** (`ui/design-system.md` §3.2: standard `1.5` / relaxed `1.75` / loose `2.0` — never a hardcoded ad-hoc value like `1.6`).
  - Bionic Reading Engine:
    - Traverses strictly text nodes (`Node.TEXT_NODE`) within content tags (`<article>`, `<p>`).
    - Explicitly skips interactive/executable elements: `<a>`, `<button>`, `<input>`, `<textarea>`, `<code>`, `<pre>`, `<script>`, `<style>`.
    - Bolds the first 30%-50% of each word (e.g. `<b>Int</b>elligent <b>Read</b>ing`).
    - Uses `WeakMap<Node, string>` to store original text snapshots for instantaneous 1-click restoration without page reload.
- **Scenarios & Edge Cases**:
  - *React/Vue Virtual DOM Crash*: Host Single Page Applications throw fatal `removeChild` errors if an extension replaces DOM nodes managed by their reconciliation engine. Targeting text nodes without altering element tree topology prevents VDOM collisions.
  - *Host CSP Blocking Remote Fonts*: Strict `font-src` rules block Google Fonts; local extension package URLs declared in `web_accessible_resources` bypass CSP reliably.
  - *Toggle Off State*: User unchecks Bionic Reading in popup; `WeakMap` restore runs in < 15ms, reverting all text nodes to their pristine state.
  - *FOUT & Font Fallback Stack*: While `OpenDyslexic-Regular.woff2` loads, the stylesheet declares a **fallback stack** (`OpenDyslexic, Verdana, Arial, sans-serif`) and `font-display: swap`, so text is readable immediately (no invisible-text FOIT flash). When the toggle is enabled before the font finishes loading, re-render is triggered on the `FontFaceSet.ready` promise — no mid-load metrics jump beyond one reflow.
  - *Bionic Overflow on Dense Layouts*: Bolding increases word width slightly; on tight layouts (narrow columns, code-adjacent prose) this can wrap lines and overflow containers. The renderer measures a sample paragraph before/after (`scrollWidth` delta) and, when overflow is detected, skips bionic fixation on that container (falling back to OpenDyslexic-only styling) instead of breaking the host layout.
  - *Host `!important` Conflicts*: Host stylesheets with `p { line-height: 1.4 !important; }` override injected rules. The injected stylesheet uses specificity wins (`html body mark… ` chains) plus inline `style.setProperty(..., 'important')` on target paragraphs where non-destructive; when a host rule still wins, the extension surfaces a subtle "some styles were overridden by this site" note in the popup rather than fighting destructively.
  - *Dynamic Pages, Canvas & Banking Guard*: On pages whose primary content is `<canvas>` / `<iframe>` (Google Docs, web IDEs) or on **banking/financial layouts** flagged by the domain gate, typography injection is **skipped entirely** (no DOM mutation where text nodes are not addressable or where mutation risk is unacceptable). For SPA route changes, the renderer re-applies on the SPA interceptor's URL-change signal after DOM settle (300ms debounce) and reverts cleanly on navigation.
  - *Performance Guard (>10,000 words)*: On very long articles (>10k words), full-document text-node traversal would block the main thread. The renderer processes content **incrementally** (IntersectionObserver-visible sections first, `requestIdleCallback` chunks for the rest), keeping first-paint injection < 50ms and total application time bounded; toggling off still restores everything via the `WeakMap`.
  - *Dark-Mode Host Sites*: On dark-themed host pages (`color-scheme: dark` or luminance heuristics), injected typography must not fight the host palette: the renderer injects **no color/background changes** for host content (only font-family, letter-spacing, word-spacing, line-height, and `<b>` weight for bionic), so dark-mode pages keep their native contrast.
  - *Extension Update Orphans (`data-rh-*` self-heal)*: The original-text `WeakMap` lives in the content script's JS context — after an extension update, re-injection creates a **new context** where the `WeakMap` is gone and previously injected `<b>` tags / style rules become **orphaned**. Every injected element is therefore also marked with **`data-rh-*` attributes** (e.g. `data-rh-bionic`), and on content-script boot a **self-heal pass** scans for `data-rh-*` orphans and cleans them (restore from marker or strip style) before applying fresh typography. **1-click undo keeps working across updates thanks to the markers — never solely the WeakMap** (see `knowledge/known-issues.md` §10.2).
  - *PDF & SPA Re-Apply*: Typography injection is **not applied inside Chrome's built-in PDF viewer** (the PDF render surface is not a DOM text tree). On SPAs, after in-place route changes the renderer re-applies to the new article content automatically (SPA interceptor signal), so a user navigating between articles keeps their accessibility profile without reloading.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Direct fulfillment of core accessibility business requirements (`BG-06`, `BR-11`), enabling dyslexic and neurodivergent readers to comprehend text significantly faster.
  - 🛠️ **TechLead Lens**: `WeakMap` cache prevents memory leaks across long browsing sessions and ensures O(N) linear-time restoration.
  - 🚀 **DevOps Lens**: Font assets are compressed as WOFF2 (< 120KB) to ensure minimal extension bundle footprint.
  - 🏛️ **Software Architecture Lens**: Strictly isolated from extension business logic, operating purely as a presentation adapter over the host DOM.
- **Acceptance Criteria**:
  - Toggling OpenDyslexic renders the font cleanly on article body text across any website.
  - Bionic Reading bolds words accurately while preserving code blocks and hyperlinks intact.
  - Disabling the features immediately restores pristine DOM with zero remaining artifacts or layout jitter.
  - Injected line-height uses the design-system presets (1.5/1.75/2.0) only; canvas/iframe-first and gated banking pages receive no typography mutation; PDFs are not re-rendered; SPA navigation re-applies the profile automatically.
- **Verification / Screenshot**:
  - Test: Visual regression check on standard article layouts.
  - Automated test: `pnpm run test src/extension/content/__tests__/AccessibilityRenderer.test.ts` (on-host visual regression remains manual).
  - Screenshot: Side-by-side comparison of a Wikipedia article before and after applying OpenDyslexic and Bionic Reading.

---

### [FE-10] Local-First Dwell Time Tracker & Proactive Reading Cues Engine
- **Task ID & Feature Reference**: `TASK-FE-205` | Feature G (`FR-PRV-01~06`), `ADR-06`, `BR-10`
- **Dependencies**: FE-06 (blocker), FE-03 (typed API client for `POST /ai/proactive-suggest`), FE-05 (auth gate / settings store) | `POST /ai/proactive-suggest` (required; authenticated sessions only — FE-05 auth gate)
- **Description**: Implement a local-first user reading pace and dwell time monitor that detects when a reader is struggling with dense, complex text. Triggers subtle, non-intrusive in-page assistance chips. Includes an inactivity guard, minimum paragraph threshold, dismissal fatigue snooze policy, and reliable beacon flush.
- **Plan & Codebase**:
  - `src/extension/content/DwellTracker.ts`: In-memory paragraph reading pace monitor.
  - `src/extension/content/ProactiveHintChip.tsx`: Floating chip anchored to the struggling paragraph with the primary action **"Simplify this passage"** (the canonical chip copy — shared with `ui/extension-surfaces.md` §2.1 and the i18n key label) plus *"Dismiss"*. **`insight` secondary chip**: when the `POST /ai/proactive-suggest` response carries an `insight` object (only while `personalization_consent` is ON — the **BE enforces a 2 insights/day/domain cap** and omits the field at the cap), the chip renders the insight text as a secondary line with its own Dismiss control — the FE only **renders and dismisses**; it never counts or persists cap state (BE-owned).
  - Inactivity Guard: Listens for mouse movement, scrolling, and keydown. If zero user activity occurs for > 45 seconds or `document.hidden = true`, timer pauses immediately, avoiding false positives when the user steps away.
  - Content Filter: Tracks only paragraphs (`<p>`) containing at least 25 words or 150 characters, ignoring headers, footers, and sidebars.
  - Dismissal Fatigue Policy: If a user closes a hint chip, activates a 5-minute domain cooldown and suppresses hints for the next 3 consecutive paragraphs.
  - **Dismissal persistence**: dismissal/cooldown state is written to `chrome.storage.session` — it survives MV3 service worker termination and panel close, but is intentionally **cleared when the browser session ends or the extension reloads/updates** (not persisted across browser restarts or extension generations). Because content scripts are untrusted contexts, writing this state requires the extension to call **`chrome.storage.session.setAccessLevel({ accessLevel: "TRUSTED_AND_UNTRUSTED_CONTEXTS" })`** at boot — without it, content-script writes to `chrome.storage.session` fail silently.
  - **Toggle-off lifecycle**: When the user switches *Proactive Hints* off (Popup or Options), every currently visible hint chip is **dismissed immediately** across all tabs (via the Background message bus), and the dwell tracker stops scheduling new hints — no chip lingers until its own timeout.
  - Offline Silence: Suppresses proactive triggers when `navigator.onLine = false`.
  - Backend Assistance: If paragraph exceeds difficulty threshold, calls `POST /api/v1/ai/proactive-suggest` to fetch a 1-sentence plain-language cue.
- **Scenarios & Edge Cases**:
  - *User Steps Away from Desk*: User leaves browser open on a paragraph for 10 minutes. Timer halts at 45s; no annoying proactive popup is displayed upon return.
  - *Annoyed User Dismisses Chip*: User clicks "X" on a hint. System respects user choice, snoozing all hints across the domain for 5 minutes.
  - *Privacy Mode Active*: If `privacy_mode_enabled: true`, proactive tracking runs 100% locally with zero telemetry emitted.
  - *Auth Gate (FE-05)*: While unauthenticated, the chip never renders and `/ai/proactive-suggest` is **never called** (auth gate — every AI surface requires a session); the dwell heuristics may still run locally, but the chip appears only when authenticated.
  - *Backend / Network Errors → Silent Fail*: Any failure from `/ai/proactive-suggest` (500, 502 `UPSTREAM_AI_ERROR`, `400 SENSITIVE_DATA_DETECTED`, network drop) makes the chip **disappear silently** — no toast, no retry banner (non-intrusive per `FR-PRV-01`); a `console.warn` is logged for diagnostics. Sensitive-data detections on this path never open the Feature-H block modal — the chip simply does not render.
  - *Backend Dedup Cache*: The BE deduplicates identical proactive requests with a **300-second cache**; a cache hit returns `{ has_suggestion: false }` — the FE must treat this exactly like "no suggestion" and **not render a chip** (and not interpret it as an error).
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Delivers the signature "intelligent assistant" value proposition without ever feeling spammy, annoying, or intrusive.
  - 🛠️ **TechLead Lens**: Lightweight debounced scroll listener (`requestAnimationFrame`) ensures zero frame drops or scrolling lag (maintains 60 FPS).
  - 🚀 **DevOps Lens**: Heuristic filtering prevents excessive API calls to `/proactive-suggest`, keeping backend inference costs near zero.
  - 🏛️ **Software Architecture Lens**: Follows `ADR-06` (Local-First Heuristic), computing user attention metrics entirely on the client without streaming sensitive browsing activity.
- **Acceptance Criteria**:
  - Inactivity > 45s pauses dwell timer immediately.
  - Paragraphs < 25 words are completely ignored.
  - Hint chip appears smoothly at the bottom-right of the viewport with a non-intrusive soundless animation.
  - Dismissing a hint silences suggestions for 5 minutes (persisted in `chrome.storage.session`).
  - Toggling Proactive Hints off dismisses every visible chip immediately and stops new hints.
  - The chip is never rendered and `/ai/proactive-suggest` is never called while unauthenticated (FE-05 auth gate).
  - Errors from `/ai/proactive-suggest` (500/502/`SENSITIVE_DATA_DETECTED`/network) dismiss the chip silently with only a `console.warn` — no toast, no modal.
  - A `{ has_suggestion: false }` dedup-cache response renders no chip and no error.
- **Verification / Screenshot**:
  - Test: `pnpm run test src/extension/content/__tests__/DwellTracker.test.ts`
  - Screenshot: Host webpage showing a subtle floating hint chip: *"Need help with this technical passage? [Simplify this passage]"*, plus the secondary insight line with its Dismiss control when an `insight` object is present.

---

### [FE-25] First-Run Onboarding Wizard (Auth → Mandatory BYOK → Defaults)

> [!WARNING]
> **SUPERSEDED ONBOARDING DESIGN (annotation 2026-12-07)**: the delivered onboarding is **not** the Auth→mandatory-BYOK wizard below. Current flow (User-ID mode, see [shared-backend-and-onboarding.md](shared-backend-and-onboarding.md)): device power switch → **named profile** via `POST /profiles` (`full_name`, optional `profile_id`) → server address → Recovery ID display. No login, no email verification (`403 EMAIL_NOT_VERIFIED` does not apply), no mandatory-BYOK gate (BYOK is configured later in Options). Implement the wizard's Defaults step UX as reference only; the Auth and mandatory-BYOK steps are legacy for JWT mode.
- **Task ID & Feature Reference**: `TASK-FE-210` | Feature B (`FR-CFG-01~07`), `SY-02`, Feature C (`FR-KEY-01~07`), `ADR-02`
- **Dependencies**: FE-03, FE-11 (blockers) | `/auth/*` (login + OAuth), `POST /api-keys`, `GET /api-keys`, `GET /users/me` (required)
- **Description**: Build the one-time First-Run Onboarding Wizard shown after installation. Flow: **Auth → BYOK key (mandatory, non-skippable per `FR-CFG-07`) → Default provider → Optional settings (proactive assistance, privacy mode) → Done**. Wizard progress persists locally (`chrome.storage.local`) so it survives MV3 service worker termination, and the `onboarding_completed` flag is **local-only** (never synced).
- **Plan & Codebase**:
  - **Side Panel Auth Views ownership (spec `ui/extension-surfaces.md` §4 + §4.3)**: this task also **owns the standalone Side Panel login/signup surfaces** used outside the wizard — previously unassigned (FE-03 builds only the token lifecycle, FE-23 only the tests). Deliverables:
    - `src/extension/sidepanel/components/auth/LoginView.tsx`: boot **loading skeleton** first (never a login-form flash on an authenticated session); email+password form; **Google/GitHub OAuth buttons** (`chrome.identity.launchWebAuthFlow` popup per `technical/auth-flow.md` §5, cancelled/denied → neutral notice, code single-use); error table per §4: `401 INVALID_CREDENTIALS` (inline, shake-safe), `403 EMAIL_NOT_VERIFIED` (+`can_resend: true`) → **verify-pending sub-view** with resend action (3/hour, countdown on 429), `429` countdown state, offline banner, OAuth popup-blocked fallback.
    - `src/extension/sidepanel/components/auth/RegisterView.tsx` (§4.3): fields + **anti-enumeration `409 EMAIL_ALREADY_EXISTS`** copy (neutral sign-in/forgot-password suggestion), 422 field-level errors, loading/disabled submit states, success → verify-pending.
    - `src/extension/sidepanel/components/auth/VerifyPendingView.tsx`: neutral "check your inbox" state + resend (shared with the wizard's AuthStep — same components, wizard embeds them; no duplicate implementations).
    - These views are the target of FE-03's post-purge redirect (unauthenticated Side Panel boot) and of the Popup "Sign in" action (FE-15).
  - `src/extension/onboarding/OnboardingWizard.tsx`: Stepper container rendered on the Side Panel (and linked from Options) with 5 steps and a progress indicator.
  - `src/extension/onboarding/steps/`: `AuthStep` (OAuth-first: Google/GitHub buttons above the email+password form; `403 EMAIL_NOT_VERIFIED` routes to verify-pending), `KeyStep` (provider key input → `POST /api-keys`; "Next" disabled until one key validates), `ProviderStep` (choose default provider/model from validated keys), `SettingsStep` (proactive toggle + sensitivity, privacy mode, and the **Personalization Consent card** — opt-in, default unchecked, purpose text per `ui/extension-surfaces.md` §6.1.1; when Privacy Mode is also enabled the card shows *"Privacy Mode is on — new reading data won't be recorded"*. Optional), `DoneStep` (summary + "Start reading").
  - `src/shared/services/onboardingState.ts`: Reads/writes `{ step, onboarding_completed }` to `chrome.storage.local` after **every** step transition (MV3 workers die after ~30s; no in-memory-only state).
  - First-run detection: On extension boot, if `onboarding_completed !== true`, Side Panel/Popup surfaces deep-link into the wizard instead of the normal workspace.
  - Existing-user fast-path: Before rendering, call `GET /users/me` (authenticated?) and `GET /api-keys` (keys present?) and auto-mark already-satisfied steps complete.
- **Scenarios & Edge Cases**:
  - *First Run*: Fresh install with no state → wizard starts at Step 1 (Auth) with a welcome splash.
  - *OAuth-First*: User completes Google sign-in in the popup; wizard advances to the key step without re-prompting for credentials.
  - *Skip Rules*: Steps 4's optional settings may be skipped; the **BYOK key step can never be skipped** (`FR-CFG-07` — "Next" stays disabled until one key validates). There is no "Skip setup" escape hatch that reaches the Done state.
  - *Resume Mid-Wizard*: User closes the Side Panel at Step 2; MV3 worker is terminated. Reopening resumes exactly at Step 2 with prior inputs, because progress was persisted to `chrome.storage.local`.
  - *Reinstall / Existing User on New Machine*: `GET /users/me` succeeds and `GET /api-keys` returns a stored key → auth and key steps are auto-completed; the wizard opens directly at the default-provider step.
  - *Fast-Path Transient Failure*: if the fast-path probes (`GET /users/me`, `GET /api-keys`) fail **transiently** (network drop, 5xx, timeout), the wizard retries each probe **at most 2 times**; if both probes still fail, it falls back to the **normal wizard flow from Step 1** — the user is never blocked on a spinner or an error wall, and nothing is cached as "no account"/"no keys" from a failed probe (a failed probe is never treated as a negative answer).
  - *Key Validation Failure*: `POST /api-keys` rejects the key (`400 KEY_VALIDATION_FAILED`) or the provider is unreachable (`502 UPSTREAM_AI_ERROR`) → inline error on the key step; all previous steps and entered data remain intact.
  - *Offline*: Network is down → backend-dependent steps (auth, key validation) show an offline banner and cannot advance; the wizard never pretends setup finished and `onboarding_completed` is never written.
  - *Denied Permission*: User denied `activeTab`/host permissions → final step warns and offers a "Re-grant permissions" action instead of a silently broken first run.
  - *Local-Only State*: `onboarding_completed` and wizard step live exclusively in `chrome.storage.local` — **never** in the cloud profile and never part of `/sync`; installing on a second device re-runs the (fast-path) wizard locally.
  - *Consent Card Interaction*: The personalization consent checkbox starts **unchecked**; skipping Step 4 leaves `personalization_consent: false`. Enabling both consent and Privacy Mode in the same step displays the independence note (consent does not record new data, but old data remains usable).
  - *Auth Step Enforced (no guest mode)*: The wizard opens at Step 1 (Auth) and there is **no path past it without signing in** — every "Next" attempt from the Auth step while unauthenticated routes to the sign-in flow. After sign-in, the wizard advances to the key step.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Converts the highest-friction setup steps (auth + BYOK) into a guided flow, directly enforcing `FR-CFG-07` (essential BYOK step) and reducing drop-off before first AI use.
  - 🛠️ **TechLead Lens**: Persisting step state on every transition makes the wizard immune to MV3 service worker termination; a pure reducer over `{ step, completedSteps }` keeps transitions testable.
  - 🚀 **DevOps Lens**: Existing-user detection via two cheap GETs prevents re-onboarding friction after reinstall without any additional backend surface.
  - 🏛️ **Software Architecture Lens**: Reuses shared `apiClient`, `useAuthStore`, and BYOK services with zero wizard-specific endpoints, honoring `ADR-01` shared-core boundaries.
- **Acceptance Criteria**:
  - Fresh install launches the wizard before any AI surface is usable.
  - The BYOK step cannot be skipped or bypassed; a validated key is required to reach Done.
  - Closing and reopening any surface mid-wizard resumes at the saved step with inputs intact.
  - Reinstalling with an existing account + stored keys auto-skips completed steps.
  - `onboarding_completed` appears only in `chrome.storage.local`, never in sync payloads.
  - The Step-4 consent card defaults to unchecked and persists `personalization_consent` only when explicitly checked.
  - Offline, failed validation, and denied permissions all block completion with clear guidance.
  - The standalone Side Panel **Login/Register/VerifyPending views** (§4/§4.3) are built and exercised: boot shows the skeleton (no login flash), all §4 error states render per table, OAuth cancel is neutral, and `403 EMAIL_NOT_VERIFIED` lands in verify-pending with a working 3/hour resend.
- **Verification / Screenshot**:
  - Test: `pnpm run test src/extension/onboarding/__tests__/OnboardingWizard.test.ts`
  - Screenshot: Wizard on the BYOK step showing validation error state, and DevTools `chrome.storage.local` showing `onboarding_completed: true` only after Done.

---

## Phase 3: Chrome Side Panel, Chat Interaction & Comprehension Quizzes

### [FE-11] Chrome Side Panel Workspace, Tab Isolation & AI Model Switcher
- **Task ID & Feature Reference**: `TASK-FE-206a` | Feature D (`FR-CNT-05~07`), Feature E (`FR-AI-01~08`), `ADR-12`
- **Dependencies**: FE-04, FE-05 (blockers) | `POST /ai/stream`, `POST /ai/conversations/{id}/bind` (required)
- **Description**: Build the primary Chrome Side Panel application workspace (`sidepanel.tsx`). Implements strict tab isolation via client-generated `reading_session_id`, dynamic context switching upon tab activation, model switcher (`Gemini`, `OpenAI`, `Claude`), and clean chat timeline re-keying.
- **Plan & Codebase**:
  - `src/extension/sidepanel/SidePanelApp.tsx`: Main side panel workspace container.
  - `src/extension/sidepanel/components/HeaderBar.tsx`: Active domain badge, connection status, clear conversation button, and model dropdown.
  - `src/extension/sidepanel/components/ModelSelector.tsx`: Dropdown selector mapping available models based on active user BYOK keys (`gemini-1.5-flash`, `gpt-4o-mini`, `claude-3-5-sonnet`).
  - Tab Isolation Coordinator:
    - Generates unique `reading_session_id` stored in tab's `sessionStorage`.
    - Subscribes to `chrome.tabs.onActivated`: When user switches browser tabs, Side Panel smoothly transitions with a skeleton loader, loads the new tab's active session, and displays the corresponding chat history.
    - If new tab has no existing history, displays clean welcome view with quick-start prompt pills (*"Summarize article"*, *"Extract key takeaways"*).
  - `src/extension/sidepanel/__tests__/tabIsolation.test.ts`: rapid-tab-switch requestId guard, session re-keying, and welcome-view fallback for history-less tabs.
- **Scenarios & Edge Cases**:
  - *Rapid Tab Switching*: User rapidly clicks through 5 different browser tabs. Race conditions are handled by an active tab requestId guard, preventing stale tab context from overwriting the view.
  - *Mid-Stream Tab Switch (continue, not abort)*: A stream started on Tab A **keeps running** when the user switches to Tab B — the panel re-keys its UI (ADR-12) but the stream reader lives in a **panel-level controller** and continues rendering tokens into **Tab A's conversation** in the background. The panel shows a **"streaming in background tab" badge** (ADR-15); switching back to Tab A reveals the progressing answer. There is **no auto-abort on re-key** — cancellation happens only when the user explicitly presses Stop. If the originating tab closes mid-stream, the stream still completes; citation pills that referenced its DOM fall back to the disabled *"Source no longer on page"* state.
  - *No Stored API Key*: If user selects Claude but has not provided an Anthropic key, displays a direct warning badge: *"No active Claude key found. Configure in Settings [Open]"*.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Keeps user reading conversations neatly organized per webpage, preventing embarrassing cross-tab prompt confusion.
  - 🛠️ **TechLead Lens**: Strict React keying (`key={reading_session_id}`) guarantees state teardown and eliminates visual ghosting between tabs.
  - 🚀 **DevOps Lens**: Side panel loads in < 200ms by utilizing localized bundle chunks and cached session data.
  - 🏛️ **Software Architecture Lens**: Enforces `ADR-12` (Tab-Isolated Conversations) on the frontend, ensuring every payload transmitted to BE contains valid `reading_session_id` and `tab_id`.
- **Acceptance Criteria**:
  - Side panel opens alongside webpage without covering or resizing the host page layout abnormally.
  - On open with unknown auth state, the panel renders a **skeleton boot state** while the silent refresh + `GET /users/me` resolve — a stored-session open never flashes the login view mid-restore (the login view renders only after boot concludes the session is unrecoverable).
  - Switching browser tabs updates the Side Panel conversation history within 100ms.
  - Switching AI model updates the active provider state for subsequent prompts immediately.
- **Verification / Screenshot**:
  - Manual test: Open Tab 1 (TechCrunch) and Tab 2 (Wikipedia). Chat in Tab 1, switch to Tab 2, verify chat is isolated.
  - Automated test: `pnpm run test src/extension/sidepanel/__tests__/tabIsolation.test.ts` (cross-tab visual isolation remains manual).
  - Screenshot: Side Panel showing domain header, model dropdown selector, and isolated tab timeline.

---

### [FE-12] Real-Time Streaming Chat, KaTeX Math & Interactive Citations
- **Task ID & Feature Reference**: `TASK-FE-206b` | Feature E (`FR-AI-01~12`), `BR-12~14`, `NFR-REL-01~05`
- **Dependencies**: FE-11 (blocker) | `POST /ai/stream`, `POST /ai/conversations/{id}/bind` (required)
- **Description**: Implement the real-time AI conversation feed in the Side Panel. Features live token streaming with typing animation, GitHub-Flavored Markdown rendering, LaTeX math notation via KaTeX, code syntax highlighting with copy buttons, and interactive source grounding citations that auto-scroll the host webpage.
- **Plan & Codebase**:
  - `src/extension/sidepanel/components/MessageList.tsx`: Virtualized chat timeline rendering user and assistant turns.
  - `src/extension/sidepanel/components/ChatMessageItem.tsx`: Individual bubble handling markdown, timestamps, and model badges.
  - `src/extension/sidepanel/components/MarkdownViewer.tsx`: Custom `react-markdown` setup integrated with `remark-gfm` (tables, strikethrough), `rehype-katex` (math equations), and Prism code highlighting.
  - `src/extension/sidepanel/components/CitationPill.tsx`: Clickable grounding badge (e.g. `[Source: §3.2]`). Clicking sends message to Content Script to highlight and smoothly scroll (`scrollIntoView({ behavior: 'smooth', block: 'center' })`) the host webpage to the exact cited paragraph.
  - `src/extension/sidepanel/components/PromptInputBox.tsx`: Auto-resizing textarea with character count, "Ask about page" pill, and submit button.
- **Scenarios & Edge Cases**:
  - *LaTeX Math Expressions*: Academic physics/math papers stream formulas like `$E = mc^2$` or display math `$$\int_0^\infty e^{-x^2} dx$$`. Rendered crisply via KaTeX without raw formatting leakage.
  - *Auto-Scroll on Long Stream*: Viewport auto-scrolls down as tokens stream in; if user manually scrolls up to read earlier text, auto-scroll pauses to prevent annoying scroll jumping.
  - *Uncertainty Declarations*: When model response contains uncertainty markers (`[UNCERTAIN]`), renders a subtle amber confidence badge informing the user to verify against source text (`BR-13`). This is **distinct** from the `done` event's `uncertainty_flag` metadata (see below).
  - *Truncated Generation (`finish_reason: "length"`)*: A `done` event with `finish_reason: "length"` renders an amber incomplete notice — *"This response was cut off before completion."* — below the message and honors `uncertainty_flag`. The client **never auto-retries**; regeneration is a user action. The notice is entirely separate from in-text `[UNCERTAIN]` markers.
  - *Silent Disconnect*: If the stream body ends without any `error` or `done` event (socket death, network drop), the partial text is marked with the **interrupted badge** + *"Connection lost before the response finished"*, and an inline Retry button is rendered. **No auto-reconnect** (see `api/sse-streaming.md` §6). **Idle watchdog (§6.1)**: the reader maintains a 30-second idle timer that is reset **on every byte received — including the BE's 8-second heartbeat comments**; if 30 seconds pass with zero bytes, the stream is classified as silently disconnected and the same interrupted + Retry recovery applies.
  - *Retry From Beginning*: Clicking Retry re-streams the response **from the start** (BE has no resume API): a new assistant message is created and the old partial message is kept intact with its interrupted badge — never merged or appended (`api/sse-streaming.md` §7).
  - *Persistence Failure (`PERSISTENCE_FAILED`)*: The turn is labeled **"Not saved"**; the full streamed text stays visible with a **Copy button** so the user can rescue it (BE holds no saved copy), plus a manual Retry.
  - *Conversation Busy (`409 CONVERSATION_BUSY`)*: Modal: *"This conversation is currently streaming in another tab. Please wait for it to finish or switch to that tab."* — no auto-retry.
  - *Dangling Markdown*: A stream stopped mid-token renders unclosed code fences / KaTeX delimiters **as-is** with the typing cursor attached — never auto-closed into fake code blocks or half-rendered formulas (`api/sse-streaming.md` §4).
  - *Citation Fallback*: A citation pill whose `source_id` is no longer found in the DOM (page navigated away) is **disabled** with tooltip *"Source no longer on page"* — it stays visible as a groundness marker and never scrolls to a wrong element.
  - *Key & Quota Error Banners*: SSE `event: error` codes map to distinct UI states: `UPSTREAM_KEY_INVALID` → red banner *"API key invalid for {provider} → Open Settings"* (provider-switch hint per `FR-KEY-05`); `UPSTREAM_QUOTA_EXCEEDED` → amber quota banner with Settings deep link; `NO_ACTIVE_API_KEY` → header badge with Settings link; `UPSTREAM_AI_ERROR` / `UPSTREAM_AI_TIMEOUT` → error state with manual Retry. None of these discard already-streamed partial text.
  - *Stream Survives Token Expiry*: The SSE fetch bypasses the Axios interceptor; auth is validated only at handshake. The chat view never blocks or restarts an in-progress stream when the 15-minute access token lapses mid-generation; the next message sends trigger the normal refresh path. A mid-stream `USER_SUSPENDED` (account revoked) or `UNAUTHORIZED` (session revoked on another device) instead terminates the view into the standard session-purge → `/login` path (`api/sse-streaming.md` §2).
  - *Mid-Stream Tab Switch*: Switching the active browser tab mid-stream **never aborts the generation** (ADR-15): the panel-level controller keeps rendering into the originating tab's conversation and the header shows a **"streaming in background tab" badge**. Explicit Stop is the only client-side abort; if the source tab is closed, citations degrade to the disabled *"Source no longer on page"* pill state.
  - *Nullable Token Counters*: The `done` event's `total_tokens` / `input_tokens` / `output_tokens` may be `null` (provider metadata missing or stream cancelled); the token counter chip renders only when values are present. Citation `confidence` is likewise nullable — pills omit the percentage rather than showing "0%".
  - *`ephemeral_history` Ownership (Privacy Mode multi-turn)*: in Privacy Mode nothing is persisted, so the **client owns the multi-turn context**: the chat view maintains an in-memory `ephemeral_history` array (max **10 messages / 16 KB UTF-8** — when the limit is exceeded the **oldest turns are trimmed first**), attached to each `/ai/stream` request (`ephemeral_history` payload field, contract §2.4). It is never written to any persistent storage and never synced; closing the panel or ending the Privacy-Mode conversation discards it. The FE silently trims to the BE limits before sending (oversized/over-limit arrays would be rejected server-side).
  - *Privacy Mode Badges (extension-surfaces §3.5)*: while Privacy Mode is ON, the composer renders a **"Privacy Mode" badge** and each ephemeral turn carries a **per-turn badge** so the user can always tell which turns were not persisted. The current in-flight turn is never cut mid-stream when Privacy Mode toggles ON — only subsequent turns become ephemeral (`extension-surfaces.md` §3.5).
  - *Catch-All Unmapped Error Banner*: an SSE `event: error` whose `code` is not in the mapping table (e.g. a future BE code) renders the shared **ErrorBanner** (FE-02) with the generic *"Something went wrong. Please try again."* + the raw `code` in a secondary line, and reports it through FE-31 telemetry — never a blank feed, never a raw JSON dump.
- **Accessibility (a11y)**: the streaming message region is wrapped in an **`aria-live="polite"`** container (`ui/extension-surfaces.md` §5) so screen readers announce streamed content without interrupting user input; the Stop button, Retry buttons, and citation pills are all keyboard-reachable in DOM order.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Superior reading assistance—citations bridge the AI response directly to the source text on the webpage, eliminating hallucinations and building trust.
  - 🛠️ **TechLead Lens**: Memoized markdown component prevents heavy re-parsing of static historical messages during active streaming.
  - 🚀 **DevOps Lens**: KaTeX and Prism styles are scoped and bundled locally, requiring zero external CDN requests.
  - 🏛️ **Software Architecture Lens**: Decouples presentation from streaming logic; `useAIStream` supplies raw tokens while `MarkdownViewer` handles progressive DOM rendering.
- **Acceptance Criteria**:
  - Tokens stream into the message feed smoothly without UI stuttering.
  - Code blocks render syntax colors with a functional "Copy Code" button.
  - Clicking a citation pill scrolls the host webpage directly to the referenced sentence with a temporary highlight glow.
  - KaTeX mathematical expressions format correctly.
  - `finish_reason: "length"` shows the incomplete notice; a silent disconnect marks the message interrupted with a working Retry that re-streams from the beginning; the **30s idle watchdog resets on every received byte (including 8s heartbeats)** and triggers the same interrupted + Retry recovery.
  - In Privacy Mode, the client-side `ephemeral_history` array (max 10 messages / 16 KB, oldest trimmed first) is attached to every `/ai/stream` request, never persisted and never synced.
  - `PERSISTENCE_FAILED` keeps the text copyable with a "Not saved" label; `CONVERSATION_BUSY` opens the busy modal.
  - A citation pill whose source left the page is disabled with the "Source no longer on page" tooltip.
  - The Side Panel header renders the sync status chip from `useSyncStatusStore` — "Synced Xm ago" / "N pending" / "Conflict" — updating reactively with sync state.
  - In Privacy Mode, the composer shows the "Privacy Mode" badge and each ephemeral turn shows a per-turn badge; `aria-live="polite"` wraps the streaming region.
  - An unmapped `event: error` code renders the generic ErrorBanner with the raw code visible and logs to FE-31 telemetry.
- **Verification / Screenshot**:
  - Test: Stream a sample markdown response containing a code block, a math formula, and a citation pill.
  - Automated test: `pnpm run test src/extension/sidepanel/__tests__/ChatMessageItem.test.ts` (markdown/KaTeX/citation rendering — test file owned by FE-23); live-stream behavior remains manual.
  - Screenshot: Side Panel displaying formatted message with syntax highlighted code and math formula.

---

### [FE-13] Interactive Comprehension Quiz Card Subsystem & Evaluation Review
- **Task ID & Feature Reference**: `TASK-FE-207` | Feature F (`FR-CMP-01~05`), `BG-03`, `BR-06~07`
- **Dependencies**: FE-11 (blocker) | `POST /quiz/generate`, `POST /quiz/{id}/submit`, `GET /quiz`, `GET /quiz/{id}` (required)
- **Description**: Build the interactive comprehension quiz subsystem in the Side Panel. Automatically renders 3-5 multiple-choice questions generated from the active article content, manages radio selection state, submits answers to `/api/v1/quiz/{id}/submit`, and displays immediate grading with grounded rationales.
- **Plan & Codebase**:
  - `src/extension/sidepanel/components/QuizCard.tsx`: Master quiz card container with progress bar (e.g. "Question 2 of 4").
  - `src/extension/sidepanel/components/QuizQuestionItem.tsx`: Question text with 4 styled radio options.
  - `src/extension/sidepanel/components/QuizReviewView.tsx`: Displays post-submission score (e.g. "4/5 - 80%"), color-coded review (green for correct, red for incorrect), and in-depth explanation grounded in the article.
  - `src/extension/sidepanel/components/QuizHistoryList.tsx`: History view of the tab's past quizzes. **Tab/page scoping is applied client-side**: `GET /quiz` supports only the `from`/`to`/`domain`/`status` server filters (BE contract §2.5 — there is no tab or `page_url` param), so the FE fetches history and **filters rows client-side** by matching each item's `page_url`/`page_title` against the active tab context. Rows show score or **"Not taken"** for `is_submitted: false`; **unsubmitted quizzes are never retryable** — opening one renders a read-only preview ("This quiz was generated but not taken") with no option re-selection.
  - Per-Tab Quiz Cache: quiz state cached in `chrome.storage.session` under a **per-tab key** (`quiz_${tabId}_${reading_session_id}`), so accidental panel closes do not lose active quiz progress and quizzes never bleed across tabs.
  - Trigger Integration: Quick-action button in Side Panel header *"Test Comprehension"* and in-page completion prompt when reaching the bottom of a long article.
- **Scenarios & Edge Cases**:
  - *Short / Ineligible Articles*: User clicks quiz on a page with < 300 words. Frontend catches condition and shows helpful banner: *"Article is too short to generate a meaningful quiz. Please try a longer article."*
  - *Accidental Re-submission*: Once submitted, radio options lock immediately into disabled state; prevents duplicate submission errors (`400 QUIZ_ALREADY_SUBMITTED`).
  - *Partial Answer Submission*: User attempts to submit with unanswered questions; displays validation indicator highlighting skipped questions.
  - *Unsubmitted History Entries*: History items with `is_submitted: false` render the "Not taken" label; there is **no retry/retake path for old quizzes** — generating a fresh quiz for the current page is the only way to take a new one.
  - *Tab Filtering Is Client-Side*: The history list shows only quizzes whose `page_url`/`page_title` match the active tab's page — the comparison runs in the client after fetching `GET /quiz` (the endpoint has no tab/page filter, contract §2.5); items from other pages never leak into the tab-scoped list.
  - *Expired Privacy-Mode Quiz*: `GET /quiz/{quiz_id}` returns `404 QUIZ_NOT_FOUND` when a Privacy-Mode Redis quiz passed its 30-minute TTL; the view shows *"This quiz is no longer available"* and purges the stale per-tab cache entry.
  - *Unrepresentable Source (`422 UNREPRESENTATIVE_SOURCE` on `POST /quiz/generate`)*: when the extracted page text is too short/unrepresentative for quiz generation, the card shows the inline explanation (*"This page has too little readable text for AI to work with"*), disables the quiz trigger for the current page state, and suggests selecting text manually — never an infinite spinner, never an auto-retry (`api/backend-contract.md` §3).
  - *Invalid Answer Set (`422 INVALID_ANSWER_SET` on `POST /quiz/{id}/submit`)*: if the backend rejects the submitted answers (missing/extra answers or an unknown `question_id`), the card resets the answer sheet to the quiz's canonical question list, highlights the unanswered/invalid questions inline, and prompts re-submission — the client always derives answers from the generated question list and never invents IDs.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Directly supports learning retention and active reading goals, providing tangible educational value for students and researchers.
  - 🛠️ **TechLead Lens**: Clean state machine (`idle -> generating -> active -> submitting -> graded`) prevents race conditions and invalid transitions.
  - 🚀 **DevOps Lens**: Quiz state cached in `chrome.storage.session` so accidental panel closes do not lose active quiz progress.
  - 🏛️ **Software Architecture Lens**: Strictly respects backend contract (`POST /quiz/generate` returns questions without answers; grading is performed authoritatively on backend).
- **Acceptance Criteria**:
  - Generates 3-5 questions from current page text with interactive option selection.
  - Submitting returns score, highlighting correct/incorrect options.
  - Detailed explanation appears for each question after grading.
  - Radio options are disabled post-submission to prevent re-taking.
  - Quiz history renders `is_submitted: false` entries as "Not taken" with no retry path; per-tab cache keys never leak quizzes across tabs; the tab-scoped history list filters rows client-side by `page_url`/`page_title` (GET /quiz has no tab/page filter).
  - `404 QUIZ_NOT_FOUND` (including 30-minute Redis expiry) renders the "no longer available" state without crashing.
  - `422 UNREPRESENTATIVE_SOURCE` on quiz generation shows the too-little-text explanation and disables the trigger; `422 INVALID_ANSWER_SET` on submit resets the answer sheet to the canonical question list and prompts re-submission.
- **Verification / Screenshot**:
  - Test: `pnpm run test src/extension/sidepanel/__tests__/QuizCard.test.ts`
  - Screenshot: Side Panel showing graded quiz card with green/red feedback badges and grounded rationale.

---

### [FE-14] AI Response Feedback & Accuracy Reporting Widget
- **Task ID & Feature Reference**: `TASK-FE-206c` | Feature E (`BR-15`, `BG-08`)
- **Dependencies**: FE-12 (blocker) | `POST /ai/feedback` (required)
- **Description**: Implement the user satisfaction and accuracy reporting widget attached to every AI assistant turn. Allows users to rate responses with Thumbs Up or Thumbs Down, specify problem categories from the canonical `report_reason` enum (`inaccurate`, `hallucination`, `harmful`, `other`), provide optional comments, and seamlessly toggle ratings.
- **Plan & Codebase**:
  - `src/extension/sidepanel/components/FeedbackWidget.tsx`: Thumbs Up / Thumbs Down button group.
  - `src/extension/sidepanel/components/FeedbackReportPopover.tsx`: Popover modal triggered on Thumbs Down offering 4 categorical chips:
    - `inaccurate`: Factual inaccuracy compared to article.
    - `hallucination`: Model cited information not present in the source text.
    - `harmful`: Inappropriate or offensive content.
    - `other`: Formatting or verbosity problem.
    - Optional textarea for specific feedback.
  - Service Integration: Calls `POST /api/v1/ai/feedback` with payload `{ message_id, rating, report_reason, comment }`.
  - Seamless Toggle: Re-clicking Thumbs Up atomically changes rating from unhelpful to helpful and dismisses reporting details.
- **Scenarios & Edge Cases**:
  - *Rapid Multi-Click*: User clicks thumbs up 5 times in a second; debounced API call ensures only 1 request reaches the backend.
  - *Network Failure on Feedback (offline → NO outbox)*: If offline, the widget shows an inline notice — *"Rating will sync when you're back online"* — and the rating is **NOT queued in the client outbox** (`ADR-07`: the outbox exists only for synced entities — conversations / highlights / settings; feedback is not part of `/sync/push`). After reconnecting, the user re-taps the rating **manually** to submit it (explicit user action, consistent with `FR-ERR-04` anti-auto-retry) — there is no automatic replay of feedback.
  - **Privacy Mode → widget hidden**: While `privacy_mode_enabled` is ON, messages are ephemeral (no persisted `message_id`) and feedback would always fail with `404 MESSAGE_NOT_FOUND`. The widget is therefore **hidden entirely** (with a small "Privacy Mode" badge on the turn) — never rendered in a broken state (`ui/extension-surfaces.md` §3.4).
  - *Persistence Failure (`PERSISTENCE_FAILED`)*: A turn labeled **"Not saved"** carries no `message_id` — the feedback widget is **hidden for that turn**; the "Not saved" state is rendered instead (copy + retry only).
  - *Invalid Enum (`422 VALIDATION_ERROR`)*: Only canonical enum values are ever sent (`rating: helpful|unhelpful`, `report_reason: inaccurate|hallucination|harmful|other`); if the backend still rejects with 422, the popover resets the chip selection to the canonical list and shows an inline validation message.
  - *Rate Limit (`429 RATE_LIMIT_EXCEEDED`)*: Feedback uses the general API rate bucket; on 429 the widget disables with a countdown for the window, then re-enables automatically.
  - *Rating-Only Submission*: Tapping thumbs up/down without opening the report popover is a **valid submission** — `report_reason` and `comment` are optional and omitted from the payload.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Collects crucial human-in-the-loop accuracy data to benchmark AI quality and track prompt engineering regressions.
  - 🛠️ **TechLead Lens**: Optimistic UI update provides immediate visual confirmation while network call completes asynchronously.
  - 🚀 **DevOps Lens**: Zero impact on streaming performance; runs completely out-of-band after message completion.
  - 🏛️ **Software Architecture Lens**: Links feedback strictly to backend `message_id`, preserving full relational integrity for analytics.
- **Acceptance Criteria**:
  - Clicking Thumbs Up updates icon color instantly and submits rating.
  - Clicking Thumbs Down opens category popover; submitting transmits categorization to backend.
  - Toggling rating updates existing record on server without creating duplicates.
  - The widget is hidden while Privacy Mode is ON and on "Not saved" (`PERSISTENCE_FAILED`) turns; rating-only submissions succeed; 429 disables the widget with a countdown.
  - Offline rating shows the inline "Rating will sync when you're back online" notice and never enters the outbox (ADR-07); nothing auto-submits on reconnect — the user re-taps manually (FR-ERR-04).
- **Verification / Screenshot**:
  - Test: Component test verifying optimistic UI toggle and API payload generation.
  - Screenshot: Side Panel showing active feedback popover with categorization chips selected.

---

### [FE-15] Action Toolbar Popup & Options Page (BYOK Vault & Settings)
- **Task ID & Feature Reference**: `TASK-FE-208`, `TASK-FE-209` | Feature B, Feature C (`FR-KEY-01~07`), `ADR-03`
- **Dependencies**: FE-03, FE-05 (blockers) | `POST /api-keys`, `POST /api-keys/{provider}/validate`, `DELETE /api-keys/{provider}`, `PATCH /users/me/settings`, `GET /users/me/usage` (required)
- **Description**: Build the extension Toolbar Popup (`popup.tsx`) for fast status inspection and master toggles, along with the full Options Page (`options.tsx`) for BYOK key vault management (Google Gemini, OpenAI, Claude), domain blacklisting, and accessibility profile customization.
- **Plan & Codebase**:
  - `src/extension/popup/PopupApp.tsx`:
    - Connection indicator (Online / Offline / Auth status).
    - **Sync status row**: line driven by `useSyncStatusStore` — *"Synced Xm ago" / "N pending" / "Conflict"* (see `technical/state-management.md` §`useSyncStatusStore`).
    - **Not signed in**: when unauthenticated, the provider/usage badges are replaced by a **"Sign in"** action that opens the Side Panel login view (per `ui/extension-surfaces.md` §4 — the popup "Sign in" button redirects there).
    - Active AI provider badge.
    - **Usage badge**: today's AI token consumption from `GET /users/me/usage?period=day` (e.g. "1.2k tokens today"); hidden when the value is `null` (provider returned no metadata).
    - **Privacy Mode badge**: indicator of whether Privacy Mode is currently on or off; re-renders reactively when settings sync changes `privacy_mode_enabled` (no reload).
    - Master toggle switches: *Extension Active*, *Accessibility Mode*, *Proactive Hints*, *Dark Mode*.
    - Prominent button: *"Open Side Panel"*.
  - `src/extension/popup/__tests__/PopupApp.test.ts`: status rows (connection, sync status, Privacy Mode badge, usage badge null-hiding), master toggles, and the unauthenticated "Sign in" state.
  - `src/extension/options/OptionsApp.tsx`:
    - Full-page settings tabs: *API Keys (BYOK)*, *Reading Preferences*, *Privacy & Blacklist*, *Account*.
    - **Account tab** (the Dark Mode toggle also lives in this tab's appearance group, plus): **Change email** (current password + `email` field, inline `401 INVALID_CREDENTIALS` / `409 EMAIL_ALREADY_EXISTS` per `technical/auth-flow.md` §3.4 semantics), **Change password** (confirm dialog with current + new password, states per `technical/auth-flow.md` §3.4), **Logout**, **Delete my account** entry (opens the delete-account confirm: type "DELETE" + password challenge for password accounts, `401 INVALID_CREDENTIALS` inline handling — contract §2.2), and **Delete all conversations** (bulk-wipe entry point, §3.3.3).
    - Key Vault Manager: Input boxes for Gemini, OpenAI, Anthropic keys with input masking (`••••••••••••sk-4aF9`), "Test Key" button firing `POST /api-keys/{provider}/validate` (stored key) — plus **BE-34 additions**: a **`Custom` provider** option whose form adds a `base_url` field (required, OpenAI-compatible endpoint) and the **any-model text input** (no whitelist since BE-34; unknown models surface `502 UPSTREAM_AI_ERROR` at request time); an optional pre-save probe may call `POST /api-keys/test` which validates a key **without storing it**. "Delete Key" trigger unchanged.
    - **Key paste normalization**: pasted keys are trimmed and stripped of whitespace/newlines before validation or submission (clipboard copies frequently wrap long keys across lines) — the stored/validated value is always the compact key.
    - **Stale-key badge ("Key unchecked > 30 days")**: when a provider's `last_validated_at` (from `GET /api-keys`) is older than 30 days, the vault row shows an amber *"Key unchecked > 30 days"* badge with a **Re-validate** action (same `POST /api-keys/{provider}/validate` call); the badge clears on a successful validation. `last_validated_at: null` is treated as stale-unknown and also shows the badge until first validation.
    - **Overwrite Confirmation**: Pasting a key for a provider that already has a stored key opens a confirm dialog: *"A key for {provider} already exists. Replacing it will overwrite the stored key (last-write-wins)."* — *Replace* / *Cancel*.
    - **Delete-Active-Key Warning**: Deleting the active provider's key warns: *"This is your active provider. Deleting it resets your default provider — AI features will be unavailable until you set another key."* (`default_provider` → `null`, later streams return `400 NO_ACTIVE_API_KEY`).
    - **Reading Preferences — language selectors**: two selectors per `ui/extension-surfaces.md` §7.2 — **UI Language** (`ui_language`: `vi`/`en`, default `vi`) and **Translation Language** (`target_language`: single-select from `vi`, `en`, `ja`, `zh`, `ko`, `fr`, `de`, `es`, one active). Both persist via `PATCH /users/me/settings`; unsupported translation values surface `400 UNSUPPORTED_LANGUAGE`.
    - **Privacy & Blacklist tab (itemized)**: (1) *Privacy Mode toggle* — turning **off** requires a confirm dialog (*"Turn Privacy Mode off? New conversations and reading history will be saved from now on."*) and afterwards shows the banner *"New conversations will be saved from now on"*; (2) *Data Protection toggle*; (3) *Domain Blacklist Manager* — tag input for domains (`chase.com`, `internal-wiki.corp`, wildcards) where extension activity is fully suspended (blacklist only; ReadHead has no whitelist); (4) *Personalization Consent section* — opt-in card (default unchecked, purpose text per `ui/extension-surfaces.md` §6.1.1); revoking prompts *"Delete personalization-related data?"* with links to `DELETE /reading/history` + highlight deletion (never auto-deletes); (5) *Consent × Privacy Mode note* — when both are on: *"Privacy Mode is on — new reading data won't be recorded"*.
- **Scenarios & Edge Cases**:
  - *Invalid Key Entered*: User inputs malformed OpenAI key. "Test Key" button displays inline error: *"Key validation failed: 401 Unauthorized from OpenAI"*. Key is not activated.
  - *Provider Outage During Validation*: `502 UPSTREAM_AI_ERROR` shows a neutral "Provider temporarily unreachable — try again later" message; the stored key is **not** marked invalid (distinct from a wrong key).
  - *Offline Key Validation (no queue)*: With `navigator.onLine === false`, the "Test Key" button is **disabled** and an offline banner is shown; validation requests are **never queued** (`ADR-07` — the outbox is reserved for synced entities; a key validation is a live round-trip, not a queueable mutation). The user retries manually once back online.
  - *Overwrite Existing Key*: Confirm dialog guards against accidental replacement; cancelling keeps the prior key intact.
  - *Key Pasted With Line Breaks*: A key copied with a trailing newline or wrapped across lines is normalized (whitespace/newlines stripped) before the "Test Key" call — the validation never fails on clipboard artifacts.
  - *Stale Key Never Re-Checked*: A validated-once key sits unused for 45 days; its vault row shows the *"Key unchecked > 30 days"* badge with a Re-validate button. A mid-quota exhaustion (`502 UPSTREAM_QUOTA_EXCEEDED` from the provider during a later stream) is correlated with the badge — the user is nudged to Re-validate rather than assuming the key is broken.
  - *Deleting Active Key*: Warning dialog explains the default provider reset; after deletion the provider badge shows "None" until another key is set.
  - *Secret Masking Guard*: Plaintext keys are NEVER displayed after initial input. The UI only displays the masked hint returned by BE (`sk-...4aF9`).
  - *Privacy Mode Toggle-Off*: Cancel keeps Privacy Mode on unchanged; confirming toggles off and raises the "New conversations will be saved from now on" banner across surfaces.
  - *Consent Revoke*: Unchecking personalization consent shows the delete-data prompt with links only — no data is removed without explicit confirmation of each deletion action.
  - *Settings Sync Race*: Another device changes `ui_language`, `target_language` or `privacy_mode_enabled`; the Options/Popup surfaces reflect the synced values (including the Privacy Mode badge) without reload.
  - *Popup Settings Hydration Failure (5xx)*: if `GET /users/me/settings` fails with a server error while the popup is open, the popup renders an explicit **error state with a Retry button** — toggles never render misleading defaults and the popup never dies silently (see `ui/extension-surfaces.md` §7.4).
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Clear, transparent key management empowers users to bring their own AI quotas without feeling locked into a subscription.
  - 🛠️ **TechLead Lens**: Input forms powered by `react-hook-form` + `zod` prevent invalid formats before touching the network.
  - 🚀 **DevOps Lens**: Options page functions as an isolated HTML entry point, minimizing resource consumption during standard reading.
  - 🏛️ **Software Architecture Lens**: Direct compliance with `Rule 09` (Zero-Knowledge BYOK Vault): frontend never writes raw keys to `localStorage` or browser console.
- **Acceptance Criteria**:
  - Popup opens within 100ms of clicking toolbar icon; the **first-open skeleton** (FE-02 `Skeleton` components for the toggle rows, sync status row, and usage badge per `ui/extension-surfaces.md` §7.4) renders while settings hydrate — never flashing default toggle values.
  - Options page allows adding, testing, and deleting BYOK keys.
  - Testing an API key displays a live green success or red failure indicator.
  - Adding a blacklisted domain immediately disables extension functionality on that host.
  - Turning Privacy Mode off requires the confirm dialog and triggers the "New conversations will be saved from now on" banner.
  - Reading Preferences renders the UI Language and Translation Language selectors writing `ui_language` / `target_language`.
  - The Personalization Consent toggle defaults to unchecked and revoking prompts (but never performs) data deletion.
  - The Popup Privacy Mode badge updates reactively from settings sync.
  - The Popup sync status row renders "Synced Xm ago" / "N pending" / "Conflict" from `useSyncStatusStore`; unauthenticated popup shows the "Sign in" action opening the Side Panel login view.
  - A popup settings-hydration failure (5xx) renders the error state + Retry button instead of silent default values.
  - The Options **Account tab** exposes change email / change password (auth-flow §3.4 states), logout, the delete-account entry (password challenge per contract §2.2), and the bulk-wipe entry; the Dark Mode toggle lives in this tab's appearance group.
  - Offline Options shows the offline banner with the "Test Key" button disabled and no queued validation (ADR-07).
- **Verification / Screenshot**:
  - Command: Open Chrome extension options via right-click icon -> Options.
  - Automated test: `pnpm run test src/extension/popup/__tests__/PopupApp.test.ts` (Options-page flows remain manual/visual).
  - Screenshot: Options page showing BYOK key vault table with masked keys and validation status badges.

---

## Phase 4: Privacy Guardrails, Offline Resilience & Multi-Device Sync

### [FE-16] Client-Side Pre-Flight Sensitive Content Inspector & Domain Privacy Gate
- **Task ID & Feature Reference**: `TASK-FE-301`, `TASK-FE-303`, `TASK-FE-304` | Feature H (`FR-SEC-01~12`), `ADR-06`, `Rule 09`
- **Dependencies**: FE-03 (blocker) | `POST /ai/check-sensitive` (required)
- **Description**: Build the client-side pre-flight sensitive content scanner and domain privacy firewall. Inspects 100% of outbound text (selected text, article excerpts, user prompts) for credentials, API keys, passwords, credit cards, and PII before any network transmission occurs. Displays a default-block modal with "Edit" or "Override", and enforces domain blacklists. **Scope note**: the *proactive-suggest* paragraph text (Feature G) does **not** pass through this client modal — it is checked **BE-side** (BE §5.3) and a detection there simply suppresses the hint chip (FE-10); the client inspector covers user-initiated AI/quiz requests only.
- **Plan & Codebase**:
  - `src/shared/services/sensitiveDataInspector.ts`:
    - Regex & heuristic detector:
      - API keys (`sk-[A-Za-z0-9]{20,}`, `AIza[0-9A-Za-z-_]{35}`, GitHub tokens `ghp_...`).
      - Passwords & private keys (`-----BEGIN PRIVATE KEY-----`).
      - Financial numbers (Credit cards via Luhn algorithm validation).
      - Government identifiers (SSN, national IDs).
    - Returns `{ is_sensitive: boolean, matches: Array<{ type, snippet, redacted }> }`.
  - `src/shared/components/SensitiveDataModal.tsx`:
    - Default-block warning dialog explaining that sensitive information was detected.
    - Shows the **`redacted_preview`** returned by `POST /ai/check-sensitive` (e.g. `"sk-****... found in text"`) alongside local redacted matches.
    - Action buttons:
      - *"Edit & Remove"* (focuses input cursor at the sensitive snippet).
      - *"Override & Send Anyway"* (sets `bypass_protection: true` with logged user consent).
      - *"Cancel"*.
  - **Mixed-Content Override (page content)**: when the flagged text originates from `page_content` (extracted article DOM, which the user **cannot edit**), the *"Edit & Remove"* path is unavailable. The modal instead shows a **strong warning** variant: *"Sensitive information was detected in this page's content. ReadHead cannot modify the page — overriding will send the flagged content to the AI provider. This action will be recorded in the audit log."* with only *"Override & Send Anyway"* / *"Cancel"*.
  - `src/extension/background/domainGate.ts`: Background filter checking the active tab URL **and any iframe origins** against `user_settings.blacklisted_domains`. If matched, completely disables extension injection and UI chips on that origin.
- **Scenarios & Edge Cases**:
  - *Pasting Code with Credentials*: User pastes a config snippet containing `AWS_SECRET_ACCESS_KEY`. Pre-flight scanner intercepts transmission before socket open, halts streaming request, and opens warning modal with the `redacted_preview`.
  - *Backend Rejection (`400 SENSITIVE_DATA_DETECTED`)*: If sensitive text slips past the client scan, the backend blocks the request; the same modal renders from the error response (block or strong-warning override for page content).
  - *Internal Corporate Domains*: User accesses `https://intranet.company.internal` which is in their blacklist. Extension icon grays out; Content Script is completely inert.
  - *Blacklisted Iframe Origin*: A page embedding an iframe whose own origin is blacklisted gets no bubble/chips inside that frame, even when the top-level page is allowed.
  - *Privacy Mode Domain Violation (`400 DOMAIN_BLOCKED_BY_PRIVACY`)*: Any request the backend rejects due to a blacklisted domain shows the neutral *"ReadHead is disabled on this domain (Privacy Blacklist)"* state — never an inline override.
  - *User Chooses to Edit*: Clicking "Edit" does not discard prompt; it returns the user to the prompt box with offending tokens highlighted for easy deletion.
  - *Check Endpoint Unreachable → FAIL-CLOSED*: If `POST /ai/check-sensitive` is unreachable or returns `5xx` (backend down, offline), the send is **blocked** — the client shows *"Privacy check is temporarily unavailable — the request was not sent. Please try again."* and the user retries. The client must **never fail-open**: no timeout, network error, or server error path may bypass the pre-flight check and dispatch the request (D3, `knowledge/known-issues.md` §10.6). Drafts stay editable; only the send action is gated.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Vital data protection guarantee (`FR-SEC-04`, `FR-SEC-07`), eliminating user fear of accidental enterprise credential leaks to AI models.
  - 🛠️ **TechLead Lens**: High-performance compiled regex matching runs in < 5ms, avoiding any noticeable typing or submission lag.
  - 🚀 **DevOps Lens**: Halting sensitive data locally prevents enterprise compliance violations, proxy security alerts, and unnecessary backend processing.
  - 🏛️ **Software Architecture Lens**: Adheres to defense-in-depth: client performs pre-flight inspection before backend re-validates at `/api/v1/ai/check-sensitive`.
- **Acceptance Criteria**:
  - Prompt containing test API key pattern is blocked before firing any HTTP or SSE request.
  - Modal provides clear options to edit or override with explicit consent, and displays the BE `redacted_preview`.
  - Mixed-content (page_content) detections show the strong warning + audit-log disclaimer and offer no Edit path.
  - Blacklisted domains show disabled extension badge with zero DOM injection, including for blacklisted iframe origins.
  - `SENSITIVE_DATA_DETECTED` and `DOMAIN_BLOCKED_BY_PRIVACY` responses render the correct modal/neutral state.
  - The block/override modal implements a **focus trap** (focus moves into the dialog on open, `Tab` cycles inside it, `Esc` closes back to the composer with the draft intact) — WCAG 2.1 keyboard accessibility per `ui/design-system.md`.
- **Verification / Screenshot**:
  - Test: `pnpm run test src/shared/services/__tests__/sensitiveDataInspector.test.ts`
  - Screenshot: Warning modal displaying detected credential pattern with "Edit" and "Override & Send" buttons.

---

### [FE-17] Continuous Prompt Draft Autosave, Offline Resilience & Session Purge
- **Task ID & Feature Reference**: `TASK-FE-302`, `TASK-FE-305` | Feature A (`FR-ACC-04`), Feature I, `FR-ERR-04`, `ISSUE-001`
- **Dependencies**: FE-05 (blocker) | — none (drafts, offline detection and purge are local-only; no endpoint)
- **Description**: Build an offline resilience engine and draft preservation system. Implements continuous debounced autosave of prompt drafts to `chrome.storage.local` keyed by tab session, automatic draft restoration upon browser restart or tab switch, strict Anti-Auto-Retry compliance upon reconnect, and an instantaneous multi-account logout purge protocol.
- **Plan & Codebase**:
  - `src/shared/services/draftRecoveryService.ts`:
    - Debounced (300ms) continuous autosave of user input keyed by **`draft_${hash(page_url)}`** — the single unified draft-key scheme (see `knowledge/known-issues.md` §8): the key derives from `page_url` only, so a draft **survives `Ctrl+Shift+T` closed-tab restore** (a new `reading_session_id` is minted on restore, so it must not be part of the key). `reading_session_id` is stored **inside the draft value**, not in the key.
    - Restores draft into Side Panel prompt box upon tab activation, closed tab restore (`Ctrl+Shift+T`), or browser relaunch.
  - `src/shared/services/networkMonitor.ts`:
    - Listens to `window.online` and `window.offline` events.
    - Anti-Auto-Retry Guard: When network reconnects, displays a green toast: *"Internet connection restored"*. **NEVER** automatically re-dispatches pending prompts, preventing duplicate billing or unintended LLM queries (`FR-ERR-04`).
  - `src/shared/services/sessionPurgeService.ts`:
    - Master logout handler: Clears tokens, drafts, cached article extracts, and IndexedDB outbox.
    - Broadcasts `ACTION_PURGE_SESSION` across all extension surfaces (Side Panel, Popup, Content Scripts).
    - Aborts all active in-flight fetch calls via `AbortController`.
  - `src/shared/services/__tests__/draftRecoveryService.test.ts`: 300ms debounce, TTL 30-day expiry, LRU cap 50, quota warning, and restore-on-tab-activation behavior.
  - **Revoke-All-on-Reset Handling**: A successful password reset (`POST /auth/reset-password`) makes the backend **revoke every session** of that user. All devices then receive `401` on their next request → the standard purge path clears local tokens/state and redirects to `/login`; the login view may show *"Your password was changed — please sign in again."*
- **Scenarios & Edge Cases**:
  - *Sudden Browser Crash*: User writes a 500-word analysis prompt; laptop battery dies. Upon restarting Chrome and opening ReadHead, the exact drafted prompt is restored in the textarea.
  - *Password Reset on Another Device*: User resets their password on the Web Portal; the extension session is invalidated mid-reading. The next request returns `401`, the purge protocol runs, and the draft in the input box is preserved locally through the redirect (restored after re-login per `FR-ACC-06`).
  - *Multi-Account Laptop Handover*: User A logs out; User B logs in. Session purge ensures User B cannot see User A's un-sent drafts, cached articles, or conversation history (`FR-ACC-04`).
  - *Extension Update Mid-Typing (Re-Injection)*: Chrome applies an extension update while a draft exists. `chrome.storage.local` **survives the update**, and the `chrome.runtime.onInstalled` handler re-injects content scripts into existing tabs (FE-06) — after re-injection the Side Panel/content script restores the exact draft from storage; no draft is lost across an update cycle.
  - *Draft Quota & Large Drafts*: `chrome.storage.local` quota is **10MB** on Chrome ≥ 114 (not the `sync` 100KB). The service watches usage and **warns when the draft store approaches the quota** (≈ 80%); a single unusually large draft is capped (oversized input shows a "draft too large to save completely" chip) instead of silently failing the write.
  - *TTL 30 Days + LRU Cap 50*: Drafts expire after **30 days** and the store keeps at most the **50 most recently used drafts (LRU eviction)**. Expired/evicted drafts are removed lazily on restore attempts; a draft about to expire (or evicted) shows a one-time "old draft recovered/cleared" indicator in the recovery banner.
  - *Sync Never Auto-Attaches (`FR-SYN-08`)*: Draft restore is local-only. A conversation arriving via `/sync/pull` is **never auto-attached** to the active tab — attaching an existing conversation always requires the explicit bind action (`POST /ai/conversations/{id}/bind`, see FE-27); drafts simply rehydrate into the input box for the current tab context.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Protects users against frustrating data loss during network hiccups, and guarantees complete privacy between shared family/work computer accounts.
  - 🛠️ **TechLead Lens**: Debounced storage writes eliminate disk thrashing; hashing URL keys ensures drafts never leak across unrelated pages.
  - 🚀 **DevOps Lens**: Zero server storage needed for ephemeral in-progress drafts; 100% managed locally.
  - 🏛️ **Software Architecture Lens**: Upholds `FR-ERR-04` by requiring explicit user interaction to send prompts after reconnecting.
- **Acceptance Criteria**:
  - Typing in prompt box persists text to storage within 300ms.
  - Reloading tab or opening closed tab restores un-sent draft completely.
  - Network reconnection displays toast without auto-submitting pending prompt.
  - Logging out wipes all local drafts, caches, and resets stores instantly across all tabs.
  - Drafts persist across extension updates (re-injection), expire after 30 days, are LRU-capped at 50, and trigger a quota warning near the 10MB `chrome.storage.local` quota; drafts are keyed `draft_${hash(page_url)}` (unified scheme) and survive Ctrl+Shift+T restore.
- **Verification / Screenshot**:
  - Test: Type draft, terminate extension background worker, reload, verify draft is present.
  - Automated test: `pnpm run test src/shared/services/__tests__/draftRecoveryService.test.ts` (crash/reload E2E remains manual).
  - Screenshot: Side Panel displaying restored draft with timestamp indicator.

---

### [FE-18] Multi-Device Incremental Sync Client, Conflict Resolution & Offline Outbox
- **Task ID & Feature Reference**: `TASK-FE-306`, `TASK-FE-307` | Feature J (`FR-SYN-01~08`), `ADR-07`, `ADR-13`
- **Dependencies**: FE-03, FE-05 (blockers) | `POST /sync/pull`, `POST /sync/push` (required)
- **Description**: Implement the multi-device incremental synchronization client. Pulls cloud mutations & tombstones using the server's **opaque cursor — the client stores and echoes `next_cursor` verbatim and never parses it** (cursor construction/formatting is backend-owned), queues offline actions in an IndexedDB outbox (`sync_outbox`, max 500 items), and surfaces a visual diff conflict resolution dialog upon encountering server `409 SYNC_CONFLICT`. Batch pushes are **all-or-nothing** on the backend; a `410 CURSOR_EXPIRED` triggers the full resync flow while preserving pending outbox work.
- **Plan & Codebase**:
  - `src/shared/services/syncClient.ts`:
    - `pullChanges()`: Calls `POST /api/v1/sync/pull` with the stored opaque cursor, paging in batches of 100 items. Updates local stores with new conversations, highlights, and settings; applies tombstones (`is_deleted: true`) by removing local rows immediately.
    - `pushMutations()`: Flushes local mutations queue via `POST /api/v1/sync/push`. Because the backend validates the batch **atomically**, any `409`/`400 INVALID_SYNC_MUTATION` fails the whole batch: the client pauses the queue, resolves conflicts/errors, then **re-pushes the remaining valid mutations** — nothing is partially applied.
    - **Full resync on `410 CURSOR_EXPIRED`** (`FR-SYN-02`): when pull returns `410` (checkpoint older than the 30-day tombstone retention), the client clears the stored cursor, rebuilds a user-scoped **staging cache** from a full pull (`cursor: null` → all pages), and **atomically replaces** the synced cache only after success. **Pending outbox mutations are preserved throughout** and re-pushed after the resync; their `base_version`s are compared against fresh server state and conflicts surfaced before submission. Pending edits are never silently discarded, deleted rows are never resurrected (`400 INVALID_SYNC_CURSOR` follows the same recovery path as `410`).
  - `src/shared/services/outboxQueue.ts`:
    - IndexedDB storage for offline mutations (e.g. created highlight, updated setting, deleted conversation).
    - Capped at 500 items with a **refuse-to-queue policy (`FR-SYN-02`)**: when the outbox is full, **new mutations are rejected at enqueue time** — the client blocks further mutations with a strong warning banner (*"Offline storage is full. Reconnect to sync before continuing — new changes cannot be saved offline."*). **No FIFO silent drop**: evicting queued user work quietly is prohibited; the user keeps full control of what to keep.
    - Auto-flushes upon network online event in batches of 100.
  - `src/shared/components/ConflictResolverModal.tsx`:
    - Intercepts `409 SYNC_CONFLICT` containing `server_record` and `client_version`.
    - Renders side-by-side visual diff modal allowing user to choose:
      - *"Keep Local Changes"* (forces override with bumped version).
      - *"Accept Cloud Version"* (overwrites local copy).
    - **Tombstone-aware resolution**: when `server_record.is_deleted: true` (an `update` was pushed against a row deleted elsewhere), the modal offers *"Discard local changes"* (recommended default) / *"Recreate on server"* — it never silently resurrects the deleted row; a `create` pushed with an already-existing ID resolves the same way.
- **Scenarios & Edge Cases**:
  - *Long Offline Flight*: User highlights 30 articles and edits notes while on an airplane. Upon landing and reconnecting, outbox flushes all 30 operations in sequential order to the backend without data loss.
  - *Simultaneous Edit on Laptop & Desktop*: User updates accessibility profile on Laptop while changing it on Desktop. Backend returns 409 Conflict. Conflict modal appears, visually highlighting differing properties and prompting user decision.
  - *Outbox Full While Offline (Refuse-to-Queue)*: User keeps working offline past the 500-item cap. Mutation #501 is **rejected at enqueue** — the UI blocks new highlight/setting mutations with a strong warning and a "pending changes: 500/500" indicator; nothing already queued is dropped (`FR-SYN-02`).
  - *Cursor Expired (30-Day Absence)*: User returns after >30 days; pull returns `410 CURSOR_EXPIRED`. The client transparently full-resyncs (staging rebuild), keeps drafts/tab state/pending outbox intact, then re-pushes pending mutations — resolving any version conflicts the fresh state reveals.
  - *Stale Push Against a Tombstone*: While offline, another device deletes a highlight this device then edits. The push's `update` gets `409` with `server_record.is_deleted: true` → conflict modal defaults to "Discard local changes"; the local highlight is removed without resurrecting it.
  - *Batch Atomicity*: A 100-mutation flush where mutation #37 has a stale `base_version` fails entirely (all-or-nothing). After conflict resolution, the client re-pushes the batch **without** the resolved mutation (which was applied separately), so no mutation is applied twice or lost.
  - *Corrupt Cursor*: A locally corrupted cursor string yields `400 INVALID_SYNC_CURSOR`; the client clears the cursor and performs a full pull (same recovery as `410`) — it never attempts to hand-build or repair a cursor.
  - *Multi-Context Sync Race (Single-Writer)*: Side Panel, Options, and the Web Dashboard tab each run the `syncClient`/outbox. Per **ADR-16**, only the **single-writer leader** flushes: extension contexts coordinate via the **Web Locks API**, web-portal contexts via a **BroadcastChannel** — followers queue locally and never pull/push, eliminating double pulls and duplicate pushes (see `knowledge/known-issues.md` §10.4).
  - *Settings Cloud-vs-Cloud Conflict (per-field diff)*: Two devices change different fields of the settings object offline; the push returns `409 SYNC_CONFLICT`. `ConflictResolverModal` diffs the settings object **field by field** — the user picks *keep mine* / *keep theirs* **per field** (not all-or-nothing on the whole settings blob), then the merged result is re-pushed with a bumped version.
  - *`has_more` Loop Guard*: A misbehaving or mocked backend that keeps returning `has_more: true` with a non-advancing `next_cursor` could loop `pullChanges()` forever. The pull loop enforces a **max-pages safety cap** (e.g. 100 pages per pull); on hitting the cap it stops, surfaces a "sync is taking unusually long" warning, and retains the last valid cursor — it never spins unbounded.
   - *`409 SETTINGS_VERSION_CONFLICT` on direct settings writes* (`PATCH /users/me/settings` — the request carried a stale `version`; BE contract §3 — the dedicated code is **Live since BE-32**; sync push version conflicts on the same path keep `409 SYNC_CONFLICT`, so the writer matches either code): the settings writer does **not** silently overwrite and never loops re-PUTs with the stale version — it refetches `GET /users/me/settings` for the authoritative version, notifies the user (*"Your settings were changed on another device."*), and **re-applies the failed change on top of the fresh version** (user re-confirms).
  - *Sync Pull Does Not Clobber Active Input*: The user is typing in the composer or editing a highlight note when a pull applies an incoming update to the same field. Applied pulls **never overwrite an input with focus / a dirty draft**: incoming values for fields under active edit are deferred and applied only after **blur/submit** (dirty-state check per field), so the user's in-progress text is never yanked away mid-keystroke.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Seamless multi-device reading experience—notes taken on office desktop appear instantly on home laptop, and users are never surprised by silently discarded offline work.
  - 🛠️ **TechLead Lens**: Treating the cursor as fully opaque isolates the client from backend cursor-format evolution; atomic batch semantics keep client retry logic simple (resolve → re-push).
  - 🚀 **DevOps Lens**: Chunked syncing (batches of 100) prevents API gateway timeouts and DB connection spikes; staging-cache rebuild happens only on explicit 410/400 recovery, not routinely.
  - 🏛️ **Software Architecture Lens**: Concrete realization of `ADR-07` and `ADR-13`, ensuring offline-first resilience with zero silent data overwrites or silent drops (`FR-SYN-02`).
- **Acceptance Criteria**:
  - Offline operations queue reliably in IndexedDB and flush automatically when back online.
  - Pull sync accurately applies remote changes and tombstones; the cursor is stored/echoed opaquely (never parsed or constructed client-side).
  - `409 Conflict` pauses sync queue and displays side-by-side diff resolution dialog; batch failures re-push only the remaining mutations after resolution.
  - `410 CURSOR_EXPIRED` triggers a full resync that preserves pending outbox work and never discards or resurrects records silently.
  - A full outbox blocks new mutations with a strong warning (refuse-to-queue) — no FIFO drop of queued user work.
  - Selected resolution writes cleanly to server without subsequent errors.
  - `ConflictResolverModal` implements a **focus trap** (focus enters the diff view on open, cycles within it, `Esc` defers the conflict without choosing — resolution stays pending, nothing is silently overwritten).
- **Verification / Screenshot**:
  - Test: `pnpm run test src/shared/services/__tests__/syncClient.test.ts`
  - Screenshot: Side-by-side Conflict Resolver Modal displaying local vs cloud differences with "Keep Local" / "Accept Cloud" buttons.

---

### [FE-19] In-Page Web Highlights Manager & Dynamic SPA Re-Hydration
- **Task ID & Feature Reference**: `TASK-FE-203b` | Feature I (`FR-HIS-01~06`, `BR-18~21`)
- **Dependencies**: FE-06 (blocker), FE-18 (conflict-resolution flow for optimistic-update `409 SYNC_CONFLICT`) | `POST /reading/highlights`, `PATCH /reading/highlights/{id}`, `DELETE /reading/highlights/{id}` (required)
- **Description**: Build the in-page text highlighting and annotation system. Enables users to highlight webpage passages with custom colors (yellow, green, blue, pink) and attach personal notes. Features dynamic re-hydration via container `MutationObserver` to re-apply saved highlights on client-rendered SPA routes, and supports visual de-highlighting upon deletion.
- **Plan & Codebase**:
  - **Creation trigger — bubble "Highlight" action (5th selection-bubble chip, with FE-07)**: the in-page selection bubble (FE-07) offers a fifth chip *"Highlight"*. Choosing it calls `POST /reading/highlights` with the selection (`{ page_url, highlighted_text, color? }`); on `201 Created` the `<mark>` is applied and the **popover attaches to the new `<mark>`** for immediate color/note editing. Error handling: the BE contract defines **no `409` for creation** — only `422 VALIDATION_ERROR` (per-page 200 limit with `field="page_url"`, or malformed fields — **Live since BE-26**) → toast (*"Highlight could not be saved."* + reason), no `<mark>` left behind; **offline → the creation is NOT queued in the outbox** (an explicit user action that must be server-confirmed, `ADR-07`) and a toast states the highlight could not be created offline; failure never leaves a phantom highlight.
  - `src/extension/content/HighlightManager.ts`:
    - Wraps selected text ranges in custom `<mark class="readhead-highlight" data-highlight-id="...">` tags.
    - Stores text offset anchors (`startContainer`, `startOffset`, `endContainer`, `endOffset`, text snippet hash) for reliable re-attachment.
  - `src/extension/content/HighlightPopover.tsx`: Popover attached to `<mark>` showing color picker, attached note, and delete button. **Edit flow**: changing the note/color calls `PATCH /reading/highlights/{id}` (`{ user_note?, color? }`) with an **optimistic update** (instant visual change, reconciled with the server response; `version` bumps and a sync update event reaches other devices). A `409 SYNC_CONFLICT` opens the standard conflict-resolution modal (FE-18) and re-renders the popover from the accepted version.
  - `src/extension/content/__tests__/HighlightManager.test.ts`: anchor offset + context-hash matching, overlap split/merge, re-hydration on DOM mutations, and tombstone/local removal on `404 HIGHLIGHT_NOT_FOUND`.
  - Dynamic Re-Hydration Observer: Observes page DOM mutations with a 300ms debounce. When an SPA re-renders or navigates, searches for anchor text snippets and re-injects highlight markers dynamically without requiring a page reload.
  - Visual Deletion & Tombstone: Clicking delete removes `<mark>` tag, restores pristine text node, and dispatches soft-delete to `DELETE /api/v1/reading/highlights/{id}`.
- **Scenarios & Edge Cases**:
  - *Dynamic DOM Shifts (Ads / Lazy Loading)*: Late-loading images or dynamic banners shift text coordinates; anchor matching combines character offsets with surrounding context string hashing to guarantee accurate placement.
  - *Overlapping Highlights*: Attempting to highlight text that already contains a highlight splits and merges boundary tags gracefully without malforming the HTML tree. Overlapping edits (recolor/note on a merged segment) PATCH each affected highlight ID; boundaries are recomputed from the server-returned `version`s to stay consistent across devices.
  - *Stale Anchor ("highlight no longer on page")*: When re-hydration cannot find the anchor text (article updated, SPA removed the passage), the highlight is **not force-applied**: it stays in the highlights list with a muted **"highlight no longer on page"** state (edit note/color and delete remain available; no visual marker is injected).
  - *Per-Page Limit 200*: Each page supports at most 200 highlights (`POST /reading/highlights` → `422 VALIDATION_ERROR` beyond the limit). The popover shows a remaining-count warning as the user approaches the cap and blocks creation with a clear "Highlight limit reached (200 per page)" message at the limit.
  - *Privacy Mode Label*: While Privacy Mode is ON the popover shows a small "Privacy Mode" tag (explicit highlights still persist — only automatic history logging is suppressed).
  - *Highlight Deleted Elsewhere (`404 HIGHLIGHT_NOT_FOUND`)*: An edit/delete arriving after the highlight was tombstoned on another device removes the local `<mark>` and list entry immediately — never a stuck popover.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Transforms transient web reading into a persistent, personalized study workspace.
  - 🛠️ **TechLead Lens**: Context hashing fallback ensures highlights re-attach even if host page minorly alters surrounding whitespace.
  - 🚀 **DevOps Lens**: Highlights sync seamlessly through standard `/reading/highlights` REST endpoints and sync outbox.
  - 🏛️ **Software Architecture Lens**: Integrates with Feature J sync engine; deletions generate local tombstones ensuring highlights deleted on mobile vanish from desktop.
- **Acceptance Criteria**:
  - Selecting text and choosing a color applies highlight styling immediately; choosing the bubble's *"Highlight"* chip creates the highlight via `POST /reading/highlights`, attaches the popover to the new `<mark>`, and handles 409/422/offline failures with a toast and no phantom marker.
  - Refreshing or returning to the page re-hydrates highlights in their correct visual positions.
  - Clicking a highlight reveals the note popover.
  - Editing a note/color PATCHes optimistically and survives a 409 via the conflict modal; a lost anchor shows the "highlight no longer on page" state; the 200-per-page limit warns and blocks; deleting a highlight cleanly un-wraps the `<mark>` element without altering text content.
- **Verification / Screenshot**:
  - Test: Create highlights across multiple paragraphs, navigate away and back, verify presence.
  - Automated test: `pnpm run test src/extension/content/__tests__/HighlightManager.test.ts` (on-page visual re-hydration remains manual).
  - Screenshot: Webpage showing highlighted text passages in multiple colors with an active note popover.

---

### [FE-27] Conversation History Viewer, Tab Bind/Rebind & Bulk Wipe
- **Delivery note (2026-12-09)**: hoàn tất toàn bộ UI còn thiếu; bind/rebind và tombstone-sync đã có từ FE-35/FE-18, lượt này xây **drawer + thread + bulk wipe** và nối vào `conversationBindService` (mọi outcome đã map đúng spec: busy→modal, mismatch→"Start new conversation" toast, degraded→retry banner, 404→cleanup). Ghi nhận giải thích spec: **404 mid-chat** = khi hội thoại active bị xóa (local delete từ drawer hoặc tombstone phát hiện qua 404 ở thread) → dừng stream + clear feed + toast + welcome view khôi phục (composer tự mở khóa vì session bắt đầu hội thoại mới được); partial text đã stream nằm trong feed mới dưới dạng read-only lịch sử. Bulk wipe entry thứ hai theo §3.3.3 (Options→Account) đã biến mất cùng Options page — surface thay thế là Web Portal (FE-38); extension giữ đúng 1 entry như note spec v2.
- **Task ID & Feature Reference**: `TASK-FE-308` | Feature I (`FR-HIS-01~10`, `FR-HIS-04`, `FR-HIS-10`), Feature E (`FR-AI-01~08`), Feature J (`FR-SYN-02`, `FR-SYN-08`)
- **Dependencies**: FE-11 (blocker) | `GET /conversations`, `GET /conversations/{id}/messages`, `PATCH /conversations/{id}`, `DELETE /conversations/{id}`, `DELETE /conversations`, `POST /ai/conversations/{id}/bind` (required)
- **Description**: Build the Side Panel conversation history experience: a paginated history viewer (list + message load-more), explicit **bind/rebind** of a tab's reading session to an existing conversation (`POST /ai/conversations/{id}/bind`), mid-chat deletion handling (`404 CONVERSATION_NOT_FOUND`), tombstone application via sync, and the **real bulk wipe** ("Delete all conversations") with scope-stated confirmation and backup disclosure (`FR-HIS-10`). There is no pin action anywhere in the header (removed from spec).
- **Plan & Codebase**:
  - `src/extension/sidepanel/components/ConversationHistoryDrawer.tsx`: History list fed by `GET /conversations` (`ConversationSummary`: `id`, `title`, `page_url`, `created_at`, `updated_at`, `message_count`; search param, soft-deleted rows never appear). Each row exposes a **context menu with Rename conversation**: inline edit of the title → `PATCH /conversations/{id}` (`{ title }`, contract §2.6).
  - `src/extension/sidepanel/components/ConversationThread.tsx`: Message timeline with **load-more / infinite scroll** from `GET /conversations/{id}/messages` (`page`/`page_size=50`, `order=asc`; TanStack Query `keepPreviousData` for older-page fetches on scroll-up).
  - `src/shared/services/conversationBindService.ts`: Wraps `POST /ai/conversations/{id}/bind` (`{ reading_session_id, page_url }`) and maps `409 CONVERSATION_BUSY` / `400 TAB_CONTEXT_MISMATCH` / `503 SERVICE_DEGRADED` to the UI states in `ui/extension-surfaces.md` §3.1.
  - `src/shared/stores/useTabContextStore.ts`: Tracks whether the active tab holds a valid conversation binding; a **lost `sessionStorage` binding** (panel restart, browser relaunch, crashed tab) triggers the rebind flow the next time the user opens that conversation.
  - `src/extension/sidepanel/components/BulkWipeDialog.tsx`: "Delete all conversations" confirm dialog — scope line (*"This permanently deletes all conversations across all your devices. Reading history is not affected."*), backup disclosure (*"Deleted data may persist in encrypted backups for a limited retention period."* — `FR-HIS-10`), destructive styling. Calls `DELETE /conversations` and reports `{ deleted_count, skipped_streaming }`. **Entry points (exactly two)**: the **Side Panel history drawer overflow menu** and **Options → Account** (see `ui/extension-surfaces.md` §3.3.3).
  - Tombstone application: `/sync/pull` rows with `is_deleted: true` remove list entries and the active thread (if affected).
- **Scenarios & Edge Cases**:
  - *Rebind After `sessionStorage` Loss*: User chats on Tab A, closes Chrome, reopens — the binding is gone. Opening the conversation from history triggers the bind call with a fresh `reading_session_id`; on success the thread loads with its full history. **Sync never auto-attaches conversations to tabs** (`FR-SYN-08`) — binding is always explicit.
  - *`409 CONVERSATION_BUSY`*: The conversation is streaming in another tab → modal *"This conversation is currently streaming in another tab."* with no auto-retry (see `api/sse-streaming.md` §2).
  - *`409 CONVERSATION_BUSY` on Delete*: deleting a conversation that is **currently streaming** (`DELETE /conversations/{id}` → `409 CONVERSATION_BUSY`) surfaces the busy toast/modal — *"This conversation is streaming right now. Wait for the response to finish (or stop it) before deleting."* — keeps the row in the list, and never deletes mid-stream; the user can re-trigger the delete manually once the stream ends (see `ui/extension-surfaces.md` §3.3.1).
  - *`400 TAB_CONTEXT_MISMATCH`*: The conversation belongs to a different `page_url` → notice with a **"Start new conversation"** action; binding is never forced.
  - *`404 CONVERSATION_NOT_FOUND` Mid-Chat*: The active conversation is deleted (locally, or synced from another device) while the user is chatting → toast *"This conversation was deleted."*, **input locked**, thread removed from the list, welcome view restored; partial streamed text stays read-only.
  - *Rename Conversation*: Context menu on a history row → inline title edit → `PATCH /conversations/{id}`. An empty title or >255 characters is caught client-side (or returns `422 VALIDATION_ERROR`) and shown **inline at the edit field**; on success the response's bumped `version` is written to the local cache and the sync **update** event propagates the new title to other devices via `/sync/pull` (endpoints contract §2.6). If the conversation was tombstoned by another device (`404 CONVERSATION_NOT_FOUND`), the drawer **refreshes the list** and the row disappears — no dead edit field.
  - *Load-More on Old Conversations*: Reopening a 200-message conversation fetches 50 messages initially; scrolling up loads older pages with a skeleton — never a full-history download.
  - *Tombstone Sync*: A conversation deleted on the desktop disappears from the laptop's history list on the next `/sync/pull`; if it was open on the laptop, the 404 mid-chat handling applies.
  - *Bulk Wipe With Streaming Conversations*: `DELETE /conversations` returns `skipped_streaming > 0` when some conversations were still streaming → follow-up notice: *"{n} conversation(s) were still streaming and were not deleted."*
  - *Bulk Wipe Confirmation*: The dialog states its exact scope (conversations only; reading history has its own separate button in the Web Dashboard Privacy Center) and requires one explicit destructive confirm — no hidden second action.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Delivers `FR-HIS-01~04` (review & delete chat history across sessions) and the honest `FR-HIS-10` wipe with disclosure, restoring user trust in data control.
  - 🛠️ **TechLead Lens**: Binding state is derived from a single service wrapping one endpoint; pagination and tombstone application reuse the shared TanStack Query caches, so list/thread/panel never diverge.
  - 🚀 **DevOps Lens**: Paginated message loading avoids full-history payloads; the bulk delete is a single batched backend call instead of N per-item deletes.
  - 🏛️ **Software Architecture Lens**: Enforces `ADR-12` (tab isolation) through explicit binds — a conversation is never implicitly attached to a tab by sync (`FR-SYN-08`), preserving the per-tab context boundary.
- **Acceptance Criteria**:
  - Selecting a past conversation from the viewer binds the tab (200 OK) and loads the thread with paginated load-more.
  - `409 CONVERSATION_BUSY` opens the busy modal; `400 TAB_CONTEXT_MISMATCH` offers a new conversation; `503 SERVICE_DEGRADED` shows a retryable banner.
  - Deleting the active conversation mid-chat locks the input, removes the thread, and shows the deletion toast; deleting a **streaming** conversation (`409 CONVERSATION_BUSY`) shows the busy toast/modal and leaves the conversation intact until the stream ends.
  - A lost `sessionStorage` binding re-binds transparently on the next open; sync tombstones remove threads/list rows immediately.
  - Bulk wipe shows the scope + backup-disclosure confirm dialog and reports deleted/skipped counts; no pin action exists in the header.
  - Row context-menu Rename edits the title inline via `PATCH /conversations/{id}`: empty / >255-char titles show an inline error (422 path); `404 CONVERSATION_NOT_FOUND` (tombstoned elsewhere) refreshes the list; success bumps `version` and syncs the new title to other devices.
  - `BulkWipeDialog` implements a **focus trap** (focus enters the dialog on open, `Tab` cycles inside, `Esc` cancels and returns focus to the overflow-menu trigger) — destructive confirmations are never keyboard-trappable dead ends.
- **Verification / Screenshot**:
  - Test: `pnpm run test src/extension/sidepanel/__tests__/ConversationHistoryDrawer.test.ts` (list rendering, bind error mapping, 404 handling).
  - Screenshot: Side Panel history drawer over an open thread (load-more in progress) and the bulk-wipe confirm dialog with the backup disclosure line.

---

## Phase 5: Web Management Portal (User Dashboard, Admin Telemetry & Documentation)

### [FE-20] Web Portal Application Scaffolding & User Reading Analytics Dashboard
- **Task ID & Feature Reference**: `TASK-FE-401`, `TASK-FE-402` | Feature I (`FR-HIS-01~10`), Feature A (verify/reset flows), Feature K, `ADR-01`
- **Dependencies**: FE-03 (blocker) | auth endpoints, `GET/PATCH /users/me`, `PATCH /users/me/password`, `GET /users/me/export`, `GET /users/me/usage`, `GET /users/me/reading-insights`, `PATCH /users/me/settings`, `GET /reading/history` (with `from`/`to`/`domain` query-param filters — **Live since BE-28**, dependency), `GET /reading/history/stats`, `GET /reading/highlights`, `PATCH /reading/highlights/{id}`, `DELETE /reading/highlights/{id}`, `GET /quiz`, `GET /quiz/stats`, `DELETE /reading/history`, `DELETE /conversations`, `DELETE /users/me` (required)
- **Description**: Scaffolding the standalone Web Management Portal application using React Router DOM (`/login`, `/register`, `/dashboard/*`, plus public `/verify-email`, `/forgot-password`, `/reset-password`). Build the comprehensive User Dashboard providing searchable reading history, domain filtering, reading time analytics, note/chat transcript export (Markdown, PDF, JSON), personal BYOK key vault, email change & verified-status management, and GDPR data purge triggers.
- **Plan & Codebase**:
  - `src/web/router.tsx`: React Router configuration with protected route guards (`RequireAuth`, `RequireAdmin`) and public auth-flow routes.
  - **`RequireAdmin` guard** (`src/web/guards/RequireAdmin.tsx`): protects every `/admin/*` route.
    - Reads `role` from `useAuthStore` — the role is sourced exclusively from `GET /users/me` (populated at login/refresh/boot into `authStore.user.role`); the guard never trusts the URL or localStorage flags.
    - Non-admin (`role !== "admin"`) → redirect to `/dashboard` with an access-denied toast (same behavior as a `403 FORBIDDEN_RESOURCE` from any admin call).
    - **Role revoked mid-session**: an admin tab can stay open for hours while the role is revoked elsewhere (CLI-only role management). The guard alone cannot detect this — the first admin API call that returns `403 FORBIDDEN_RESOURCE` is treated as the revocation signal: purge admin state (`authStore.user.role → "user"`, clear cached admin queries), redirect to `/dashboard`, toast *"Your admin access was revoked"*. Until such a `403` arrives, cached admin views may still render from cache; no background role polling is performed in the MVP.
  - `src/web/pages/auth/VerifyEmailPage.tsx`: Public `/verify-email` — reads `?token=`, calls `POST /auth/verify-email`; states: verifying → success (redirect `/login`) → expired/invalid (`400 VERIFICATION_TOKEN_EXPIRED` / `VERIFICATION_TOKEN_INVALID`) with a resend-verification link (3/hour).
  - `src/web/pages/auth/ForgotPasswordPage.tsx` & `ResetPasswordPage.tsx`: Public `/forgot-password` (always-neutral confirmation copy) and `/reset-password` (`400 RESET_TOKEN_EXPIRED` / `RESET_TOKEN_INVALID` → "link expired" state; success explains all devices were signed out, redirect to `/login`).
  - `src/web/pages/dashboard/OverviewPage.tsx`: High-level metrics with **explicit data-source mapping** (each card has exactly one owning endpoint — nothing is derived client-side from paginated lists):
    | Metric | Source |
    |---|---|
    | AI usage chart | `GET /users/me/usage?period=day\|month` — shape `{period, items: [{date, provider, model, request_count, input_tokens, output_tokens}]}`; the chart groups `items` by date and provider (stacked per provider, day/month toggle, "No usage data" empty state when `items` is empty) |
    | Quiz progress chart | `GET /quiz/stats?from&to` |
    | Quiz history table | `GET /quiz` (score or *"Not taken"* for `is_submitted: false`; old quizzes never retryable) |
    | Articles / week, total reading time, top domains, recent documents | `GET /reading/history/stats?from&to` (`articles_count`, `total_reading_time_seconds`, `top_domains: [{domain, visits, reading_time_seconds}]`, `recent: [...]`) |
    | Quiz accuracy | `GET /quiz/stats` (`overall.avg_score`) |
  - `src/web/pages/dashboard/__tests__/OverviewPage.test.ts`: metric→endpoint data-source mapping (usage chart, quiz stats, reading-history stats, Domain Insights states) and empty/consent/privacy-mode rendering.
  - **Domain Insights card** (Overview, below the metric cards): fed by `GET /users/me/reading-insights?from&to`. Lists only domains with `difficulty_signal != "none"` showing the difficulty label (`low`/`medium`/`high`), `avg_quiz_score`/`quiz_trend`, and `assist_request_rate`; always captioned with the disclaimer *"Suggestions are based on reading behavior and may be inaccurate"* (`FR-PRV-06`). States:
    - *No data / insufficient sample*: domains with `has_sufficient_data: false` or `difficulty_signal: "none"` are excluded from the list; an empty card renders **"Not enough data yet"**.
    - *Consent OFF* (`personalization_consent: false`): **the card still renders its data** — consent gates only *proactive insight generation* (BE §5.3), never viewing. The card additionally shows the note *"Enable Personalization in Settings to get tailored insights"* with a link to the consent section (§3.3).
    - *Privacy Mode ON*: the card shows the note *"New data is not being recorded while Privacy Mode is on"* (existing insights still render).
    - *Dismiss*: closing the card suppresses it for **24 hours** (persisted locally), after which it reappears.
  - `src/web/pages/dashboard/HistoryPage.tsx`: Searchable reading history table with date picker, domain chips, and dwell time. `HistoryItem` fields mirror BE §7.5 (`id`, `page_url`, `page_title`, `reading_time_seconds`, **`visited_at`** — the visit timestamp, **not** `created_at`, per `api/backend-contract.md` §2.6).
    - **Filters are query params, not client-side post-filtering**: the Date and Domain filters are sent as query params `from`/`to`/`domain` on `GET /reading/history` (**Live since BE-28**). All `from`/`to` values are **UTC** (matching BE §7.10 convention used by `/quiz` and stats endpoints); submitting `from > to` is a client-side validation error first, and a server round-trip would return `422 VALIDATION_ERROR`.
  - Charting: all dashboard charts (usage split, quiz progress) use **Recharts** — same library as FE-21's admin telemetry, so shared theming/utilities live in `src/web/charts/`.
  - **Timezone convention**: every date-range input across dashboard cards and filters (`from`/`to` on usage, quiz stats, reading stats, history) is interpreted and transmitted as **UTC** (`§7.10`), never the browser-local day boundary.
  - `src/web/pages/GoodbyePage.tsx`: **Public `/goodbye` route** (spec `ui/web-dashboard.md` §2) — the post-account-deletion farewell screen is **built in this task**, not just redirected to: neutral farewell copy, the backup-disclosure reminder line, no links into any authenticated surface, and a fresh sign-in CTA that leads to `/login` (never back to the dashboard).
  - `src/web/pages/dashboard/AccountSettings.tsx`: **Change email** form requiring `current_password` and sending the **`email`** field (`PATCH /users/me` — no `new_email` field exists); on success shows the verify-pending notice **with the USR-03 grace copy** — the session continues on the old email until the new address is verified (never log the user out on email change; the link confirmed last wins, an earlier pending link becomes inert). Errors: `401 INVALID_CREDENTIALS` inline under the current-password field (form preserved); duplicate email returns **`409 EMAIL_ALREADY_EXISTS`** → inline error under the email field (suggest sign-in / forgot-password). **Change password** form (`ChangePassword` component) calling `PATCH /users/me/password` (`{ current_password, new_password }`, **Live since BE-29**): states per `technical/auth-flow.md` §3.4 — inline `401 INVALID_CREDENTIALS`, `400 NO_PASSWORD_SET` (OAuth-only → guide to reset-link flow), `422 VALIDATION_ERROR` (8–72 bytes), success revokes **all other sessions** (user stays logged in on this device; notice explains other devices were signed out). **Verified status badge** ("Verified"/"Unverified") with inline resend action (3/hour rate limit).
  - `src/web/pages/dashboard/HighlightsPage.tsx`: **Saved Highlights** page (`/dashboard/highlights`, spec `ui/web-dashboard.md` §3.2.1) — list from `GET /reading/highlights` (paginated), jump-to-source via `page_url`, inline note/color edit via `PATCH /reading/highlights/{id}` (optimistic; `409 SYNC_CONFLICT` → FE-18 conflict flow), per-row delete via `DELETE /reading/highlights/{id}`, illustrated empty state, and the muted **"no longer on page"** state for stale anchors.
  - `src/web/pages/dashboard/ExportModal.tsx`: **Two distinct export kinds, never conflated**:
    - **Export notes** (`.md`, `.json`, printable styled PDF): **client-side assembly** from the list endpoints (`GET /reading/highlights`, `GET /conversations/{id}/messages`, `GET /reading/history`) — no dedicated server export; large exports are assembled in a web worker via `Blob` URL.
    - **Export All Personal Data (GDPR)**: `GET /users/me/export` — the backend returns the full JSON bundle with `Content-Disposition: attachment`, which the FE downloads directly. **Rate limited to 5 requests/minute**: on `429` the button disables with a countdown. The modal labels both actions unambiguously so users know which is which.
  - `src/web/pages/dashboard/PrivacyCenterPage.tsx`: GDPR management: "Clear All Browsing Logs" (`DELETE /reading/history`), **"Delete All Conversations"** (`DELETE /conversations` — bulk wipe with scope statement + backup disclosure, see below) and "Delete My Account" (`DELETE /users/me`) with modal confirmation. History and conversation wipes use a single explicit destructive-confirm dialog (no password — the backend accepts none on those endpoints). **Delete My Account additionally collects the account password for password accounts** (payload `{confirmation: "DELETE_ACCOUNT", password}`; OAuth-only accounts omit `password` and only type the confirmation): a wrong password returns `401 INVALID_CREDENTIALS` (field `password`) and renders an **inline error under the password field** — same pattern as the change-email error (form preserved, no modal reset). Every delete modal includes the backup disclosure: *"Deleted data may persist in encrypted backups for a limited retention period."* (`FR-HIS-10`). On account-deletion success the portal purges all local state and redirects to the public **`/goodbye`** route.
  - **Personalization Consent section** (Privacy Center): opt-in toggle card with the canonical purpose text (reading history + AI interactions used to adapt explanation level/detail and improve proactive suggestions), default unchecked. **Revoking consent prompts *"Delete personalization-related data?"*** with deep links to `DELETE /reading/history` and highlight deletion — the prompt never deletes anything by itself. When Privacy Mode is ON and consent is ON, display the note *"Privacy Mode is on — new reading data won't be recorded"* (previously recorded data still applies).
  - **Language selectors** (Settings view): **UI Language** (`vi`/`en`) and **Translation Language** (single-select from `vi`, `en`, `ja`, `zh`, `ko`, `fr`, `de`, `es`) mirroring the Options tab; both write via `PATCH /users/me/settings` and handle `400 UNSUPPORTED_LANGUAGE`.
- **Scenarios & Edge Cases**:
  - *Exporting Huge History*: User with 1,000+ reading sessions exports to Markdown; data is streamed and assembled in a web worker using `Blob` URL to prevent browser tab freeze.
  - *Export While Privacy Mode*: With Privacy Mode ON, new data is not recorded — a GDPR export may return an (almost) empty bundle; the UI shows a notice (*"Your export contains little or no data — Privacy Mode has not been recording new activity."*) instead of a silently tiny file.
  - *Export Quota / Failure*: `429 RATE_LIMIT_EXCEEDED` (5/min on `GET /users/me/export`) disables the export button with a countdown; network failure mid-download shows a retryable error state (no partial file saved).
  - *Domain Insights — No Data*: A fresh account with no quiz/assist data renders the "Not enough data yet" empty state (`has_sufficient_data: false`, `difficulty_signal: "none"` are filtered out of the list).
  - *Domain Insights — Consent OFF / Privacy Mode*: Consent OFF **does not hide insights** — the card still renders its data and shows the *"Enable Personalization in Settings to get tailored insights"* note (consent gates only proactive generation, BE §5.3); Privacy Mode ON adds the "New data is not being recorded" note; dismissing the card suppresses it for 24 hours.
  - *Clear History — No Password*: The clear-history (and bulk wipe) modals require only the explicit confirm button — the backend accepts no password on those endpoints; the dialog states its scope (history only / conversations only) and the backup disclosure line. The **account-deletion** dialog is the exception: password accounts must also enter their password (inline `401 INVALID_CREDENTIALS` on a wrong password).
  - *Expired Verification Link*: User clicks a >24h-old verify link; page shows "Link expired" with a working resend action instead of a dead end.
  - *Open-Redirect Guard*: Post-verify/reset `?redirect=` parameters pointing to external origins are ignored; navigation is restricted to internal routes.
  - *Role Revoked Mid-Session (RequireAdmin)*: An admin leaves `/admin/users` open overnight; an operator revokes the admin role via CLI. On the next interaction the admin API returns `403 FORBIDDEN_RESOURCE`; the FE purges admin state, redirects to `/dashboard` and shows *"Your admin access was revoked"* — the user is never stuck on a half-working admin page and never loops on repeated 403s.
  - *Direct URL Browsing as Regular User*: A `role: "user"` account navigates directly to `/admin/telemetry`; `RequireAdmin` redirects to `/dashboard` with an access-denied toast before any admin API call is made.
  - *Account Deletion*: User confirms account deletion (typing the confirmation + account password for password accounts, `401 INVALID_CREDENTIALS` inline on a wrong password); on success the frontend purges all local storage tokens, terminates the session, and redirects to the public **`/goodbye`** route (neutral farewell screen, no links into authenticated surfaces).
  - *Offline Dashboard*: With no network, cached TanStack Query data still renders and the offline banner is shown (`useSyncStatusStore.isOnline === false`); mutating actions — deletes (history/conversations/account), exports, email change, settings writes — are **disabled** while offline (they are fire-and-forget or destructive; nothing is queued, per `ADR-07`).
  - *Inverted Date Range*: A filter with `from > to` fails client-side validation (inline error, no request). If one slips through to the server, `422 VALIDATION_ERROR` renders the field-level message and resets the date picker — the table shows no misleading empty state.
  - *Session Restore on Reload*: access tokens are in-memory only — on first paint of a protected route the portal renders a splash/loading screen while the silent boot (refresh → `GET /users/me`) runs, then renders the view or redirects to `/login`; protected routes never flash the login form mid-restore (see `ui/web-dashboard.md` §6).
  - *OAuth Popup Blocked*: when `window.open` returns `null` (popup blocker), the sign-in view shows the neutral "popup was blocked" notice with a same-tab fallback link — never a dead button (`ui/web-dashboard.md` §2).
  - *Reading History Empty State*: zero results — fresh account or after any filter combination — render the "Nothing here yet" empty card with a Clear-filters action when filters are active; a page beyond `total_pages` (empty `items`, 200 OK) renders the same state (`ui/web-dashboard.md` §3.2).
  - *Wrong Password on Email Change (`401 INVALID_CREDENTIALS`)*: inline error under the current-password field, form values preserved, no modal and no reset — the user corrects and resubmits (`ui/web-dashboard.md` §3.3).
  - *Admin Suspended Mid-Session (`401 USER_SUSPENDED`)*: an admin (or any user) suspended by another admin while their tab is open gets the shared session-terminated path on the next call — no silent refresh, purge tokens + cached state, "Your account has been suspended." notice, redirect to `/login` (`ui/web-dashboard.md` §6).
  - *bfcache Restore (`pageshow` re-check, web-dashboard §6)*: the browser may restore the portal from back/forward cache with stale in-memory tokens (access token expired while bfcached). The app registers a `pageshow` listener checking `event.persisted` (plus `window.onpageshow` on Safari): on a bfcache restore it re-runs the auth boot check (token validity → silent refresh or purge + `/login` redirect) before interactive data is used — a stale dashboard is never shown as if authenticated.
  - *Catch-All Unmapped Error Banner*: any API error envelope whose `code` has no entry in the FE mapping table (future BE codes) renders the shared **ErrorBanner** (FE-02) with the generic *"Something went wrong. Please try again."* + the raw `code` in a secondary line, and reports it through FE-31 telemetry — never a blank screen, never a raw JSON dump (`ui/web-dashboard.md` §6).
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Provides users a spacious desktop environment for deep reflection, research synthesis, and data ownership rights.
  - 🛠️ **TechLead Lens**: TanStack Query table pagination (`useQuery` with `keepPreviousData: true`) ensures smooth navigation without flicker.
  - 🚀 **DevOps Lens**: Static SPA deploys effortlessly to Netlify, Vercel, or AWS S3 + CloudFront with standard single-page redirect rules.
  - 🏛️ **Software Architecture Lens**: Reuses 100% of API services and types from `src/shared/`, verifying `ADR-01` dual-delivery architecture.
- **Acceptance Criteria**:
  - Protected routes redirect unauthenticated users to `/login`.
  - `/admin/*` routes are wrapped by `RequireAdmin`: `role` comes from `authStore` (sourced from `GET /users/me`), non-admins are redirected to `/dashboard`, and a first `403 FORBIDDEN_RESOURCE` mid-session purges admin state + redirects with the "Your admin access was revoked" toast.
  - `/verify-email`, `/forgot-password`, and `/reset-password` are publicly reachable and handle all token error states with resend/recovery links.
  - History table filters accurately by search keywords, date ranges, and domains.
  - Overview renders articles/week, reading time, quiz accuracy, favorite domains, the per-provider usage chart, the quiz progress chart backed by `GET /quiz/stats`, and the **Domain Insights card** with its consent/privacy/empty states.
  - The Domain Insights card carries the "may be inaccurate" disclaimer, dismisses for 24 hours, and **still renders its data with the "Enable Personalization…" note when consent is OFF** (consent gates only proactive generation, BE §5.3).
  - Quiz history lists unsubmitted quizzes as "Not taken" with no retry action.
  - Export modal clearly separates "Export notes (client-side MD/PDF/JSON)" from "Export All Personal Data" (`GET /users/me/export`, 5/min rate limit); history/conversation deletes confirm without a password and include the backup disclosure; **account deletion requires the password challenge for password accounts** (inline `401` handling, contract §2.2).
  - Personalization consent toggle defaults to unchecked; revoking shows the "Delete personalization-related data?" prompt with history/highlights links only.
  - Language selectors write `ui_language`/`target_language` and surface `400 UNSUPPORTED_LANGUAGE` gracefully.
  - Changing the email requires the current password and flips the account to "Unverified" with a resend notice; a duplicate email surfaces `409 EMAIL_ALREADY_EXISTS` inline (never a generic 400).
  - The Change Password form performs `PATCH /users/me/password` with inline `401 INVALID_CREDENTIALS` / `400 NO_PASSWORD_SET` (reset-link guidance) / `422` handling, and on success keeps the current device signed in while explaining other devices were signed out.
  - The Saved Highlights page lists highlights with jump-to-source, optimistic note/color edit via PATCH, per-row delete, an illustrated empty state, and the "no longer on page" muted state for stale anchors.
  - Export generates valid Markdown and JSON files downloaded to user machine.
  - Account deletion requires the password challenge (password accounts) and, on success, completely invalidates the session, removes user data, and lands on `/goodbye`.
  - Offline: cached dashboard data renders under an offline banner and mutating actions (deletes, export, email change) are disabled — nothing destructive or non-queueable fires while offline.
- **Verification / Screenshot**:
  - Command: `pnpm run dev:web` and browse to `http://localhost:5173/dashboard`.
  - Automated test: `pnpm run test src/web/pages/dashboard/__tests__/OverviewPage.test.ts` (visual layout remains manual).
  - Screenshot: User dashboard rendering reading analytics cards, history table, and export buttons.

---

### [FE-21] Admin Portal Telemetry, User Moderation & Quality Feedback Review
- **Task ID & Feature Reference**: `TASK-FE-403` | Feature L (`FR-OPS-01~05`), `ADR-01`
- **Dependencies**: FE-03, FE-20 (blockers) | `GET /admin/telemetry`, `GET /admin/users`, `PATCH /admin/users/{id}/status`, `POST /admin/users/{id}/send-reset-link`, `GET /admin/feedback` (required)
- **Description**: Build the Admin Management Portal (`/admin/*`) restricted strictly to users with the `admin` role (guarded by `RequireAdmin`, FE-20). Features real-time system telemetry charts (AI request volume, provider distribution pie chart, error rates with per-cause breakdown), user account moderation (server-side search, view, toggle status: Active/Suspended/Banned), and user feedback inspection. **Role is display-only** — role management is CLI-only on the backend (BE ADR-019); the FE never renders a role-change control.
- **Plan & Codebase**:
  - `src/web/pages/admin/TelemetryDashboard.tsx`:
    - Telemetry metrics over selectable timeframe (`24h`, `7d`, `30d`).
    - Upstream AI provider breakdown (Gemini vs OpenAI vs Claude) rendered with Recharts.
    - Error rate tracking: total `error_rate` plus the optional `error_breakdown` buckets — `rate_limit` (429), `unauthorized` (401), `upstream_timeout` (504) — rendered as a per-cause stacked bar. **`error_breakdown` is Live since BE-27** (the FE still treats absence defensively: when missing from the response, render only the total error rate, never fabricated zeros).
    - **`503 SERVICE_DEGRADED` (Redis outage)**: render the *"Telemetry temporarily unavailable — try again"* state — last fetched charts dimmed with a manual retry button; the dashboard never crashes and never auto-refetches in a loop (see `ui/web-dashboard.md` §4.1).
    - **Strict Privacy Guarantee**: Displays numerical counters and aggregated stats only; zero plaintext reading text is accessible to admins.
  - `src/web/pages/admin/UserManagementPage.tsx`:
    - Paginated user table (ID, Email, Full Name, Role — **display-only**, Created Date, Status). **No "Last Active" column** — the backend provides no last-activity data source. **No "revoke active sessions" action** — suspend/ban already revoke the target's sessions immediately server-side.
    - **Search box** wired to the `search` query param of `GET /admin/users` (ILIKE over email/full_name, **Live since BE-27**), debounced 300ms, composing with the status filter and pagination. **Empty state**: a search/filter combination matching no rows renders *"No users match"* — never a blank table.
    - Status toggle dropdown firing `PATCH /api/v1/admin/users/{id}/status`.
    - **Self-row guard (`400 CANNOT_MODIFY_SELF_STATUS`)**: status controls are **disabled on the signed-in admin's own row** — the UI never submits a self-modification.
    - **"Send reset link" action** (`POST /api/v1/admin/users/{id}/send-reset-link`, no body): row button with confirm dialog ("Send a password reset email to {email}?"), neutral success toast (*"If that account exists, a reset link has been sent."*), `429 RATE_LIMIT_EXCEEDED` → per-row cooldown, `404 USER_NOT_FOUND` → toast, `403 FORBIDDEN_RESOURCE` → mid-session role-revocation handling (FE-20).
  - `src/web/pages/admin/FeedbackReviewPage.tsx`:
    - Review table of user ratings (helpful vs unhelpful) and report reasons from the canonical enum (`inaccurate`, `hallucination`, `harmful`, `other`).
    - **Counts, not "% satisfaction"**: the page shows the feedback stream plus **helpful/unhelpful counts tallied over the currently loaded page** of results. There is no "% satisfaction" aggregate and no cross-page satisfaction metric — no BE endpoint provides one (cross-page aggregate requires a future BE telemetry extension — **out of MVP scope**); the page must never fabricate a percentage from paginated rows.
  - `src/web/pages/admin/__tests__/UserManagementPage.test.ts`: self-row guard, `LAST_ADMIN_LOCKOUT` rollback, search debouncing, and the "No users match" / "No feedback yet" empty states.
    - Client-side heuristic PII masking on user comment text — **defense-in-depth only** (the backend already redacts server-side) and **idempotent**: the masking pipeline runs once per comment and marks it processed, so double-masking never corrupts the text. **Empty state**: an account with no feedback yet renders *"No feedback yet"* — never a blank pane.
- **Scenarios & Edge Cases**:
  - *Unauthorized Access Attempt*: Non-admin authenticated user attempts to browse directly to `/admin/telemetry`; `RequireAdmin` immediately redirects to `/dashboard` with an access denied toast.
  - *Role Revoked Mid-Session (First 403)*: An admin tab open for hours receives `403 FORBIDDEN_RESOURCE` on its next admin call (role revoked via CLI meanwhile): purge admin state, redirect to `/dashboard`, toast *"Your admin access was revoked"* — no retry loop, no half-rendered admin UI.
  - *Admin Self-Ban Prevention*: Status controls on the signed-in admin's own row are disabled (never submittable); if a stale table still yields `400 CANNOT_MODIFY_SELF_STATUS`, display *"Cannot modify your own administrator status"*.
  - *Last-Admin Lockout*: The only other admin is suspended; an attempt to ban the final remaining admin returns `400 LAST_ADMIN_LOCKOUT` (**Live since BE-27**) → toast *"Cannot lock the last active administrator"*, optimistic status change rolled back, dropdown stays usable for other rows.
  - *Telemetry Redis Outage*: `GET /admin/telemetry` returns `503 SERVICE_DEGRADED` → *"Telemetry temporarily unavailable — try again"* state with manual retry; navigation to other admin pages keeps working.
  - *Telemetry Without `error_breakdown`*: A backend predating BE-27 omits `error_breakdown`; the dashboard renders only the total error rate (field treated as optional, never zero-filled).
  - *Idempotent Comment Masking*: A comment already containing masked fragments from the server (e.g. `sk-****`) is passed through the FE masker exactly once; re-running the pipeline (component remount, table re-render) is a no-op — no `********` runaway masking.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Enables operational monitoring, quality control, and community moderation without compromising end-user privacy.
  - 🛠️ **TechLead Lens**: Role-based access control (RBAC) enforced both at React Router level and checked against backend claims.
  - 🚀 **DevOps Lens**: Telemetry queries use cached intervals to prevent putting unnecessary analytical query load on the primary PostgreSQL database.
  - 🏛️ **Software Architecture Lens**: Clean separation between user dashboard logic and administrative control planes.
- **Acceptance Criteria**:
  - Only users with `role: "admin"` can access `/admin/*` routes; a mid-session `403 FORBIDDEN_RESOURCE` purges admin state and redirects (FE-20).
  - Telemetry charts render provider splits and error trends accurately; `error_breakdown` renders the 429/401/504 buckets when present and is gracefully omitted when absent; `503 SERVICE_DEGRADED` shows the retryable "Telemetry temporarily unavailable" state.
  - Admin can update user status to Suspended/Banned, instantly reflecting in the UI; the own row's status controls are disabled; `400 LAST_ADMIN_LOCKOUT` shows the lockout toast and rolls back.
  - The user table exposes server-side `search` (BE-27), shows Role as a display-only column, has no "Last Active" column and no "revoke sessions" action.
  - "Send reset link" triggers a confirmed backend call and surfaces the neutral success/rate-limit feedback per row.
  - Feedback table displays ratings with the 4-value `report_reason` enum and PII masked idempotently in comment fields.
  - Empty datasets render the dedicated empty states: *"No users match"* for a filtered-out user table and *"No feedback yet"* for the feedback table.
- **Verification / Screenshot**:
  - Manual test: Log in as admin, test user status change and view telemetry charts.
  - Automated test: `pnpm run test src/web/pages/admin/__tests__/UserManagementPage.test.ts` (telemetry charts remain manual/visual).
  - Screenshot: Admin telemetry dashboard showing live request charts, provider breakdown pie chart, and user moderation table.

---

### [FE-22] Static Documentation, BYOK Handbook & Help Center
- **Task ID & Feature Reference**: `TASK-FE-404` | Feature C, System Documentation
- **Dependencies**: FE-01 (blocker) | — none (static content; no endpoint)
- **Description**: Build the public Static Help Center & Documentation portal (`/docs/*`). Includes step-by-step walkthroughs for installing the unpacked extension, comprehensive guides for obtaining free BYOK API keys from Google AI Studio, OpenAI Platform, and Anthropic Console, troubleshooting handbooks, and accessibility keyboard shortcut references.
- **Plan & Codebase**:
  - `src/web/pages/docs/DocsLayout.tsx`: Documentation layout with sidebar navigation, search bar, and on-this-page table of contents.
  - `src/web/pages/docs/InstallationGuide.tsx`: Extension installation guide with annotated screenshots.
  - `src/web/pages/docs/BYOKGuide.tsx`: Step-by-step walkthroughs with deep links to Google AI Studio, OpenAI, and Anthropic console for generating API keys. Includes a **"Key Compromise" section**: (1) **revoke the leaked key at the provider console** (the ReadHead vault cannot revoke provider-side keys), (2) generate a replacement, (3) **replace it through the vault** (`POST /api-keys` upsert — last-write-wins, no conflict dialog), (4) optionally `DELETE /api-keys/{provider}` for the compromised entry (deleting the active provider's key resets the default provider).
  - `src/web/pages/docs/AccessibilityFAQ.tsx`: Guide to OpenDyslexic typography, Bionic Reading science, and keyboard navigation shortcuts.
  - `src/web/pages/docs/TroubleshootingPage.tsx`: Explanations for common network errors, CSP blocks, and privacy features.
- **Scenarios & Edge Cases**:
  - *Searchable Documentation*: Readers searching "OpenAI key" or "Dyslexia" instantly filter relevant guides with highlighted search terms.
  - *Responsive Layout*: Documentation renders seamlessly across mobile, tablet, and widescreen desktop monitors.
  - *Docs i18n (`BR-38`)*: Content is authored in both **Vietnamese (`vi`) and English (`en`)**; the docs portal follows the `ui_language` setting (default `vi`) with a visible language switcher, and support-priority content (setup, BYOK, troubleshooting) is maintained in both languages — a missing translation falls back to English with no layout breakage.
  - *Docs Unavailable (Degradation)*: When the static docs site is unreachable (network down, CDN outage), the extension surfaces a **link to the offline fallback**: a bundled cached copy of the essential pages (installation, BYOK basics, privacy FAQ) shipped inside the extension package, so first-run users are never dead-ended by a docs outage.
  - *Version Drift*: Docs pages are stamped with the extension version they describe (e.g. `v1.2.*`); when the installed extension's **major** version is ahead of the docs version being served, a dismissible warning banner appears: *"These guides were written for an older version — some steps may differ."* Patch/minor drift does not warn.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Removes onboarding barriers for non-technical users, empowering anyone to easily set up their own API keys and extension.
  - 🛠️ **TechLead Lens**: Lightweight markdown/MDX components compiled statically for zero runtime overhead and fast search indexing.
  - 🚀 **DevOps Lens**: Zero backend dependencies; can be cached aggressively at CDN edge for 365 days.
  - 🏛️ **Software Architecture Lens**: Independent route structure that can be accessed without authentication.
- **Acceptance Criteria**:
  - Documentation pages render cleanly with sidebar navigation and active anchor highlighting.
  - Step-by-step BYOK guides contain accurate external links and security warnings.
  - Search bar filters documentation articles in real-time.
- **Verification / Screenshot**:
  - Command: Browse to `http://localhost:5173/docs/byok-setup`.
  - Automated test: manual — content review only (docs copy accuracy is not unit-testable); docs layout rendering smoke is covered by the FE-23 integration suite.
  - Screenshot: Documentation page displaying illustrated guide for Google Gemini API key creation.

---

### [FE-26] Quiz History & Comprehension Progress Views
- **Delivery note (2026-12-09)**: hoàn tất — xem hàng FE-26 trong bảng delivery. Gap cuối (filter `domain` server-side trên bảng `/quiz`) đã đóng trong lượt này; các view còn lại đã ship qua FE-38 (web) + FE-13 (side panel).
- **Task ID & Feature Reference**: `TASK-FE-405` | Feature F (`FR-CMP-01~05`), Feature I (`FR-HIS-01~10`), `BG-03`
- **Dependencies**: FE-20 (blocker) | `GET /quiz`, `GET /quiz/stats`, `GET /quiz/{id}` (required)
- **Description**: Build the cross-surface quiz history and comprehension progress experience. The Web Dashboard gains a quiz history table and progress chart backed by the dedicated quiz endpoints (`GET /quiz`, `GET /quiz/stats`, `GET /quiz/{quiz_id}`), while the Side Panel exposes a per-tab quiz history list. Unsubmitted quizzes (`is_submitted: false`) display as **"Not taken"** and can **never be retried** — a new quiz must be generated from the current page instead.
- **Plan & Codebase**:
  - `src/web/pages/dashboard/QuizHistoryPage.tsx` (or an Overview subsection): paginated table from `GET /quiz?page&page_size&from&to&domain&status` with filters for date range (`from`/`to`), source domain, and status (`submitted` / `unsubmitted` / `all`, default `all`).
  - `src/web/components/QuizProgressChart.tsx`: score/accuracy trend chart fed by `GET /quiz/stats?from&to` (chart data endpoint — never derived client-side from paginated history).
  - `src/web/pages/dashboard/QuizDetailDrawer.tsx`: opens `GET /quiz/{quiz_id}` for a row; renders questions, review data and score for submitted quizzes; renders the read-only *"Not taken"* preview for `is_submitted: false`.
  - `src/extension/sidepanel/components/QuizHistoryList.tsx`: Side Panel history list scoped to the active tab's quiz cache key (`quiz_${tabId}_${reading_session_id}`) — see FE-13. As in FE-13, any per-tab/page scoping is done **client-side** by matching `page_url`/`page_title` from the `GET /quiz` response (the endpoint's server filters cover date range, domain and status only — contract §2.5).
  - TanStack Query caching with `keepPreviousData: true` for smooth filter navigation; `404 QUIZ_NOT_FOUND` (including Privacy-Mode Redis quizzes expired after 30 minutes) renders the *"This quiz is no longer available"* empty state.
- **Scenarios & Edge Cases**:
  - *Unsubmitted Quiz Row*: A quiz generated but never submitted shows the "Not taken" label; opening it shows a read-only preview with **no option selection and no retry action**.
  - *Expired Privacy-Mode Quiz*: Opening a detail whose Redis record expired (30-minute TTL) surfaces `404 QUIZ_NOT_FOUND` → "no longer available" state; the stale row stays in history with its "Not taken"/metadata intact.
  - *Empty Ranges*: `GET /quiz/stats` with no quizzes in range renders the "No quiz data" empty state, not a broken chart. **Days with no attempts may be omitted from the `days` array or returned as zero-attempt entries — handle both shapes** (BE contract §2.5); never treat an omitted day as a fetch error.
  - *Filter Combinations*: Domain + date-range + status filters compose server-side; changing any filter refetches with debounce and preserves the other filters.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Closes the learning loop (`BG-03`) by making comprehension measurable over time, while honestly representing untaken quizzes instead of hiding them.
  - 🛠️ **TechLead Lens**: Chart data comes exclusively from the dedicated `GET /quiz/stats` aggregation endpoint; the client never recomputes statistics from paginated rows (avoids divergence with server-side filters).
  - 🚀 **DevOps Lens**: Paginated, filtered queries keep payloads small; no full-history scans are triggered by the dashboard.
  - 🏛️ **Software Architecture Lens**: Reuses shared quiz types and API services from `src/shared/`; the Side Panel list and Web table consume identical `QuizHistoryItem` contracts.
- **Acceptance Criteria**:
  - Quiz history table filters by date range, domain, and status via `GET /quiz` query params.
  - Progress chart renders from `GET /quiz/stats` with an empty state for dataless ranges.
  - `is_submitted: false` rows show "Not taken" with a read-only preview and no retry path.
  - `404 QUIZ_NOT_FOUND` (including 30-minute Redis expiry) renders the "no longer available" state.
- **Verification / Screenshot**:
  - Test: `pnpm run test src/web/pages/dashboard/__tests__/QuizHistoryPage.test.ts`
  - Screenshot: Web dashboard quiz history table (with a "Not taken" row) and the progress chart rendering `GET /quiz/stats` data.

---

### [FE-28] CWS Compliance & Store Listing Prep
- **Task ID & Feature Reference**: `TASK-FE-406` | Chrome Web Store Policies, `NFR-SEC-05`, Feature C (BYOK disclosure)
- **Dependencies**: — none (docs-only task)
- **Description**: Prepare the full Chrome Web Store submission package **ahead of implementation** (docs-only at this stage — no `src/` or `manifest.json` exists yet): listing copy, per-permission justifications, Data Usage Disclosure form answers, privacy policy placement, and the review-readiness checklist. All content is specified in `technical/cws-listing.md` and must stay in sync with that file.
- **Plan & Codebase**:
  - `technical/cws-listing.md` (spec source of truth):
    - Listing copy: single-purpose statement — *"AI reading assistance for web pages"* — with a short/long description aligned to the Extension's actual surfaces (Side Panel, in-page tooltip, accessibility re-rendering).
    - **Permissions justification**: `<all_urls>` host permission (content scripts must run on every page the user reads) + `web_accessible_resources` (extension-bundled OpenDyslexic font assets injected into host pages); includes the evaluated alternative **`optional_host_permissions`** (narrower on-demand grants) and the recommendation to keep `<all_urls>` for the MVP with documented mitigations.
    - **Data Usage Disclosure** form answers: page content → sent to the user's chosen LLM provider (BYOK); reading history stored server-side; telemetry is content-free; BYOK keys stored AES-256 encrypted (`NFR-SEC` family); no ads, no data sale, no affiliate links.
    - Privacy policy URL placeholder (to be filled at submission time).
    - `NFR-SEC-05` (minimum-permission principle) ↔ `<all_urls>` tension and its mitigations.
  - Cross-checks against FE-24 (Phase 6 packaging): the listing claims must match the audited manifest — any permission added or removed in FE-24 updates `cws-listing.md` in the same change.
- **Scenarios & Edge Cases**:
  - *Reviewer Requests Narrowing*: A CWS review flags the broad host permission. Response path: either point to the documented justification (every-page reading assistance is the product's single purpose) or ship the `optional_host_permissions` variant prepared in `cws-listing.md` — the decision record already exists, so no scramble.
  - *Listing/Manifest Drift*: The manifest gains a permission during FE-24 without a listing update → the pre-submission checklist in `cws-listing.md` (permissions diff vs. disclosure answers) fails and blocks submission.
  - *Docs-Only Status*: Until the repo contains `manifest.json`, this task remains **specification-only** — it must not block FE-24 and contains no code deliverables.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: A rejected CWS submission delays launch by weeks; pre-written justifications and disclosures de-risk the store review gate.
  - 🛠️ **TechLead Lens**: Single source of truth (`cws-listing.md`) shared with FE-24 packaging keeps manifest, listing copy and disclosure answers from diverging.
  - 🚀 **DevOps Lens**: Submission artifacts (listing copy, privacy policy URL, screenshots checklist) are versioned in the repo and reviewed alongside release tags.
  - 🏛️ **Software Architecture Lens**: Documents the deliberate `NFR-SEC-05` ↔ `<all_urls>` trade-off (ADR-grade rationale) instead of leaving the broadest permission in the manifest unexplained.
- **Acceptance Criteria**:
  - `technical/cws-listing.md` contains: single-purpose statement, permission justifications (`<all_urls>` + `web_accessible_resources`), the `optional_host_permissions` evaluation with a recommendation, Data Usage Disclosure answers, privacy policy URL placeholder, and the `NFR-SEC-05` mitigation list.
  - FE-28 is marked docs-only (no implementation prerequisite) and cross-references FE-24 for manifest sync.
- **Verification / Screenshot**:
  - Review: read `technical/cws-listing.md` end-to-end and verify every disclosure answer matches the BE contract (`api/backend-contract.md`) and the FE privacy surfaces (`ui/extension-surfaces.md`).
  - Screenshot: N/A (docs-only).

---

### [FE-29] Reading History Recorder (Content Script + Background Dwell Aggregation)
- **Task ID & Feature Reference**: `TASK-FE-205b` | Feature I (`FR-HIS-01~05`), Feature G (`FR-PRV-01~06`), `ADR-06`, `ADR-07` — **post-audit addition (2026-11-29)** covering `POST /reading/history`
- **Dependencies**: FE-06 (blocker), FE-10 (reuses the inactivity guard / dwell heuristics) | `POST /reading/history` (required)
- **Description**: Record real reading time server-side. The content script measures **accumulated dwell** on the active article (pausing on tab blur / `document.hidden` / inactivity, reusing the FE-10 inactivity guard); once a page accumulates **≥ 10 seconds** of actual reading, the Background service worker submits `POST /api/v1/reading/history` (`{ page_url, page_title, reading_time_seconds, cached_summary? }`). Submission is **fire-and-forget**: `201 Created` (recorded) and `200 OK` (BE skipped — Privacy Mode / same-URL dedupe, contract §2.6) are both treated as silent success. The feature is fully silent — no UI, no toast, **no i18n keys**.
- **Plan & Codebase**:
  - `src/extension/background/readingHistoryRecorder.ts`: dwell accumulator keyed by `tabId` + `page_url`; listens to tab activation / URL-change / visibility heartbeat messages from the content script (FE-06 message bus); flushes the accumulated seconds once the ≥ 10s threshold is crossed, then marks the page done for the session. Partial dwell is persisted to `chrome.storage.session` so MV3 worker termination never double-counts.
  - Content-script hook: forwards visibility/heartbeat signals (visible-time ticks) to the background via the typed message bus; the content script itself makes **no network call**.
  - `src/extension/background/__tests__/readingHistoryRecorder.test.ts`: threshold gating, per-session dedupe, privacy/blacklist skip, offline drop, and mid-read tab-close flush.
- **Scenarios & Edge Cases**:
  - *Privacy Mode ON → skip*: no request is sent while `privacy_mode_enabled` is on (the BE would return `200 OK` without recording — endpoints contract §2.6); the recorder marks the page as not-recordable for the session.
  - *Domain blacklist → skip*: blacklisted domains (FE-16 domain gate, iframe origins included) are never recorded — the gate is checked before accumulation starts.
  - *Offline → no queue*: fire-and-forget only — if the device is offline at flush time the record is **dropped, not queued**. No outbox: `ADR-07` reserves the outbox for synced entities (conversations / highlights / settings); reading history is not part of `/sync/push`. Losing a single reading record is acceptable.
  - *Service Worker Killed Mid-POST*: MV3 may terminate the worker between flush time and the `POST` completing — that in-flight record is **lost silently** (accepted loss: no user-visible error, no retry of the interrupted request). A **boot retry queue** mitigates the rest: records parked in a `chrome.storage.local` queue at kill time are re-POSTed on the next worker boot before new events are processed, so losses are bounded to the single interrupted POST (`knowledge/known-issues.md` §10.3).
  - *Tab closed mid-read*: `chrome.tabs.onRemoved` (and SPA URL change) flushes the **already accumulated** seconds (if ≥ threshold) before discarding the tracker state — partial reading is not lost.
  - *Dedupe per session*: the same `page_url` is posted **at most once per reading session** — re-visits within the session update local dwell but never re-post.
  - *Not signed in*: the recorder stays idle without an authenticated session (no token → no call), preventing stray 401s from a fire-and-forget path (FE-05 auth gate).
  - *i18n*: not needed — the feature renders no UI and emits no user-visible string in any locale.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Powers the Web Dashboard analytics (articles/week, total reading time, top domains — FE-20) with honest per-page dwell data instead of client-only estimates.
  - 🛠️ **TechLead Lens**: All network I/O lives in the Background worker (short POST, no streaming — MV3-safe); the accumulator keeps no cross-turn state in worker memory and dedupes on `page_url` per session.
  - 🚀 **DevOps Lens**: At most one small POST per page per session; the ≥ 10s threshold and per-session dedupe keep the endpoint cost near zero.
  - 🏛️ **Software Architecture Lens**: Honors `ADR-06` (local-first measurement, minimal explicit reporting) and the Privacy Mode / blacklist guardrails end-to-end — mirroring the BE's own skip semantics instead of relying on server-side rejection.
- **Acceptance Criteria**:
  - A page read for ≥ 10 cumulative seconds produces exactly one `POST /reading/history` per session with the accumulated `reading_time_seconds`; pages under the threshold record nothing.
  - Privacy Mode ON and blacklisted domains produce **no request** (skip — consistent with the BE `200 OK` skip semantics of contract §2.6).
  - Offline at flush time drops the record silently — nothing is queued and no outbox entry is created.
  - Closing the tab or navigating away mid-read flushes the accumulated portion (if ≥ threshold) exactly once.
  - The same `page_url` is never posted twice within one reading session; the feature emits no UI copy (no i18n keys required).
- **Verification / Screenshot**:
  - Test: `pnpm run test src/extension/background/__tests__/readingHistoryRecorder.test.ts`
  - Screenshot: DevTools Network tab showing the single `POST /reading/history` after a ≥ 10s read, and the Web Dashboard history table listing the recorded entry.

---

## Phase 6: Quality Assurance, End-to-End Testing & Extension Packaging

### [FE-23] Comprehensive Unit & Integration Test Suite (Vitest & RTL)
- **Task ID & Feature Reference**: `TASK-FE-501`, `TASK-FE-502` | SRS §4.2, `NFR-REL-01~05`, `NFR-SEC-01~08`
- **Dependencies**: FE-01 (blocker) | — none (test infrastructure over the implemented tasks)
- **Description**: Implement the complete automated test suite using **Vitest**, **React Testing Library (RTL)**, and **JSDOM**. Covers DOM extraction heuristics, sensitive data pre-flight scanner, SSE streaming chunk parser, Zustand state transitions, and component tests for ChatMessageItem, QuizCard, and Auth forms.
- **Plan & Codebase**:
  - `vitest.config.ts`: Vitest configuration with JSDOM environment, setup files, and coverage thresholds.
  - `src/tests/setup.ts`: Chrome API mock harness (`chrome.runtime`, `chrome.storage`, `chrome.tabs`, `chrome.sidePanel`).
  - Unit Tests:
    - `src/extension/content/__tests__/DOMExtractor.test.ts`: Tests article extraction on mocked HTML fixtures (Medium, Wikipedia, paywalled mock).
    - `src/shared/services/__tests__/sensitiveDataInspector.test.ts`: Verifies detection of API keys, credentials, and credit cards.
    - `src/shared/services/__tests__/sseStreamReader.test.ts`: Tests SSE reader against broken chunk boundaries and cancellation.
  - Component Tests:
    - `src/extension/sidepanel/__tests__/ChatMessageItem.test.ts`: Verifies markdown, KaTeX math, and citation pill rendering.
    - `src/extension/sidepanel/__tests__/QuizCard.test.ts`: Verifies option selection, submission, and score review rendering.
    - `src/shared/components/__tests__/AuthForms.test.ts`: Form validation and error states.
- **Scenarios & Edge Cases**:
  - *Broken Packet Simulation*: Test feeds SSE stream with tokens cut halfway through multi-byte UTF-8 sequences to verify no corrupted characters occur.
  - *Mock Chrome API Injections*: Tests run cleanly in headless CI environments without a live browser instance.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Verifies that every business requirement and user interaction contract behaves strictly according to specification.
  - 🛠️ **TechLead Lens**: High test coverage (**≥ 80%**) provides a safety net for rapid refactoring and feature additions.
  - 🚀 **DevOps Lens**: Vitest executes the entire 100+ test suite in < 10 seconds in CI/CD pipeline, failing fast on regressions.
  - 🏛️ **Software Architecture Lens**: Validates contract adherence across isolation boundaries (mocks verify message payloads match schemas).
- **Acceptance Criteria**:
  - All unit and component tests pass via `pnpm run test`.
  - Code coverage across services, utilities, and stores reaches **≥ 80%**.
  - Zero unhandled promise rejections or React act() warnings in test logs.
- **Verification / Screenshot**:
  - Command: `pnpm run test:coverage`
  - Screenshot: Terminal output showing 100% passing tests and coverage report table displaying ≥ 80% coverage.

---

### [FE-24] Production Bundle Optimization, Security Audit & Web Store Packaging
- **Task ID & Feature Reference**: `TASK-FE-503`, `TASK-FE-504` | Chrome Web Store Guidelines, `NFR-MNT-01~04`
- **Dependencies**: FE-01 (blocker) | — none (packaging & audit over the built artifacts)
- **Description**: Optimize production bundles, execute a security audit, and generate the final distribution package for Chrome Web Store submission. Enforce strict Content Script bundle budgets (< 150KB gzip), verify Content Security Policy headers, purge source maps, and package into a clean zip archive.
- **Plan & Codebase**:
  - `vite.config.ts`: Production build optimizations:
    - Code splitting for Side Panel, Options, Popup, and Web Portal.
    - Treeshaking unused Lucide icons and Radix primitives.
    - Terser minification stripping `console.log` and `debugger` statements.
  - Content Script Budget Enforcement: Injected content script bundle must remain < 150KB gzip to ensure instantaneous page load on host websites.
  - Security Audit:
    - Verify `manifest.json` requests only strictly necessary permissions.
    - Verify zero dangerous HTML sinks (`dangerouslySetInnerHTML` without DOMPurify sanitization).
    - Ensure zero plaintext secret keys or tokens exist in build outputs.
  - Packaging Script: `scripts/package-extension.js` creating `dist-extension/readhead-extension-v1.0.0.zip` ready for Chrome Web Store developer dashboard upload (extension output dir is `dist-extension/`, web portal builds to `dist-web/` — see `development/commands.md`).
- **Scenarios & Edge Cases**:
  - *Chrome Web Store Review Rejection*: Automated linters scan for remote script loading (`eval()`, dynamic CDN scripts). Extension must bundle 100% of code locally with strict `script-src 'self'`.
  - *Large Dependencies*: Heavy modules (like `pdfjs-dist`) are lazily loaded on-demand so they do not bloat the primary content script.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Guarantees fast review and approval on the official Chrome Web Store, ensuring smooth market launch.
  - 🛠️ **TechLead Lens**: Bundle analyzer (`rollup-plugin-visualizer`) generates visual treemap to continuously monitor chunk sizes.
  - 🚀 **DevOps Lens**: Automated packaging script integrates into GitHub Actions release workflow to publish zipped artifacts on Git tags.
  - 🏛️ **Software Architecture Lens**: Validates final architectural compliance with Chrome Manifest V3 and ISO/IEC/IEEE 29148:2018 Verification Matrix.
- **Acceptance Criteria**:
  - Content script bundle size is < 150KB gzip.
  - Production build strips all debug logs and emits zero warnings.
  - Extension zip package installs cleanly in a clean Chrome browser profile.
  - Passes automated Chrome Web Store manifest and security audit checks.
- **Verification / Screenshot**:
  - Command: `pnpm run build && node scripts/package-extension.js`
  - Screenshot: Bundle analyzer treemap and generated `.zip` artifact details.

---

### [FE-30] i18n Infrastructure — i18next Shared Instance, Locale Files & Runtime Switch
- **Task ID & Feature Reference**: `TASK-FE-505` | Feature B (`FR-CFG-08`), `ADR-01` — post-audit addition (2026-11-29) covering the client i18n layer (`technical/i18n.md`)
- **Dependencies**: FE-01 (blocker)
- **Description**: Stand up the **i18next + react-i18next** shared instance powering all runtime UI strings across every ReadHead surface (Side Panel, Popup, Options, content-script bubble, Web Portal). `ui_language` (`"vi" | "en"`, default `"vi"`) is a runtime-switchable, cloud-synced setting — every open surface must re-render reactively when it changes, including inside the content script. Chrome built-in i18n (`chrome.i18n`) is used **only** for manifest-level strings (`extName` / `extDescription`); it cannot satisfy runtime switching.
- **Plan & Codebase**:
  - `src/shared/i18n/index.ts`: single i18next instance — `fallbackLng: "en"`, initial language hydrated from the persisted `ui_language` (`useSettingsStore` / stored settings); resources bundled locally (MV3 CSP forbids runtime CDN fetches).
  - `src/shared/i18n/locales/vi.json` + `en.json`: flat top-level namespace map (`extension`, `sidepanel`, `web`, `admin`, `docs`). Both files must carry the **same key set**; `en` is the fallback, `vi` is the default and must always be complete. CI check fails on key-set drift.
  - **Hydration & runtime switch**: on boot the instance hydrates from stored settings; when a synced `ui_language` arrives mid-session, `i18n.changeLanguage()` fires and all mounted surfaces re-render reactively — including content-script UI (the bubble re-renders via its own subscription, no page reload).
  - **Pluralization & formatting**: use i18next Intl plural rules for both locales; date/number formatting through `Intl.DateTimeFormat` / `Intl.NumberFormat` with the active locale (`vi-VN` / `en-US`) — never hardcoded formats.
  - `src/shared/i18n/__tests__/i18n.test.ts`: key-set parity between locales, hydration order, runtime switch reactivity, plural-form resolution.
- **Scenarios & Edge Cases**:
  - *Runtime Switch Mid-Session*: User flips `ui_language` in Popup → every open surface (Side Panel, Options, Web tab) re-renders in the new language without reload; the content-script bubble updates on its next render.
  - *Synced Language From Another Device*: Another device changes `ui_language`; the sync pull applies it and all surfaces react (FE-18 pull apply, dirty-field rules respected — an actively edited input is never clobbered).
  - *Missing Key*: A key missing in the active language falls back to `en`. A key missing in **both** resources renders the **raw key + a console warning in dev builds only** — **production renders the EN `defaultValue` fallback, never the raw key** (defensive `defaultValue` in `t()` calls is mandatory; never a blank UI).
  - *Unsupported `ui_language`*: A corrupted/stale stored value outside `vi|en` is treated as `vi` (FE never trusts it as authoritative).
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Vietnamese-first product (`FR-CFG-08`) with a fully localized interface on every surface, switchable at runtime per user — not per browser.
  - 🛠️ **TechLead Lens**: One shared instance (`ADR-01`) keeps lookup/interpolation/fallback identical across bundles; key-set parity CI check prevents silent untranslated releases.
  - 🚀 **DevOps Lens**: Locale JSON is bundled locally — zero CDN requests, no MV3 CSP risk; bundle growth bounded by tree-shaken namespaces.
  - 🏛️ **Software Architecture Lens**: Clean separation between *manifest-level* strings (Chrome i18n) and *runtime UI* strings (i18next), mirroring `technical/i18n.md` §1.
- **Acceptance Criteria**:
  - All runtime UI strings resolve through i18next with `vi` complete and `en` as fallback; both locale files share the same key set (CI-enforced).
  - `ui_language` changes re-render every mounted surface reactively (extension surfaces + web portal + content-script UI) without reload.
  - Pluralization uses locale plural rules; dates/numbers format via `Intl` with the active locale.
  - Resources are bundled locally; no runtime locale fetching exists anywhere.
- **Verification / Screenshot**:
  - Test: `pnpm run test src/shared/i18n/__tests__/i18n.test.ts`
  - Screenshot: Side Panel and Popup shown side-by-side in `vi` and `en` after a runtime switch with no reload.

---

### [FE-31] Client Error Telemetry (VITE_ENABLE_ANALYTICS)
- **Task ID & Feature Reference**: `TASK-FE-506` | Feature L (`FR-OPS-01~05`, client side), `ADR-06` — post-audit addition (2026-11-29)
- **Dependencies**: FE-01 (blocker)
- **Description**: Implement the client-side error telemetry pipeline feeding the **admin health telemetry dashboard (FE-21, Feature L)**. Collects **anonymized operational error events** (SSE stream error codes, failed API calls with canonical `code`, unhandled promise rejections, render errors) and records them **locally** when `VITE_ENABLE_ANALYTICS` is enabled (default `false`). No content, no keys, no user identifiers ever leave the client.
- **MVP destination (decided)**: error telemetry is written to a **local ring buffer** (in-memory, bounded) and echoed to the **console in debug builds only**. **A BE ingestion endpoint does not exist — shipping one is future work, out of MVP scope.** The FE must not invent or call any telemetry endpoint; the ring buffer exists so the FE-21 dashboard can surface session-local error-code counts and so the reporting shape is stable when the BE endpoint lands.
- **Plan & Codebase**:
  - `src/shared/services/errorTelemetry.ts`: batching reporter (flush every 30s or 25 events **into the local ring buffer**; no network transport in the MVP) recording `{ code, surface, endpoint?, timestamp }` — codes are the canonical error codes from `api/backend-contract.md` §3 / SSE §2, never raw response bodies.
  - **Kill switch**: every emit is a no-op unless `import.meta.env.VITE_ENABLE_ANALYTICS === "true"`; the flag is read once at build time and can also be disabled at runtime when the user has **Privacy Mode ON** (telemetry is suppressed entirely — Privacy Mode is a hard guarantee, not a filter).
  - Global handlers: `window.onerror` / `unhandledrejection` and a React error boundary hook feed the reporter with scrubbed stack signatures (first frame only, no user data).
  - **Anonymity rules** (`Rule 05`, NFR-SEC): no URL paths beyond the endpoint route pattern, no DOM text, no message content, no tokens/keys; events carry no session or user IDs — volume-level aggregation happens server-side.
  - `src/shared/services/__tests__/errorTelemetry.test.ts`: batching, kill-switch no-op, Privacy Mode suppression, payload scrubbing (asserts no `sk-`/`Bearer`/PII patterns leak).
- **Scenarios & Edge Cases**:
  - *Flag Off (default)*: `VITE_ENABLE_ANALYTICS` unset/false → the reporter is fully inert; zero network calls from telemetry anywhere in the app.
  - *Privacy Mode ON*: telemetry emission is suppressed even when the build flag is true — the user's privacy guarantee outranks operational insight.
  - *Offline*: no special handling — the MVP destination is the **local ring buffer**, so connectivity never affects telemetry; there is no queue, replay, or network transport to degrade.
  - *Sensitive Content in Errors*: An SSE `error` detail or exception message containing text that resembles credentials/PII is dropped — only the canonical `code` is reported.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Powers the admin "error rate monitoring" telemetry (FE-21) with honest operational signals while honoring the anonymization promises of Feature L.
  - 🛠️ **TechLead Lens**: Canonical error codes as the reporting vocabulary keeps client payloads schema-stable across BE error-table evolution.
  - 🚀 **DevOps Lens**: Build-time flag (default off) guarantees zero telemetry in privacy-sensitive deployments; batching keeps network cost near zero.
  - 🏛️ **Software Architecture Lens**: Telemetry is a strict one-way pipeline (client → anonymized events) that never reads back into app state and never carries content — the client-side mirror of `ADR-06`'s minimal-reporting principle.
- **Acceptance Criteria**:
  - With the flag off (default) or Privacy Mode ON, the telemetry module performs zero recording (test-verified).
  - With the flag on, events land in the **local ring buffer** (+ console in debug builds) — **zero network calls** from telemetry anywhere in the app (a BE ingestion endpoint is future work, out of MVP scope).
  - Recorded payloads contain only `{ code, surface, endpoint?, timestamp }`-shaped data with no content, keys, tokens, or user identifiers (scrubbing test passes).
  - SSE error codes and REST canonical codes are reported consistently with the contract mapping (`api/backend-contract.md` §3).
  - Batching (30s/25 events) works and degrades silently offline.
- **Verification / Screenshot**:
  - Test: `pnpm run test src/shared/services/__tests__/errorTelemetry.test.ts`
  - Screenshot: FE-21 admin telemetry panel receiving anonymized error-code counts during a scripted fault run.

---

### [FE-32] E2E Playwright Smoke Suite (Onboarding, Ask AI, Offline, Sync Conflict)
- **Task ID & Feature Reference**: `TASK-FE-507` | SRS §4.2 (`NFR-REL-01~05`), `ADR-01` — post-audit addition (2026-11-29)
- **Dependencies**: FE-03, FE-05, FE-11, FE-12, FE-16, FE-17, FE-18, FE-25 (the main user-journey tasks must exist to be smoke-tested)
- **Description**: Implement the **Playwright end-to-end smoke suite** covering the four critical user journeys: (1) onboarding wizard to first AI question, (2) ask AI on a page (SSE stream to completion), (3) offline draft resilience, (4) multi-device sync conflict resolution. Runs against the built web bundle + a Chromium extension load (`chromium.launchPersistentContext` with `--load-extension`) and a mocked backend (or staging BE via env). **Spec-alignment note (updated 2026-12-05)**: the four journeys map to SyRS `VAL-01/02/05/06`; the remaining SyRS validation scenarios are covered by the additional journeys below so the automated suite spans `VAL-01…07` (`VAL-08` user assessment is covered by `development/user-validation-plan.md`, not automation).
- **Plan & Codebase**:
  - `e2e/playwright.config.ts`: two projects — `web` (Web Portal SPA) and `extension` (persistent context with the packed extension from FE-24's `dist-extension/` output); base URL from env (`E2E_BASE_URL`), backend mode from `E2E_BACKEND_URL` (`mock` | `staging`; see `technical/environment-variables.md`).
  - `e2e/onboarding.spec.ts`: register → verify → mandatory BYOK step (mocked key validation) → defaults → Done; assert `onboarding_completed` persisted and the wizard resumes/skips correctly on relaunch (FE-25).
  - `e2e/ask-ai.spec.ts`: open side panel on a fixture page → ask a question → assert streamed tokens render, citation pill appears, `done` metadata renders (FE-11/FE-12 happy path).
  - `e2e/offline.spec.ts`: go offline (`context.setOffline(true)`) mid-compose → assert offline toast + draft preserved (FE-17); reconnect → draft intact, **no auto-send** (`FR-ERR-04`).
  - `e2e/sync-conflict.spec.ts`: stage a `409 SYNC_CONFLICT` on push → assert `ConflictResolverModal` diff appears, resolve keep-mine → assert re-push succeeds (FE-18/ADR-13).
  - `e2e/fixtures/`: mock BE handlers (MSW or Playwright route interception) implementing the §2/§3 contract subset used by the four journeys, including SSE fixtures with `start`/`token`/`done`/`error` frames.
- **Scenarios & Edge Cases**:
  - *Side Panel Automation Feasibility*: Chrome's **Side Panel is only partially automatable via CDP** (no first-class Playwright page handle; support varies by Chromium version). Fallback: drive Side Panel flows through an **extension page harness** (a packaged extension page mounting the same Side Panel React tree) and/or mocked Chrome API surfaces — the journeys must not depend on undocumented CDP side-panel internals. A Side Panel scenario that proves unautomatable in a given Chromium is covered by its harness variant and flagged in the report.
  - *Stream Error Mid-Journey*: ask-ai run with an injected `event: error` (`UPSTREAM_QUOTA_EXCEEDED`) → assert the quota banner renders and partial text is preserved.
  - *Fail-Closed Pre-Flight*: check-sensitive mock returns `500` → assert send is blocked with the fail-closed notice (D3) and nothing streams.
  - *Auth Gate*: fresh install with no session → assert every protected surface shows the sign-in prompt and the onboarding wizard opens at the Auth step (extension-surfaces §6.2); no AI call, dashboard or sync access is possible unauthenticated.
  - *VAL-03 — Non-Extractable Page / PDF (SyRS)*: a page whose Readability extraction yields < 150 characters (or a scanned PDF) → assert the extraction-limit notice renders, the composer is disabled/sends nothing, and **no AI request is made that pretends the page was read** (`SYS-FUN-016`, OpsCon Scenario 7). The manual paste-to-composer fallback is **post-MVP backlog** (GAP-01 decision, 2026-12-05: notice-only MVP — see `knowledge/spec-gaps.md`); when it is eventually built, this journey gains a harness variant for that path.
  - *VAL-04 — Sensitive-Content Block (SyRS)*: paste a credential into the prompt → assert the block modal renders with `redacted_preview`, nothing streams, and neither *Edit & Remove* (manual re-send) nor *Override & Send Anyway* auto-sends (`FR-SEC-06/07/08`).
  - *VAL-05 — API-Key Error (SyRS)*: stream with an invalid stored key → `UPSTREAM_KEY_INVALID` banner + provider-switch hint; assert the request is **never auto-retried** after the user changes the key (`FR-KEY-06`).
  - *VAL-07 — Account Switch Isolation (SyRS)*: sign out → sign in as account B → assert no A-session draft, outbox row, or conversation is visible to B (purge protocol, `FR-ACC-04`).
  - *CI Stability*: SSE assertions use polling on rendered text (never fixed sleeps); tests are retried once on CI, strict mode on.
- **Senior 4-Lens Validation**:
  - 👔 **BA Lens**: Proves the four make-or-break user journeys work end-to-end before every release — the demo-critical paths from SRS §4.3.
  - 🛠️ **TechLead Lens**: Real Chromium extension loading (not JSDOM) catches MV3 lifecycle issues unit tests cannot; mock contract subset is derived from the same schema source as FE-03 types.
  - 🚀 **DevOps Lens**: Suite runs headless in CI (< 5 min) on PRs touching shared/ or extension surfaces; staging mode reuses the same specs for release verification.
  - 🏛️ **Software Architecture Lens**: Tests exercise the **integrated system** (shared core across both deliverables — `ADR-01`) rather than any single unit, validating the contract layer end-to-end.
- **Acceptance Criteria**:
  - All four smoke journeys pass against the mock backend in CI; the suite is green on every PR to protected branches.
  - The four additional VAL journeys (VAL-03/04/05/07) pass in the same suite (or are explicitly flagged harness-variant when a Chromium/CDP limitation applies).
  - The extension project loads the real packed extension (`dist-extension/`) and drives the actual Side Panel UI.
  - Offline test verifies draft survival and the no-auto-send guarantee; conflict test verifies modal diff + successful re-push.
  - Flaky-prone patterns (fixed sleeps) are absent; suite runtime < 5 minutes.
- **Verification / Screenshot**:
  - Command: `pnpm run e2e` (mock) / `pnpm run e2e:staging`
  - Screenshot: Playwright HTML report showing the four green journeys with trace artifacts.

---

### [FE-42] Support Profile Card — Persona & Assist Toggles (BE-35)
- **Delivery note (2026-12-09)**: **hoàn tất qua FE-38 + FE-39** (bề mặt Web Portal `/settings` theo Spec v2 — Options page đã bỏ) và được verify end-to-end trong lượt này; xem hàng FE-42 trong bảng delivery phía trên. Điểm mới của lượt: label Persona đổi thành **"Hồ sơ hỗ trợ (Persona)"** + hint scenario *"áp dụng cho các yêu cầu AI tiếp theo, không hồi tố"* (SettingsPage.tsx). Ghi nhận thiết kế: `persona` KHÔNG nằm trong `AIStreamRequest` (extension-backend-contract.md) — BE-owned prompt steering đọc settings đã sync phía server; extension là pull-only consumer (dwell gate tại content/index.ts `proactiveGate()`, mirror `STORAGE_KEYS.settings` qua `applySettingsRecord`), write-side PATCH thuộc portal với version + 409 flow.
> ⚠️ **Spec v2 update (2026-12-07)**: Options page **đã bị bỏ** theo [FE Spec v2](../ui/fe-spec-v2.md) — bề mặt của task này chuyển sang **Web Portal `/settings`** (§4.3 web-dashboard.md, gộp vào FE-38) + nhóm **Permission checkboxes** (FE-39); extension chỉ đọc các field qua sync. Logic PATCH/sync bên dưới giữ nguyên.

- **Task ID & Feature Reference**: `TASK-FE-508` (new, 2026-12-07) | BE-35 (`0de3e85`), `ui/web-dashboard.md` §4.3 settings section (trước đây: Options page — đã superseded theo spec v2)
- **Dependencies**: FE-15 (Options page), FE-18 (settings sync)
- **Description**: Add a **Support Profile** card to the "AI & language" section of the Options page (previously delivered in commit `e84a7e7` on the backup branch as "support profile card - persona + assist toggles"). It exposes the three BE-35 settings fields:
  - `persona`: select with the five BE values `general | student | researcher | accessibility | language_learner` (default `general`), labeled "Hồ sơ hỗ trợ / Support profile".
  - `dwell_tracking_enabled`: toggle, default `true`, gating local dwell-time tracking (FE-10 reads this flag).
  - `gaze_assist_enabled`: toggle, default `false`, rendered as a **placeholder** ("Coming soon") wired to the settings field but with no functional effect until the gaze-adaptive feature (GZ) is implemented.
- **Plan & Codebase**: settings service must include the three fields in `PATCH /users/me/settings` payloads and in `/sync` settings mutations (BE-35 fields are part of the sync payload). Follow the same optimistic-update + version-conflict pattern as other settings fields.
- **Scenarios & Edge Cases**: stale version on PATCH → `409 SETTINGS_VERSION_CONFLICT` with refetch-confirm flow (same as other settings); `gaze_assist_enabled` toggled on shows the placeholder note; persona change applies to the next AI request, no retroactive re-render.
- **Acceptance Criteria**: card renders with the five persona options and two toggles reflecting server values; PATCH persists and survives reload; sync push/pull carries the fields; `dwell_tracking_enabled: false` disables dwell hints.
- **Verification / Screenshot**: Options screenshot of the Support Profile card in vi/en; settings response showing the three fields.

## Spec v2 delta — Mapping & Task mới (2026-12-07)

> Nguồn chuẩn cấu trúc: [FE Spec v2](../ui/fe-spec-v2.md). Các task dưới đây dùng format chuẩn rút gọn; chi tiết hành vi đầy đủ nằm trong 2 docs UI đã viết lại.

### Mapping task cũ → Spec v2

| Task | Trạng thái theo spec v2 | Ghi chú |
|---|---|---|
| FE-01 Scaffolding | **Giữ — cập nhật manifest** | Thêm `externally_connectable` (origin Web Portal) cho token handoff; `web_accessible_resources` thêm trang handoff + bubble iframe surface |
| FE-02 Design System | Giữ | — |
| FE-03 API client JWT | Giữ | — |
| FE-04 SSE engine | Giữ | — |
| FE-05 State/Storage | Giữ | Auth gate đổi danh sách route public (`/` thay `/docs/*`, + `/connect-extension`) |
| FE-06 Background SW | **Cập nhật** | Side Panel mở qua: context menu + `Ctrl+Shift+Y` + chọn mode trong chat surface (Popup KHÔNG còn nút "Open Side Panel") |
| FE-07 Selection bubble | **Cập nhật** | 4 action AI giờ render **toast in-page** (FE-33), không dispatch sang panel; chỉ `Ask AI` mở chat surface |
| FE-08 Extractor/SPA/PDF | Giữ | PDF trigger mở chat surface (side panel hoặc bubble tùy mode) |
| FE-09 OpenDyslexic/Bionic inject | **Thay bằng FE-40 (pretext spike)** — giữ làm fallback | Đường inject span cũ là phương án B nếu spike fail |
| FE-10 Dwell tracker | Giữ | Hint chip → kết quả render toast |
| FE-11 Side Panel workspace | **Thay bằng FE-34 (chat surface 2 mode)** | — |
| FE-12 Streaming chat/citations | Giữ | Render trong chat surface (FE-34) |
| FE-13 Quiz card | **Cập nhật bởi FE-36** | Toast + inline card client-side + gen từ selection |
| FE-14 Feedback widget | Giữ | — |
| FE-15 Popup & Options | **THAY THẾ** | Popup chỉ còn bật/tắt + nút trang chủ (FE-41); Options page BỎ — BYOK/settings chuyển hết về Web Portal 5c/5d |
| FE-16 Preflight/Privacy gate | Giữ | — |
| FE-17 Draft autosave/Offline | Giữ | — |
| FE-18 Sync client | Giữ | Settings đồng bộ cả field mới (kiểu trình bày, auto-gen quiz) |
| FE-19 Highlights manager | Giữ | — |
| FE-20 Web dashboard | **Tái cấu trúc bởi FE-38** | — |
| FE-21 Admin portal | Giữ | Gộp vào `/admin` theo §5 web-dashboard.md mới |
| FE-22 Help center | **Gộp vào Trang chủ (FE-38)** | — |
| FE-23/24 Test/Build | Giữ | — |
| FE-25 Onboarding wizard | **Cập nhật** | Bước Auth deep-link Web Portal `/login` + token handoff (FE-37), không còn login view nhúng |
| FE-26 Quiz history views | Giữ | Trở thành sub-page `/quiz` (§4.7) |
| FE-27 Conversation viewer/rebind | **Cập nhật** | Quản lý (rename/delete/bulk) chuyển về Web Portal 5f; extension giữ session-per-URL + auto rebind (FE-35) |
| FE-28 CWS listing | Giữ | — |
| FE-29 Reading history recorder | Giữ | — |
| FE-30/31/32 i18n/Telemetry/E2E | Giữ | — |
| FE-42 Support Profile card (BE-35) | **Giữ — bề mặt chuyển Web Portal /settings** | Đổi số từ FE-35 cũ (trùng FE-35 session-per-URL của spec v2); persona/dwell_tracking_enabled/gaze_assist_enabled là settings field Live BE-35 — đã có trong §4.3 web-dashboard.md + FE-39 permission checkboxes |

### [FE-33] In-Page Toast Renderer — Quick-Action Results (Spec v2 mới) — ✅ **done 2026-12-08**
- **Feature Reference**: FE Spec v2 §3.3 (extension-surfaces.md)
- **Dependencies**: FE-04 (SSE), FE-07 (bubble), FE-34 (chat surface cho link "Xem trong hội thoại")
- **Description**: Toast Shadow DOM hiển thị kết quả `Explain`/`Summarize`/`Translate`/hint-chip trực tiếp trên trang — **1 lần duy nhất**, stream vào session chat đồng thời. Toast gồm: progress khi stream, nút đóng, nút "Xem trong hội thoại", feedback thumbs. Tối đa 1 toast; toast mới thay cũ; đóng toast không hủy stream; tự ẩn theo scroll-away.
- **Scenarios**: user đóng toast giữa stream → turn vẫn hoàn tất vào session chat; `Ask AI` không dùng toast (mở chat surface); không toast khi offline (offline toast FE-17) hay domain blacklist.
- **Acceptance**: kết quả nút nhanh hiển thị ≤ 1 toast duy nhất; nội dung luôn có trong session chat sau khi toast đóng; không toast trùng đôi.
- **Delivery note (2026-12-08)**: triển khai đầy đủ — xem hàng FE-33 trong bảng delivery phía trên. "Xem trong hội thoại" hiện mở Side Panel (chat surface hiện có), FE-34 sẽ thay đích đến khi landing; nút này đóng toast nhưng KHÔNG hủy stream.

### [FE-34] Chat Surface 2 Chế Độ — Bong Bóng Chat & Side Panel (Spec v2 mới) — ✅ **done 2026-12-08**
- **Feature Reference**: FE Spec v2 §3.6 (extension-surfaces.md); quyết định owner: mặc định **bong bóng chat**
- **Dependencies**: FE-01 (manifest `web_accessible_resources` cho iframe), FE-12 (chat components)
- **Description**: Một bộ chat component, 2 mode gắn vào trang theo setting "Kiểu trình bày" (web 5c): (a) **Bong bóng chat** — iframe `chrome-extension://` overlay Shadow-hosted, ĐÈ nội dung, thu thành icon tròn, nhớ trạng thái; (b) **Side panel** — `chrome.sidePanel`, web render nhỏ lại, không đè, collapse dải mỏng. Cả hai full composer/stream/citation/quiz card; giữ stream khi đổi tab (ADR-15); `Ctrl+Shift+Y` mở side panel; mode bong bóng không chạy trong PDF viewer.
- **Scenarios**: trang CSP khắt khe chặn iframe → verify externally; thu nhỏ giữa stream → stream tiếp tục; đổi mode giữa phiên → surface chuyển mode giữ conversation.
- **Acceptance**: chuyển mode từ setting web phản ánh trên tab đang mở không cần reload; cả hai mode thu nhỏ/mở lại được và nhớ trạng thái; iframe bubble không rò rỉ DOM host hai chiều.
- **Delivery note (2026-12-08)**: triển khai đầy đủ — xem hàng FE-34 trong bảng delivery phía trên. Bubble hosts nguyên SidePanelApp trong iframe `chrome-extension://` (web_accessible_resources, FE-01); `presentation_mode` đọc với default `"bubble"`; live switch qua `chrome.storage.onChanged` (bubble→panel auto-open để continuity, panel→bubble re-mount launcher); state bubble persist per-tab. FE-36 (quiz trong chat) sẽ tái dùng chat surface này.

### [FE-35] Session-per-URL Resumption & Auto-Rebind (Spec v2 mới) — ✅ **done 2026-12-08**
- **Feature Reference**: FE Spec v2 §4.1; quyết định owner: theo URL trang (kiểu Chrome history)
- **Dependencies**: FE-27 (bind flow), FE-05 (local index storage)
- **Description**: Local index `page_url → conversation_id` (chrome.storage.local, per profile). Vào lại URL đã có conversation → tự `POST /ai/conversations/{id}/bind` với `reading_session_id` mới + `page_url`; thành công → tiếp tục hội thoại cũ. SPA đổi URL → URL mới = ngữ cảnh mới (session cũ vẫn tra cứu được từ web 5f). 2 tab cùng URL = 2 ngữ cảnh độc lập.
- **Scenarios**: `400 TAB_CONTEXT_MISMATCH` → bỏ qua auto-rebind, tạo session mới, KHÔNG force; `409 CONVERSATION_BUSY` → modal chờ; `503` → banner retry thủ công; URL chưa từng vào → session mới không bind.
- **Acceptance**: thoát tab/trình duyệt rồi vào lại đúng URL → hội thoại cũ tiếp tục không mất turn; auto-rebind không bao giờ tự đổi `page_url` để ép khớp.
- **Delivery note (2026-12-08)**: triển khai đầy đủ — xem hàng FE-35 trong bảng delivery phía trên. Bind service này cũng chính là phần bind/rebind của FE-27 mà Spec v2 giữ lại trong extension. 2 tab cùng URL = 2 session độc lập (mỗi tab `reading_session_id` riêng; rebind chỉ xảy ra khi session của tab CHƯA có conversation). URL chưa từng vào → `no-history`, không bind.

### [FE-36] Quiz UX v2 — Toast, Selection-Gen, Auto-Gen (Spec v2 mới) — ✅ **done 2026-12-08**
- **Feature Reference**: FE Spec v2 §4.4; quyết định owner: card client-side
- **Dependencies**: FE-13 (quiz engine), FE-33 (toast), FE-34 (chat surface)
- **Description**: (1) Nút "Gen quiz" trong chat surface — gen từ context trang; (2) gen từ đoạn bôi đen — `page_text` = selection (BE yêu cầu ≥20 từ; ngắn hơn → disable + hint); (3) **Auto-gen theo dwell + tiến độ cuộn — setting mặc định TẮT** (web 5c), tối đa 1 lần tự gen/bài/phiên. Quiz pop-up dạng TOAST như nút nhanh; trong session chat quiz hiển thị **card client-side** tham chiếu `quiz_id` (KHÔNG phải message BE — BE không có API append message); dữ liệu thật ở `GET /quiz`.
- **Scenarios**: submit 1 lần (`400 QUIZ_ALREADY_SUBMITTED` → review view); Privacy Mode quiz Redis TTL 30 phút → `404` → "This quiz is no longer available"; auto-gen bị tắt giữa phiên → không gen thêm bài mới, bài đã gen vẫn dùng được.
- **Acceptance**: quiz xuất hiện dạng toast + card trong session; card hiển thị đúng dữ liệu quiz history sau reload; auto-gen không chạy khi setting tắt (mặc định).
- **Delivery note (2026-12-08)**: triển khai đầy đủ — xem hàng FE-36 trong bảng delivery phía trên. Nút "Gen quiz" trong chat surface chính là trigger header FE-13 (page context ≥300 từ); FE-36 bổ sung quiz turn client-side vào luồng chat + QuizToast cho selection-gen (≥20 từ, BE min) + auto-gen theo dwell (`auto_quiz_enabled` default TẮT — toggle web đến FE-38). Card trong chat fetch live `GET /quiz/{id}` (đúng dữ liệu sau reload); 400 `QUIZ_ALREADY_SUBMITTED` → review/resync; Privacy TTL 404 → "không còn khả dụng".

### [FE-37] Extension Token Handoff (Spec v2 mới)
- **Delivery note (2026-12-09)**: triển khai đầy đủ - xem hàng FE-37 trong bảng delivery phía trên. Bước Auth là BƯỚC ĐẦU của wizard (resume đúng bước; fresh install bắt đầu ở auth); handoff chỉ xảy ra sau một hành động đăng nhập thành công của user - KHÔNG handoff tự động khi tải trang; `externally_connectable` chặn sẵn origin lạ ở tầng Chrome, worker vẫn validate lại sender (defense-in-depth); ở chế độ dev `X-User-ID` backend không đăng ký `/auth/*` - flow handoff chỉ hoạt động khi BE chạy với auth bật.
- **Feature Reference**: FE Spec v2 §2.6 (web-dashboard.md) + §5 Bước Auth (extension-surfaces.md); quyết định owner: deep-link Web Portal
- **Dependencies**: FE-03 (auth client), FE-01 (`externally_connectable`)
- **Description**: Onboarding bước Auth → mở tab Web Portal `/login`. Sau sign-in, portal phát `{type: 'READHEAD_TOKEN_HANDOFF', access_token, refresh_token, expires_in}` qua `chrome.runtime.sendMessage(EXTENSION_ID, …)` (manifest `externally_connectable.matches`: origin portal). Extension nhận → access in-memory, refresh vào `chrome.storage.local`, verify `GET /users/me`, tiếp tục wizard. Fallback: portal route `/connect-extension#…` + trang handoff `chrome-extension://<id>/handoff.html` đọc fragment, đóng tab. Nút "Kết nối với extension" trên Trang chủ cho case cài extension sau khi login.
- **Scenarios**: extension chưa cài → portal ẩn handoff UI; message từ origin lạ → bỏ im lặng (validate sender); handoff lặp → idempotent (ghi đè state); ~~logout web không thu hồi phiên extension (2 client độc lập)~~ — sai: handoff dùng chung phiên server với portal (xem amendment L8 dưới).
- **Amendment L8/L3 (2026-12-16)**: cùng kênh `externally_connectable` nhận thêm `READHEAD_LOGOUT {user_id, reason}` (portal logout / xóa tài khoản / đặt mật khẩu lần đầu → extension đăng xuất cục bộ nếu cùng tài khoản; tài khoản khác → bỏ qua) và `READHEAD_SETTINGS_CHANGED` (worker làm mới cache settings). Handoff tài khoản khác → worker xóa dữ liệu tài khoản cũ rồi mới ghi identity mới. Nút Đăng xuất ở header khung chat (local-only). Settings còn làm mới ở alarm 15 phút, `runtime.onStartup`, mỗi lần worker thức và `tabs.onActivated` (≤1 lần/phút). Code: `background/accountSync.ts`, `externalHandoff.ts`, `useAuthStore.watchIdentityChanges`, `web/auth/extensionHandoff.notifyExtension*`.
- **Acceptance**: đăng nhập trên web → extension có session không cần gõ lại mật khẩu; token không bao giờ log; `externally_connectable` không nhận origin ngoài portal.

### [FE-38] Web Portal Restructure — Trang Chủ + 7 Sub-Pages (Spec v2 mới)
- **Delivery note (2026-12-09)**: triển khai đầy đủ - xem hàng FE-38 trong bảng delivery phía trên. Redirect sau login: user → `/` (Help Center), admin → `/admin`; `/dashboard/history` cũ → redirect `/dashboard` (history là section trong dashboard §4.2). Quyết định scope: nhóm **"Quyền truy cập"** trong `/settings` ship dạng read-only stub trong FE-38 (hiển thị đúng 4 trạng thái field) — interactivity (PATCH từng checkbox + gaze consent full) là FE-38→FE-39 theo phương án A của owner; card "Kết nối với extension" đã chuyển từ Dashboard về Trang chủ đúng §3. Web copy hiện hardcoded tiếng Việt (nhất quán với các trang FE-20/21/22 đã có) — i18n namespace `web.*` có sẵn trong locales khi cần local hóa; theme dùng ThemeProvider FE-02 (persist local), `ui_language` PATCH sync full cho extension.
- **Update (2026-12-11, validation F01 F-R4/F-R2/F-R5)**: **auth pages (/login, /register, /verify-email, /forgot-password, /reset-password, /oauth callback) đã i18n hóa hoàn toàn** qua `web.auth.*` (locale vi/en mở rộng: labels, hints, byte-note, verify/forgot/reset/oauth, errors) + toggle VI/EN (`AuthLanguageToggle`) trên mọi auth page; `VALIDATION_ERROR` quy kết theo BE `field`; nút hiện/ẩn mật khẩu trên cả 2 form. Các trang dashboard/admin còn hardcoded tiếng Việt (khác scope F01).
- **Feature Reference**: FE Spec v2 §A (web-dashboard.md viết lại 2026-12-07)
- **Dependencies**: FE-20 (analytics logic tái dùng), FE-22 (help content tái dùng), FE-26 (quiz views tái dùng), FE-21 (admin tái dùng)
- **Description**: Tái cấu trúc portal: (1) **Trang chủ `/`** = Help Center (hướng dẫn tính năng + config, search + empty state, offline fallback, version-drift banner, nút "Kết nối extension" FE-37); (2) **Trang cá nhân 7 sub-page**: `/account` (profile + đổi email/password + badge verified + xóa tài khoản), `/dashboard` (số liệu + lịch sử web + AI usage + Domain Insights + Export notes/GDPR), `/settings` (BYOK + trình bày + persona + explanation level + dwell + gaze + auto-quiz + re-render + quyền truy cập + privacy 4 mục + Privacy Center), `/preferences` (theme + UI language), `/highlights`, `/conversations`, `/quiz`; (3) **Admin `/admin`**: users + telemetry + feedback (redirect sau login nếu role admin). Hydration gate settings giữ nguyên; skeleton/empty/error states theo §6.
- **Scenarios**: settings `409 SETTINGS_VERSION_CONFLICT` → refetch + dialog chọn; đổi email grace USR-03 copy; export partial-failure → dừng + notice + retry; conversations list trả đủ `PageData` counters (`page/page_size/total_pages` — BE `paginate()` live).
- **Acceptance**: mọi chức năng của cấu trúc 14-route cũ có chỗ tương ứng trong 7 sub-page + admin; redirect đúng sau login (admin → `/admin`); help search/offline/version-drift hoạt động.

### [FE-39] Permission Access Panel — Checkbox Tổng Hợp (Spec v2 mới)
- **Delivery note (2026-12-09)**: triển khai đầy đủ - xem hàng FE-39 trong bảng delivery phía trên. Đặt trong `src/web/pages/settings/PermissionAccessSection.tsx`, nhúng vào `/settings` thay cho stub read-only của FE-38; gaze consent card giữ ở shell `SettingsPage` (cả toggle dwell/gaze ở nhóm "Hỗ trợ chủ động" VÀ checkbox tổng hợp đều ghi cùng field — sync qua TanStack cache nên luôn nhất quán); `RevokeConsentDialog` tách thành export dùng chung từ `PrivacySections.tsx`.
- **Feature Reference**: FE Spec v2 §4.3 "Quyền truy cập" (phương án A — owner chốt)
- **Dependencies**: FE-38 (settings sub-page)
- **Description**: Nhóm checkbox trong `/settings`: ☑ đọc nội dung trang (disabled, luôn bật khi extension bật) · ☐ thời gian đọc/lịch sử → `dwell_tracking_enabled` · ☐ camera gaze → `gaze_assist_enabled` (bật lần đầu → consent card + hướng dẫn `getUserMedia`) · ☐ cá nhân hóa → `personalization_consent`. Mỗi checkbox ghi settings tương ứng qua PATCH + sync; trạng thái phản ánh giá trị hiện tại (hydration gate).
- **Scenarios**: gaze bật khi Privacy Mode ON → engine pause (không mâu thuẫn, chỉ pause); consent tắt → prompt "Delete personalization-related data?" chỉ deep-link; checkbox disabled khi đang PATCH.
- **Acceptance**: 4 checkbox map đúng 4 settings field; không có quyền nào mới ngoài 4 field đã có; UI hiển thị đúng trạng thái sau sync từ thiết bị khác.

### [FE-40] Pretext Reader Overlay — Feasibility Spike (Spec v2 mới, EXPERIMENTAL)
- **Delivery note (2026-12-09)**: **KẾT QUẢ SPIKE: GO** — mọi tiêu chí đo thật trong Chromium, chi tiết số liệu + quyết định ghi tại **ADR-20** (mục "Spike outcome (FE-40, 2026-12-09)"). Code spike: `src/spike/pretext/` (articles/bionic/harness/overlay), bundle độc lập `vite.spike.config.ts` → `dist-spike/` (gitignored, không đụng 2 build chính), runner `scripts/spike-pretext.mjs`, chạy lại bằng `npm run spike:pretext`, kết quả JSON `.test-reports/spike-pretext-results.json`. `@chenglou/pretext@1.0.0` là **devDependency** — chuyển sang `dependencies` khi task Reader overlay đầy đủ bắt đầu. Quy tắc bắt buộc đã rút ra cho task overlay: (a) luôn `document.fonts.load(font, sampleText)` + `clearCache()` trước `prepare()`; (b) nghe DPR change → `clearCache()` + re-prepare; (c) setLocale theo ngôn ngữ article, không dựa `<html lang>`; (d) vẽ từng line pretext tính (`white-space: pre`), không cho browser re-wrap span; (e) RTL vẽ cả đoạn 1 element có `direction`, pretext chỉ cung cấp height/lineCount.
- **Feature Reference**: FE Spec v2 §4.3 "Re-render"; `https://github.com/chenglou/pretext`
- **Dependencies**: FE-02 (design tokens); độc lập BE
- **Description**: Spike xác định hướng re-render: Reader overlay (Shadow DOM) render lại bài đọc bằng `@chenglou/pretext` (text measurement canvas không reflow) với OpenDyslexic + bionic bolding. Tiêu chí go/no-go (bám pattern TASK-GZ-001): (1) line-break của overlay khớp browser ≤ 1px trên 5 bài test (Medium, Wikipedia, NYTimes, tiếng Việt dài, RTL); (2) CPU render < 50ms/1000 từ; (3) font-load sync (`document.fonts.load`) không gây flash sai đo. **Đạt** → xây Reader overlay đầy đủ (toggle ở 5c, chọn font/cỡ/line-spacing từ `AccessibilityProfile`). **Không đạt** → fallback: giữ FE-09 (inject span non-destructive) làm phương án chính.
- **Scenarios**: trang thiếu `lang` → pretext đo sai font fallback (caveat README) → spike phải set lang từ article; zoom/DPI thay đổi → `clearCache()` + re-prepare; emoji/macOS DPR caveat.
- **Acceptance**: ADR ghi kết quả spike + quyết định go/no-go; nếu go — overlay hoạt động không phá layout host, tắt được tức thì.

### [FE-41] Popup Đơn Giản Hóa (Spec v2 — thay phần Popup của FE-15) — ✅ **done 2026-12-08** (triển khai cùng FE-15; xem matrix FE-15)
- **Feature Reference**: FE Spec v2 §2 (extension-surfaces.md); quyết định owner chốt cứng
- **Dependencies**: FE-05 (master switch storage), FE-01 (manifest)
- **Description**: Popup chỉ có: (1) **Master switch Bật/Tắt extension** (device-local `chrome.storage.local`); (2) **Nút "Đi tới trang chủ"** mở Web Portal tab mới (`VITE_WEB_PORTAL_URL`). BỎ: 4 master toggles, sync status, usage badge, nút "Open Side Panel". TẮT → tháo toàn bộ in-page surfaces, hủy AI requests không replay, phục hồi typography host.
- **Scenarios**: toggle giữa stream → stream hủy, partial text vẫn ghi vào session chat (best-effort BE normal mode); bật lại → surfaces gắn lại theo tab active; offline → toggle vẫn hoạt động (local).
- **Acceptance**: popup chỉ render 2 thành phần; tắt extension để lại trang web nguyên trạng trong < 200ms; không còn nút/setting nào khác trong popup.

### [FE-43] Re-render trang trên @chenglou/pretext (BE-38, ADR-024) — ✅ **done 2026-12-18**
- **Feature Reference**: owner decision 18/12 — thay thế hoàn toàn cơ chế FE-09 (span-injection auto-apply) bằng pretext Reader overlay on-demand; toàn bộ tham số pretext đưa vào Settings verbatim (KHÔNG map lên `accessibility_profile`).
- **Dependencies**: FE-40 (spike GO 6/6), BE-38 (`rerender_enabled` + `rerender_config`), FE-07 (`shadowRoot.ts` overlay host).
- **Description**:
  - **BE contract**: `RerenderConfig` (`src/shared/types/settings.ts`) + defaults/merge helper `src/shared/services/rerenderConfig.ts` (`resolveRerenderConfig` hydrate sạch record pre-BE-38).
  - **Settings UI**: section "Re-render trang" — master switch "Bật Re-render"; khi OFF các hàng con khóa (pattern indent + rail như Trợ giúp chủ động): phông (OpenDyslexic/sans/serif), cỡ chữ 12–28, giãn ký tự -0.5–4, giãn dòng (preset 1.5/1.75/2.0), bionic + độ đậm 0.1–0.6, bề rộng cột 320–800, ngắt từ (normal/keep-all). Mỗi PATCH gửi FULL merged config; input ngoài miền bị chặn inline (F09-C2). Labels thêm vào `ConflictResolverModal`.
  - **Extension**: `PretextOverlay.ts` — closed Shadow DOM per overlay host, vẽ TỪNG DÒNG theo pretext (`white-space: pre`, KHÔNG bao giờ để browser re-wrap), bionic qua rich-inline (`bionicItems`, ratio từ config), kỷ luật bắt buộc: `setLocale` per page, `document.fonts.load` + sampleText TRƯỚC `prepare()` rồi `clearCache()`, DPR/zoom → clearCache + re-run, màu chữ lấy từ computed style của paragraph gốc (dark-mode safe), RTL paragraph bị skip, tắt = gỡ host + khôi phục `visibility` (0 DOM struct change). `RerenderButton.tsx` — pill nổi góc TRÁI dưới (chip proactive giữ góc phải), trong shadow overlay, chỉ hiện khi master ON; bấm mới render, pending khóa nút. SPA navigation / master OFF → detach tức thì. `AccessibilityRenderer` chỉ còn `selfHeal()` dọn span mồ côi thế hệ cũ.
  - **Dọn dẹp**: `accessibilityPrefs.ts` + `STORAGE_KEYS.accessibility` + mirror trong `useSettingsStore` bị XÓA (không còn consumer); `@chenglou/pretext` chuyển từ devDependency sang dependency (bundle chỉ vào content script — `dist-web` đã verify sạch pretext).
- **Scenarios**: master OFF → pill ẩn + hàng con khóa; ON → pill hiện, bấm → overlay vẽ, bấm lần nữa → tắt; đổi config rồi bấm lại → re-render theo config mới; zoom/DPR đổi → re-run tự động trong phiên đang bật; blacklist/canvas-first → bấm pill không có tác dụng.
- **Acceptance**: 1054/1054 tests (15 test mới: PretextOverlay logic + RerenderButton; SettingsPage +3), `tsc --noEmit` sạch, `build:web` + `build:extension` xanh, pretext chỉ nằm trong dist-extension.
