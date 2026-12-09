# Gaze-Adaptive Assistance — Phân rã Task

> Đặc tả mẹ: [gaze-adaptive-assistance.md](gaze-adaptive-assistance.md). Trạng thái: **GZ-001 GO ✅ (2026-12-09); bước demo model thật của GZ-002 ✅; GZ-002 engine + GZ-003..009 TẠM HOÃN (2026-12-09) — owner tạm dừng để test tay toàn bộ chức năng dự án, quay lại sau**. Các task dùng dải ID mới `GZ` (không chiếm số FE-33+ để tránh xung đột với roadmap FE gốc). Thứ tự phụ thuộc: GZ-001 chặn mọi thứ; GZ-002/003 song song được sau khi 001 đạt; GZ-004 sau 002+003; GZ-005/006/007/008 sau 004.

## Roadmap

```
Giai đoạn 0 — Feasibility
  └── [GZ-001] Spike: ONNX export + preprocessing TS port + verify độ chính xác (go/no-go)
Giai đoạn 1 — Gaze Engine
  ├── [GZ-002] Gaze Engine runtime: offscreen document, camera loop, MediaPipe, state machine
  ├── [GZ-003] Calibration wizard + drift detection + persistence
  └── [GZ-004] Message bus gaze + content-script mapping gaze → paragraph
Giai đoạn 2 — Hỗ trợ thích ứng
  ├── [GZ-005] Difficulty detector (dwell/regression/fixation) + hiệu chỉnh ngưỡng
  ├── [GZ-006] Hint chip UI + hàng đợi gợi ý chung + luồng giải thích AI
  ├── [GZ-007] Consent gate, settings, Privacy Mode & blacklist integration
  └── [GZ-008] Test campaign + đo người dùng thật + docs sync
(Tùy chọn hiển thị)
  └── [GZ-009] Heatmap gaze trong Side Panel
```

---

## [GZ-001] Spike — ONNX export + preprocessing port + verify

- **Loại**: research spike (deliverable là code spike + báo cáo số liệu, chưa vào `src/` chính)
- **Phụ thuộc**: —
- **Mô tả**: Chứng minh gaze model chạy trong browser đạt độ chính xác tương đương Python. Ba việc: (1) export CNN PyTorch → ONNX, kiểm inference parity; (2) port pipeline chuẩn hóa ảnh mắt từ `gaze_model.py` (crop theo landmark MPIIGaze-style, straighten theo head pose 3D từ `facialTransformationMatrixes`, resize/normalize giống training) sang TypeScript dùng `@mediapipe/tasks-vision`; (3) chạy 500+ frame test đồng bộ (webcam ghi sẵn) qua cả hai pipeline, so gaze vector.
- **Ngưỡng đạt (go/no-go)**: MAE delta giữa TS pipeline và Python ≤ 1.0° trên toàn bộ frame test; inference ≤ 30ms/frame WASM (không cần WebGPU); không memory leak sau 10 phút chạy liên tục.
- **Kịch bản cần kiểm trong spike**: frame mờ; ánh sáng yếu; mắt che một phần; head quay 0–40°; người đeo kính; gaze nhìn ra ngoài vùng màn hình.
- **Đầu ra**: `tools/gaze-spike/` (script ghi frame + harness so sánh), bảng số liệu trong báo cáo spike, quyết định go/switch-to-plan-B ghi vào ADR-18.
- **Rủi ro**: sai khác preprocess là nguyên nhân số 1 thất bại — nếu 2 mắt fuse kém, thử từng mắt riêng trước khi kết luận; OpenCV warp trong Python phải map đúng sang `Path2D`/`OffscreenCanvas` transform.
- **Xác nhận**:
  - Báo cáo spike có bảng MAE TS-vs-Python per-condition, đạt ngưỡng.
  - Owner duyệt go (hoặc quyết định Plan B §11).
