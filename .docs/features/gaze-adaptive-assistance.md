# Hỗ trợ đọc thích ứng bằng theo dõi ánh nhìn (Gaze-Adaptive Assistance)

> **Trạng thái: ĐÃ ĐẶC TẢ, CHƯA TRIỂN KHAI.** Tài liệu này là đặc tả + lộ trình triển khai cho tính năng đề xuất ngày 2026-12-05. Không có dòng code gaze nào tồn tại trong `src/` tại thời điểm viết. Xem [phân rã task](gaze-adaptive-tasks.md) và [implementation status](../development/implementation-status.md).

## 1. Tổng quan

### 1.1 Mục tiêu

Người dùng cho phép extension dùng **camera laptop** để ước lượng ánh nhìn (gaze) trong khi đọc. Hệ thống phân tích **cục bộ trên máy người dùng** các điểm nhìn `(x, y, t)` để phát hiện **đoạn văn khó** (đọc lâu bất thường, đọc đi đọc lại, dừng mắt dày), sau đó đề xuất **gợi ý phi gây nhiễu** — người dùng bấm mới gọi AI giải thích đoạn đó đơn giản hơn.

### 1.2 Nguyên tắc bất di bất dịch (không được vi phạm khi triển khai)

| # | Nguyên tắc | Căn cứ |
|---|---|---|
| P-01 | Frame camera **không bao giờ** rời khỏi máy; mọi suy luận chạy local (ONNX WASM/WebGPU). Không upload ảnh, không stream video đi đâu. | ADR-06, Rule 05 (AGENTS.md) |
| P-02 | **Không lưu ảnh**. Chỉ lưu gaze events `(x, y, t)` ẩn danh trong bộ nhớ phiên; tắt tab/mặt là mất. | P-01, BRS privacy |
| P-03 | Camera chỉ bật khi người dùng **bật tính năng một cách tường minh** và chấp nhận quyền `getUserMedia`; có công tắc tắt mọi lúc. | Consent gate |
| P-04 | Gợi ý luôn **thủ công**: hệ thống không bao giờ tự gọi AI. Mọi hành động AI cần một lần bấm của người dùng. | Quyết định MVP của owner |
| P-05 | Tính năng tự **tạm dừng trong Privacy Mode** và trên domain blacklist. | Consistency với proactive hints hiện có |
| P-06 | Không ảnh hưởng trang web: không sửa DOM host để đánh dấu đoạn (chỉ đọc `getBoundingClientRect`, `document.caretRangeFromPoint`). Shadow DOM cho mọi UI注入. | ADR-03 |

### 1.3 Phạm vi MVP — làm / không làm

**Làm (MVP):**
- Gaze engine client-side (ONNX) + calibration 13 điểm
- Map gaze → paragraph, phát hiện đoạn khó (dwell, regression, fixation density)
- Chip gợi ý thủ công "Giải thích đoạn này đơn giản hơn?" → `/ai/stream`
- Consent gate, toggle, settings (độ nhạy, ngưỡng), hoạt động với Privacy Mode
- (Tùy chọn hiển thị) heatmap gaze trong Side Panel để user tự xem

**Không làm (MVP — để sau):**
- Tự động gọi AI không cần bấm
- Gaze insight/thống kê dài hạn lên BE (`reading-insights` gaze metrics) — **dự kiến tương lai**, xem §9
- Eye tracking cỡ từ đơn lẻ (sai số phần cứng webcam ~1.9cm không cho phép)
- Eye tracking trong PDF viewer, iframe cross-origin, nền tảng ngoài Chromium

### 1.4 Nguồn tham chiếu kỹ thuật