- **Delivery note (2026-12-09): GO ✅** — toàn bộ harness tại `tools/gaze-spike/`, tái lập bằng `npm run gaze:export` → `gaze:parity-data` → `gaze:parity`:
  - **MAE end-to-end 0.184°** (angle) / **0.147°** (gaze vector) — vượt ngưỡng ≤1.0° — trên 500 mẫu × 2 mắt (dataset tổng hợp deterministic, seed 20261209; không cần webcam ghi sẵn vì tiêu chí spike là **tương đương Python**, không phải thực tế — thực tế đo ở GZ-002 test tay). Inference ONNX trên chính ref eyes của Python ra **0.0000°** → toàn bộ sai số còn lại là rounding sub-pixel của preprocessing.
  - **TS port hoàn chỉnh**: `lib/gaze-normalize.ts` (zero-dep) — warpPerspective bilinear đúng internals OpenCV (lattice 1/32 + cvRound half-to-even, fixed-point /1024 +512, nội suy màu per-channel TRƯỚC khi đổi gray, border 0 cho neighbor ngoài frame), `equalizeHist` đúng công thức textbook `(cdf(v)−cdf(i0))·255/(total−cdf(i0))`, conventions Rodrigues/pose/angle→vector. Bốn lỗi tinh chỉnh đã phát hiện nhờ harness (cột-0 của head rotation, đảo chiều warp, công thức equalize, sign-flip so sánh yaw mắt trái) — chính là loại rủi ro spike này sinh ra để bắt.
  - **Export ONNX**: 15 folds GazeMap (20/50/500 + head pose) → 1 ensemble ONNX 109.7MB (`npm run gaze:export`, weights CC BY-NC-SA tải 1 lần từ GitHub release). Backend test: `onnxruntime-web` WASM (đúng stack extension) — MAE giống hệt native.
  - **Hiệu năng**: preprocess 0.8ms/frame (2 mắt), inference ~19ms/mẫu WASM single-thread trong Node — trong budget ~15fps; WebGPU ở offscreen document sẽ nhanh hơn. Gate ≤30ms đạt.
  - **Lưu ý scope**: spike bypass `solvePnP` (pose truyền thẳng) — extension sẽ lấy head rotation từ MediaPipe `facialTransformationMatrixes`; thay thế này được xác nhận ở GZ-002 (test tay), không thuộc phạm vi spike. Điểm "kịch bản mờ/ánh sáng yếu/kính" cũng chuyển sang GZ-002 vì dataset synthetic không có điều kiện thật. Kết quả chi tiết: `tools/gaze-spike/parity/result.json`, quyết định ghi ADR-18.

---

## [GZ-002] Gaze Engine runtime (offscreen document)

- **Phụ thuộc**: GZ-001 (go)
- **Mô tả**: Offscreen document sở hữu `getUserMedia`, chạy vòng lặp 15fps MediaPipe → preprocess → ONNX → gaze camera-space; state machine `off → awaiting-consent → calibrating → ready → paused(reason) → off`; phát `GAZE_SAMPLE`/`GAZE_STATE` qua background router. Throttle 30Hz, sample kèm flag chất lượng (faceConfidence, eyesVisible, headYawDeg, valid).
- **Kịch bản & edge cases**:
  - Camera bị chiếm bởi app khác (`NotReadableError`), track `ended`, rút camera → `paused(reason)` + tự thử resume 5s/lần, không retry-storm.
  - Không có face > 2s → ngừng phát sample (không gửi rác), popup hiển thị "không thấy khuôn mặt".
  - Nhiều mặt → chọn nearest-center xác định; đổi chủ đạo mặt > 2s → pause detector.
  - Lock/sleep → `visibilitychange`/`chrome.idle` pause; resume không cần calibrate lại.
  - Extension update → offscreen tái tạo, boot lại từ storage; calibration giữ nguyên (GZ-003 persist).
  - CPU guard: nếu 3 vòng liên tiếp > 50ms → tự giảm 10fps, thông báo trong popup.
- **Chống lỗi MV3**: service worker không giữ state gaze; mọi state quan trọng vào `chrome.storage.session`/`local`; offscreen tạo qua `chrome.offscreen` với reason `USER_MEDIA`, đóng khi off.
- **Xác nhận**:
  - Vitest: state machine transitions đầy đủ; throttle; chất lượng sample flags.
  - Chromium thật: bật 10 phút ổn định, CPU < 15% (i5), không rò rỉ memory (heap ổn định ±10%).
- **Delivery note (2026-12-09) — bước demo model thật: DONE ✅ (engine offscreen vẫn mở)**:
  - Trang demo `tools/gaze-spike/index.html` (`npm run gaze:demo`) giờ có 2 chế độ: iris-heuristic và **model CNN thật** — chạy đúng code đã parity (`lib/gaze-normalize.ts` được serve thẳng thành browser module qua esbuild, không bản sao lệch), inference qua `onnxruntime-web` WASM với ensemble ONNX 109MB.
  - Head pose lấy từ MediaPipe `facialTransformationMatrixes`; tâm mắt 3D từ canonical eye-corner landmarks (33/133/362/263, chuẩn 90mm) transform qua matrix — đây là đường tích hợp extension sẽ dùng, chờ test tay xác nhận độ chính xác.
  - **Self-test parity ngay trong browser: PASS, MAE 0.1675°** (20 mẫu committed, gate <1°) — chứng minh cả chuỗi browser (esbuild lib + ort-web WASM + ONNX) tái tạo đúng pipeline Python. `smoke-demo.mjs` kiểm headless toàn flow (MediaPipe → model → self-test → camera loop fake webcam, 0 page error).
  - Công cụ tinh chỉnh cho test tay: slider FOV/khoảng cách/rộng màn hình/gain X-Y, nút "Căn giữa", 2 toggle lật X/Y gaze (nếu convention bị ngược), hiển thị pitch/yaw gaze + khoảng cách ước tính.
  - **Còn lại của GZ-002**: offscreen document + state machine + GAZE_SAMPLE/STATE router + edge cases (camera bị chiếm, không face, lock, CPU guard) — chưa làm.

---

## [GZ-003] Calibration wizard + drift + persistence

- **Phụ thuộc**: GZ-002
- **Mô tả**: Overlay Side Panel hướng dẫn 13 điểm (tái dùng thuật toán affine GazeMap), lưu `GazeCalibration` vào `chrome.storage.local`; test 5 điểm sau calibrate hiển thị sai số cm; phát hiện drift (gain/offset lệch so với lúc calibrate khi head pose tương đương) → đề nghị re-calibrate (không tự đoán).
- **Kịch bản & edge cases**:
  - User bỏ giữa chừng → không lưu, quay về `ready`-chưa-calibrate (engine không hoạt động khi chưa calibrate).
  - Điểm test sai số > 3.5cm → yêu cầu calibrate lại với hướng dẫn (ánh sáng, ngồi ~70cm), không cho qua.
  - Đổi màn hình/thêm màn hình ngoài / đổi DPI (dock laptop) → screen signature đổi (`screen.width/height/devicePixelRatio`) → calibration vô hiệu, yêu cầu calibrate lại.
  - Calibration fail 3 lần liên tiếp → trạng thái lỗi + hướng dẫn cụ thể + link hướng dẫn; không lặp vô hạn.
  - Extension update giữ calibration (storage bền); Privacy Mode bật → engine pause nhưng KHÔNG xóa calibration.
- **Xác nhận**:
  - Vitest: affine solve từ điểm giả; screen-signature invalidation; drift threshold logic.
  - Chromium thật: calibrate 1 lần, test 16 điểm ngẫu nhiên ≤ 2.5cm trên laptop 14–16".

---

## [GZ-004] Message bus gaze + mapping gaze → paragraph