- **GazeMap** (https://github.com/fammad/GazeMap) — gaze estimation từ webcam, CNN nhỏ huấn luyện trên MPIIGaze; chạy offline. **Code Apache-2.0; trained models CC BY-NC-SA 4.0 (phi thương mại)** — xem §10.
- MPIIGaze dataset: Zhang, Sugano, Fritz, Bulling (arXiv:1711.09017).
- MediaPipe Face Landmarker (`@mediapipe/tasks-vision`) — bản JavaScript chính thức, 478 điểm, có `facialTransformationMatrixes` cho head pose 3D.

## 2. Kiến trúc

### 2.1 Quyết định nền tảng (ADR-18)

Chạy gaze **client-side trong extension**: CNN export sang ONNX, chạy bằng `onnxruntime-web` (WASM, ưu tiên WebGPU khi có); face landmarks + head pose bằng MediaPipe JS. **Không** dùng companion app Python, **không** chạy trên BE.

Lý do & hậu quả xem [ADR-18](../architecture/decisions.md#adr-18-client-side-onnx-gaze-tracking-inside-the-extension). Rủi ro chính của hướng này: phải **tái tạo chính xác pipeline chuẩn hóa ảnh mắt** (crop theo landmark, straighten theo head pose, normalize theo MPIIGaze) vốn nằm trong Python — sai khác preprocessing làm sai lệch model. Do đó Giai đoạn 0 là **feasibility spike** với tiêu chí go/no-go rõ ràng (TASK-GZ-001). Nếu spike thất bại (< ngưỡng), kế hoạch quay về phương án dự phòng: local companion app kết nối WebSocket localhost (thiết kế dự phòng xem §11).

### 2.2 Phân công theo context extension

| Context | Trách nhiệm gaze |
|---|---|
| **Offscreen document** (chủ yếu) hoặc Side Panel | Sở hữu `getUserMedia` + video element; chạy vòng lặp 15fps: MediaPipe → preprocessing → ONNX → gaze vector; chạy calibration; **không render UI**. Offscreen document là nơi đúng cho MV3 vì service worker không có DOM/camera, và nội dung không cần hiển thị. |
| **Background service worker** | Router message gaze (`GAZE_SAMPLE`, `GAZE_STATE`, `CALIBRATE_*`); quản lý vòng đời offscreen document (`chrome.offscreen`); không giữ state lâu (worker có thể chết bất kỳ lúc nào). |
| **Content script** | Nhận gaze screen coords theo tab; map vào paragraph rects; chạy difficulty detector; hiển thị hint chip trong Shadow DOM; KHÔNG nhìn thấy frame camera, KHÔNG nhận ảnh. |
| **Side Panel** | UI calibration wizard, heatmap tùy chọn, trạng thái engine, nhận kết quả giải thích AI (tái dùng luồng Đọc hiện có). |
| **Options** | Consent gate, bật/tắt, độ nhạy, ngưỡng, trạng thái calibration, re-calibrate. |

### 2.3 Luồng dữ liệu

```
Camera (frame 640×480 @15fps, offscreen document)
  → MediaPipe FaceLandmarker (JS/WASM): 478 landmarks + head pose matrix
  → Preprocessing TS (port từ gaze_model.py): crop mắt trái/phải, straighten theo pose, normalize MPIIGaze
  → ONNX CNN: gaze vector (pitch, yaw) mỗi mắt → fuse 2 mắt
  → Calibration (affine 13 điểm, một lần khi bật): gaze camera-space → screen (x, y) px
  → Message bus: GAZE_SAMPLE {tabId, x, y, ts} (throttle ~30Hz, chỉ tab active)
  → Content script (tab active):
      1. (x, y) → paragraph nào chứa điểm (rect cache của <article>/<p>)
      2. Difficulty detector (window trượt 10s/đoạn): dwell rate, regression, fixation density
      3. Đoạn vượt ngưỡng → hint chip Shadow DOM ("Giải thích đoạn này đơn giản hơn?")
  → User bấm chip → Side Panel mở luồng giải thích:
      paragraph text → sensitive preflight (sẵn có) → POST /ai/stream (sẵn có) → render trong Đọc
```

### 2.4 Hiệu năng & tài nguyên

- Vòng lặp inference **15fps** (đủ cho reading analytics, tiết kiệm CPU); WASM ~5–15ms/frame cho CNN nhỏ + MediaPipe ~10–20ms → nằm dưới 1 core ở máy phổ thông.
- Chỉ chạy khi: (a) user bật, (b) tab active là trang đọc, (c) trang không bị blacklist, (d) không Privacy Mode, (e) trang tiêu điểm. Tab chuyển → ngừng gửi sample cho tab cũ (message bus có tabId).
- MediaPipe model + ONNX weights tải về dạng asset extension (bundle); MediaPipe WASM được load lazily lần đầu bật tính năng (bám pattern pdfjs-dist lazy của FE-24).
- Blob/thresh: sample buffer ring 120 giây trong bộ nhớ content script; không vượt quá; không persist.

## 3. Độ chính xác và giới hạn nhận thức

| Thông số | Giá trị kỳ vọng | Nguồn |
|---|---|---|
| Sai số góc (người lạ, không calibration) | ~5.0° (2 mắt fuse) | GazeMap LOPO eval |
| Sai số trên màn hình sau calibration | ~1.6° ≈ **1.9cm** trên laptop 16" (cùng phiên, 1 user) | GazeMap demo |
| Jitter frame-to-frame | ~0.54° | GazeMap demo |
| Head quay >30° | +1.4° MAE; calibration gain giảm ~45% nếu quay >20° khi calibrate | GazeMap robustness |
| Mắt bị che (30% trên) | +2.39° MAE | GazeMap robustness |

**Hệ quả thiết kế (bắt buộc):**
1. Độ phân giải hành vi là **đoạn/tiêu đề**, không phải từ. Tất cả ngưỡng phát hiện khó phải được thiết kế theo *cửa sổ điểm thống kê*, không tin từng điểm lẻ.
2. Detector phải **middleware hóa nhiễu**: bỏ qua sample khi face confidence thấp, mắt che, head quay >30°, chớp mắt (blink), nhìn ra ngoài màn hình (gaze ngoài training range).
3. Copy UI không được hứa quá: "gợi ý dựa trên cách bạn đọc", không hứa "biết chính xác bạn kẹt ở từ nào".
4. Calibration sống theo **tư thế ngồi**; thay đổi lớn (đổi ghế/bàn) → engine phát hiện drift (gain/offset lệch so với lúc calibrate) và đề nghị re-calibrate, không tự đoán.

## 4. Kịch bản chi tiết (Scenarios & Edge Cases)

Đầy đủ kịch bản đã được phân rã theo bề mặt ở [gaze-adaptive-tasks.md §Kịch bản](gaze-adaptive-tasks.md#5-kịch-bản-tổng-hợp). Tóm tắt các nhóm kịch bản bắt buộc phải xử lý:

### 4.1 Consent & lifecycle camera
- Bật lần đầu → consent screen riêng (giải thích rõ: camera chỉ chạy local, không lưu ảnh, tắt bất cứ lúc nào) → `getUserMedia` → calibration 13 điểm → check accuracy (5 điểm test) → pass mới hoạt động.
- Từ chối quyền camera → trang Options hiển thị hướng dẫn mở lại quyền trong Chrome; extension KHÔNG retry im lặng, KHÔNG hiện popup xin quyền lặp lại.
- Rút camera / camera bị app khác chiếm / camera tắt phần cứng → engine bắt `NotReadableError`/track `ended` → tạm dừng + trạng thái hiển thị trong popup; tự resume khi camera có lại (chỉ khi user vẫn bật).
- Lock máy / sleep / chuyển tab sang tab không phải trang đọc → pause loop, giải phóng sample buffer; resume khi quay lại (không yêu cầu calibration lại nếu tư thế chưa đổi).
- Extension update trong khi bật → offscreen document tái tạo; engine boot lại từ storage state; calibration **được giữ** (persist `chrome.storage.local`, bám pattern FE-17).

### 4.2 Chất lượng suy luận
- Ánh sáng yếu → GazeMap cho thấy MAE không đổi với low-light (đã có histogram equalization) — nhưng phải giữ nhánh "face không tìm thấy" an toàn, bỏ sample.
- Đeo kính, kính râm → không cam kết; mắt che >30% làm sai lệch → confidence gate bỏ sample, hiển thị "không theo dõi được ổn định" sau N giây liên tiếp.
- Nhiều người trong khung hình → chọn face to nhất/nearest center một cách xác định; đổi face chủ đạo >2s → tạm dừng detector (tránh nhiễu cross-person), không đổi calibration.
- Nhìn ra ngoài màn hình / gaze ngoài training range → sample bị loại (clamp + validity check), không tính vào dwell.

### 4.3 Mapping gaze → văn bản
- Trang scroll trong lúc nhìn → rect cache phải invalidate theo scroll/rAF; sample ghép với vị trí DOM **tại thời điểm sample** (timestamp align), không ghép sau khi scroll.
- Trang SPA đổi nội dung (MutationObserver bám pattern FE-08) → rebuild rect map, không map sample cũ sang paragraph mới.
- Đoạn văn trong `<iframe>` cùng origin → xử lý được qua frame tree; cross-origin → **bỏ qua** (MVP), không cam kết.
- Màn hình nhiều DPI / zoom trang / zoom trình duyệt → coords phải chuẩn hóa theo `devicePixelRatio` + `visualViewport`; test bắt buộc ở 100%/125%/150% Windows scaling.
- Điểm gaze rơi vào UI của extension (chip, side panel) hoặc UI trang (menu, comment) → loại khỏi detector, chỉ tính paragraph đọc chính.
- Heatmap tùy chọn: vẽ trong Side Panel (canvas overlay trên bản chụp layout lại trang, không chèn lên host page để tránh can thiệp DOM/z-index).

### 4.4 Difficulty detection & gợi ý
- Người đọc chậm tự nhiên (khác baseline cá nhân) → detector học baseline **cá nhân theo phiên** (tốc độ đọc trung bình của chính user trên trang), không dùng ngưỡng cứng toàn cục duy nhất.
- Ngủ gật/lim dim (dwell dài nhưng gaze đứng yên, không saccade) → phân biệt với "đang vật lộn" (dwell dài + saccade ngắn lặp + regression) → không gợi ý cho case lim dim.
- Nhìn qua đoạn bằng skim nhanh → không kích hoạt (dwell thấp).
- User bấm chip → sensitive preflight chặn nếu đoạn chứa dữ liệu nhạy cảm (tái dùng luồng quiz consent hiện có) → chip đổi thành "Yêu cầu xác nhận" thay vì tự gửi.
- User dismiss chip → cooldown 90s cho cùng đoạn; không bao giờ hiện 2 chip cùng lúc; tối đa 3 gợi ý/bài đọc/phiên.
- Đoạn khó ở gần cuối trang, user scroll đi ngay → hint chip phải hủy theo scroll-away, không "ma" đậu lại.

### 4.5 Tương tác với tính năng hiện có
- Privacy Mode bật giữa chừng → engine pause ngay, sample buffer xóa; tắt Privacy Mode → cần user bật lại engine? Không — resume tự động (đã có consent), nhưng **không replay** nội dung đã mất.
- Bionic/OpenDyslexic đang bật → bionic làm chữ đậm có thể đổi thời gian đọc; detector vẫn hoạt động (baseline cá nhân đã bao gồm), nhưng **không** chạy cả hai chế độ gợi ý (bionic chip vs gaze chip) trùng thời điểm — gaze chip nhường hàng.
- Proactive dwell hint hiện có đang bật → hai nguồn gợi ý dùng **một hàng đợi hint chung** (one-hint-at-a-time), gaze hint có ưu tiên cao hơn dwell hint vì tín hiệu mạnh hơn.
- Cùng trang mở 2 tab → chỉ tab active nhận sample (message bus theo tabId); tab khác không đoán.
- Byok/AI chưa cấu hình → chip vẫn hiện (không phụ thuộc AI), bấm → Side Panel hướng dẫn cấu hình thay vì lỗi im lặng.

### 4.6 Bảo mật & quyền riêng tư
- Content script **không bao giờ** nhận frame/ảnh; chỉ nhận `(x, y, ts)` đã qua engine + flag chất lượng.
- Không log gaze data vào console; không đưa gaze vào telemetry (MVP không có telemetry FE-31; khi có, gaze phải opt-in riêng).
- Gaze data không được sync lên BE qua `/sync/*` trong MVP; future insight API (§9) phải ẩn danh hóa + opt-in riêng.
- Trang web không dò được: không expose biến toàn cục, giao tiếp chỉ qua message bus đã kiểm sender.

## 5. Thuật toán phát hiện khó (thiết kế ban đầu, hiệu chỉnh qua TASK-GZ-005)

Per-paragraph, cửa sổ trượt 10s, tối thiểu 12 sample hợp lệ mới đánh giá:

| Tín hiệu | Định nghĩa | Trọng số gợi ý |
|---|---|---|
| Dwell rate | (thời gian nhìn đoạn)/(số từ đoạn) > 1.8 × baseline cá nhân | 0.35 |
| Regression | gaze quay về paragraph đã rời >3s trước, ≥2 lần trong cửa sổ | 0.30 |
| Fixation density | số fixation (I-DT: velocity ngưỡng) trên 100 từ > 1.5 × baseline | 0.25 |
| Reread duration | tổng thời gian regression > 4s | 0.10 |

Điểm ≥ ngưỡng (mặc định 0.65, chỉnh được trong Options) + ba điều kiện phụ (không lim-dim, không trong cooldown, quota gợi ý còn) → phát hint. Mọi hằng số nằm trong một module config duy nhất để hiệu chỉnh bằng dataset test.

## 6. Trạng thái & settings

Thêm vào `workspaceStore`/settings hiện có (không tạo store song song):

```ts
type GazeSettings = {
  enabled: false;                 // mặc định TẮT
  consentAcceptedAt: null;        // ISO string sau khi chấp nhận
  sensitivity: 'low' | 'medium' | 'high';   // scale ngưỡng 0.75/0.65/0.55
  hintQuotaPerArticle: 3;
  showHeatmap: false;             // tùy chọn visualization
};
// Persist riêng (chrome.storage.local, không sync):
type GazeCalibration = { gainX, gainY, offsetX, offsetY, screenDiagonal, calibratedAt, testErrorDeg };
```

Engine state machine: `off → awaiting-consent → calibrating → ready → paused(reason) → off`. Mọi chuyển trạng thái phát message `GAZE_STATE` để popup/options cập nhật.

## 7. UI bề mặt mới

| Bề mặt | Nội dung |
|---|---|
| Options → Hỗ trợ thích ứng (mục mới) | Consent card, bật/tắt, độ nhạy, quota, trạng thái calibration + nút re-calibrate, kiểm tra camera |
| Onboarding calibration (Side Panel overlay) | 13 điểm + 5 điểm test, thanh tiến trình, hướng dẫn "ngồi ~70cm", fail-safe retry |
| Hint chip (content script, Shadow DOM) | "Giải thích đoạn này đơn giản hơn?" + nút đóng; kiểu dáng theo design system, không phá layout host |
| Popup | Dòng trạng thái gaze (Bật/Tạm dừng/Tắt + lý do), quick toggle |
| Side Panel → Đọc | Nhận luồng giải thích (không đổi lớn — tái use composer + stream hiện có) |

## 8. Kiểm chứng (Verification)

- **Spike**: so sánh gaze vector TS/ONNX vs Python trên ≥500 frame test đồng bộ — MAE delta < 1°.
- **Unit (Vitest)**: preprocessing (fixture ảnh mắt → vector), detector (chuỗi sample tổng hợp → đúng/không gợi ý), mapping (rects + coords), state machine.
- **Integration (Chromium thật)**: calibration với fixture mặt in giấy/màn hình; camera thật đo drift 5 phút; hai tab; privacy mode giữa chừng; update extension giữ calibration.
- **Đo người dùng thật** (tham khảo `user-validation-plan.md`): 5 người đọc 2 bài, one easy/one hard → đo precision/recall của hint so với tự đánh giá của người đọc; mục tiêu recall ≥ 60%, số gợi ý sai ≤ 1/bài.
- **Hiệu năng**: CPU extension < 15% trung bình trên laptop i5; không frame drop trang khi bật.

## 9. Mở rộng tương lai (không thuộc MVP)

1. **Gaze insight lên BE**: tổng hợp ẩn danh (độ khó theo domain, tổng dwell) qua endpoint BE mới + opt-in riêng; đưa vào mục Tiến độ. Cần spec BE riêng nếu làm.
2. **Tự động hóa có kiểm soát**: chế độ "tự giải thích khi chắc chắn" (ngưỡng rất cao) — yêu cầu đánh giá chi phí AI + ADR mới.
3. **Reading pattern profile**: học dài hạn tốc độ/kiểu đọc cá nhân hóa hơn (local-only).
4. **Đa nền tảng**: Firefox (offscreen document API khác), eye tracker phần cứng (WebGazer thay thế).

## 10. License & ghi công (bắt buộc)

- Code tham khảo GazeMap: **Apache-2.0** — phải giữ file `NOTICE` của GazeMap credit tác giả khi port code có nguồn gốc từ đó (preprocessing port).
- **Trained models của GazeMap: CC BY-NC-SA 4.0 — chỉ phi thương mại** (kế thừa ràng buộc MPIIGaze). Dự án hiện dùng models này là an toàn cho mục đích học thuật/nghiên cứu. **Nếu sau này thương mại hóa**: không được dùng models CC BY-NC-SA; phải tự train lại (MPIIGaze dataset cũng CC BY-NC-SA → cần dataset khác hoặc thỏa thuận license riêng). Ghi cờ này vào `knowledge/constraints.md` khi bắt đầu triển khai.
- Citation: `Mammadov, Fuad. "GazeMap: Webcam Eye Tracking and Attention Heatmaps", 2026. https://github.com/fammad/GazeMap`

## 11. Phương án dự phòng (fallback)

Nếu TASK-GZ-001 thất bại (preprocessing TS không đạt ngưỡng):

- **Kế hoạch B — local companion app**: GazeMap chạy nguyên trạng Python như HTTP/WebSocket server localhost (port cấu hình), offscreen document thay vòng lặp ONNX bằng WebSocket client nhận `(x, y)`. Giữ nguyên toàn bộ từ bước calibration mapping trở đi (§2.3 không đổi phía content script). Hệ quả: người dùng phải cài Python + model (~100MB lần đầu); chấp nhận được cho nghiên cứu, không đạt chuẩn phân phối CWS.
- Quyết định B chỉ áp dụng khi spike < ngưỡng VÀ user (owner) phê duyệt chuyển hướng — cần ADR ghi nhận.