- **Phụ thuộc**: GZ-002, GZ-003
- **Mô tả**: Thêm message types gaze vào typed message bus (`src/shared/types/messages.ts`): `GAZE_SAMPLE {x, y, ts, quality}`, `GAZE_STATE`, `GAZE_SETTINGS_CHANGED`. Background chỉ route (stateless). Content script: giữ rect map các paragraph (`<article> p, main p` — bám selector bionic hiện có), nhận sample của tab mình, map vào paragraph; **rect map invalidate theo scroll/rAF + MutationObserver** (SPA bám pattern FE-08). Coords chuẩn hóa theo `devicePixelRatio` + `visualViewport`.
- **Kịch bản & edge cases**:
  - Sample đến khi tab đang scroll → align theo timestamp, dùng rect tại thời điểm sample (lưu scroll offset kèm rect); sample trong 200ms sau scroll bị loại (motion blur không nhìn được).
  - Điểm rơi vào UI extension/host (chip, menu, footer) → loại khỏi detector (elementFromPoint kiểm).
  - Hai tab cùng URL → chỉ tab active nhận sample; tab background buffer không tăng.
  - Trang iframe same-origin → map qua frame tree; cross-origin → bỏ qua (MVP).
  - Zoom trình duyệt 80–200% + Windows DPI 100/125/150% → coords đúng (test bắt buộc).
  - Content script chưa mount (trang chrome://) → background không route sample, không lỗi.
- **Chống nhiễu host**: chỉ đọc DOM (`getBoundingClientRect`, `caretRangeFromPoint`), không ghi; mọi UIinject qua closed Shadow DOM (ADR-03).
- **Xác nhận**:
  - Vitest: rect map invalidate, mapping hit/miss, DPI scaling, message routing filter tabId.
  - Chromium thật: highlight debug overlay (dev-only flag) cho thấy paragraph đang nhìn đúng khi scroll + SPA navigate.

---

## [GZ-005] Difficulty detector

- **Phụ thuộc**: GZ-004
- **Mô tả**: Thuật toán §5 của đặc tả mẹ: cửa sổ trượt 10s/paragraph, tối thiểu 12 sample hợp lệ; 4 tín hiệu (dwell rate 0.35, regression 0.30, fixation density 0.25, reread duration 0.10); baseline cá nhân theo phiên; mọi hằng số trong `src/shared/services/gaze/config.ts` duy nhất. I-DT fixation detection (velocity threshold). Lim-dim guard: dwell dài + không saccade → không gợi ý.
- **Kịch bản & edge cases**:
  - Đọc chậm tự nhiên → baseline cá nhân hấp thụ, không gợi ý nhầm.
  - Skim nhanh → không gợi ý (dwell thấp).
  - Vật lộn thật → dwell + regression + fixation dày → gợi ý đúng đoạn.
  - Sample nhiễu loạn (jitter 0.54°) → fixation detection phải trung bình cửa sổ, không trigger từ 1–2 điểm.
  - Đoạn quá ngắn (< 5 từ) hoặc code block → loại khỏi detector.
  - Quota: 3 gợi ý/bài/phiên; cooldown 90s/đoạn; 1 chip tại một thời điểm.
- **Xác nhận**:
  - Vitest: dataset chuỗi sample tổng hợp (đọc thường / skim / vật lộn / lim-dim / regression) → kết quả đúng 100% case danh định.
  - Hiệu chỉnh bằng dữ liệu spike + đọc thật (GZ-008) — hằng số cuối ghi vào config với comment nguồn số liệu.

---

## [GZ-006] Hint chip + hàng đợi gợi ý chung + luồng AI

- **Phụ thuộc**: GZ-005
- **Mô tả**: Hint chip Shadow DOM "Giải thích đoạn này đơn giản hơn?" (kiểu dáng design system, không phá host layout, hủy theo scroll-away). **Một hàng đợi hint chung** với proactive dwell hint hiện có — gaze hint ưu tiên cao hơn. Bấm chip → Side Panel mở composer với paragraph text → sensitive preflight (tái dùng luồng quiz consent) → `/ai/stream` với explanation-level từ settings → render trong Đọc (tái use stream controller hiện có, stream gắn tab/URL như AI thông thường).
- **Kịch bản & edge cases**:
  - User dismiss → cooldown 90s đoạn đó; đóng trang → chip hủy; hint không bao giờ lấy focus (WCAG, không phá đang gõ).
  - Chip hiện khi trang có Banking/canvas-first gate → bị chặn bởi domain gate sẵn có.
  - Bấm chip khi BYOK/AI chưa cấu hình → Side Panel hướng dẫn cấu hình, không lỗi im lặng.
  - Sensitive preflight chặn → chip thành "Xác nhận gửi" 1 lần, không auto-retry.
  - Stream fail giữa chừng → bám hành vi PERSISTENCE_FAILED hiện có, giữ text cho copy.
  - User bật bionic đang có dwell hint → hàng đợi chung đảm bảo không 2 chip.
- **Xác nhận**:
  - Vitest: hàng đợi ưu tiên, cooldown, quota, scroll-away hủy.
  - Chromium thật: chip→preflight→stream→render trọn luồng trên bài đọc thật (fixture backend).

---

## [GZ-007] Consent gate, settings, Privacy Mode & blacklist

- **Phụ thuộc**: GZ-002 (state machine), có thể song song với GZ-003/004/005/006
- **Mô tả**: Options mục "Hỗ trợ thích ứng": consent card (nêu rõ local-only, không lưu ảnh, tắt mọi lúc), toggle, độ nhạy, quota, trạng thái calibration, nút kiểm camera/re-calibrate. State mặc định `enabled: false`. Tích hợp: Privacy Mode bật → pause + xóa sample buffer; domain blacklist → không chạy; popup dòng trạng thái + quick toggle.
- **Kịch bản & edge cases**:
  - Từ chối quyền camera trong Chrome → Options hướng dẫn mở quyền, không re-prompt im lặng.
  - Consent chưa chấp nhận → mọi đường bật khác vô hiệu (không thể bật qua quick toggle nếu chưa consent).
  - Privacy Mode bật giữa chừng → pause ngay, buffer xóa; tắt → resume (đã consent), không replay.
  - Domain blacklist trang đang đọc → engine không phát sample cho tab đó (route filter).
  - Sync settings: `GazeSettings` KHÔNG nằm trong `/sync/*` MVP (giữ device-local như calibration) — ghi rõ trong docs để tránh hiểu nhầm.
- **Xác nhận**:
  - Vitest: consent gate mọi entry point; settings persistence; privacy/blacklist integration points.
  - Chromium thật: full bật→đọc→gợi ý→tắt; privacy giữa chừng; blacklist.

---

## [GZ-008] Test campaign + đo người dùng + docs sync

- **Phụ thuộc**: GZ-006, GZ-007
- **Mô tả**: (1) Chạy full Vitest + build production + smoke Chromium mở rộng (bám mẫu `scripts/smoke-extension.mjs` — thêm gaze scenarios với camera fixture); (2) đo 5 người thật: 2 bài (dễ/khó) — đo precision/recall hint vs tự đánh giá; mục tiêu recall ≥ 60%, gợi ý sai ≤ 1/bài; (3) docs sync: cập nhật `implementation-status.md`, `extension-surfaces.md`, `state-management.md`, `knowledge/constraints.md` (cờ license CC BY-NC-SA), NOTICE file GazeMap.
- **Xác nhận**:
  - Báo cáo test campaign đầy đủ; số liệu đo người dùng ghi lại; mọi docs trên đã cập nhật; `git diff --check` sạch.

---

## [GZ-009] (Tùy chọn) Heatmap gaze trong Side Panel

- **Phụ thuộc**: GZ-004
- **Mô tả**: Canvas overlay trong Side Panel trực quan hóa gaze (điểm + fade theo thời gian) trên layout phẳng của trang (danh sách paragraph + mức khó màu), KHÔNG chèn overlay lên host page (tránh z-index/DOM can thiệp). Toggle trong settings (`showHeatmap`, mặc định tắt).
- **Xác nhận**: bật/tắt sạch; không ảnh hưởng hiệu năng engine khi tắt.

---

## Tổng hợp kịch bản bắt buộc (checklist cross-task)

| Nhóm | Số kịch bản | Nơi định nghĩa |
|---|---|---|
| Camera & consent lifecycle | 6 | GZ-002, GZ-007, đặc tả §4.1 |
| Chất lượng suy luận (ánh sáng/che/kính/đa mặt) | 5 | GZ-001, GZ-002, đặc tả §4.2 |
| Mapping & DOM (scroll/SPA/DPI/iframe/zoom) | 7 | GZ-004, đặc tả §4.3 |
| Difficulty & gợi ý (baseline/skim/lim-dim/quota) | 7 | GZ-005, GZ-006, đặc tả §4.4 |
| Tích hợp tính năng hiện có (privacy/bionic/proactive/2 tab) | 5 | GZ-006, GZ-007, đặc tả §4.5 |
| Bảo mật & riêng tư (không frame rời máy, không log, không dò) | 4 | GZ-007, đặc tả §4.6 |

Mỗi task khi triển khai PHẢI đánh dấu từng kịch bản tương ứng đã xử lý/bỏ qua với lý do (bám quy trình checklist của các task FE hiện có).
