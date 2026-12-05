# Chạy browser extension ReadHead (bản cơ bản)

> Mới cài lần đầu? Xem [Hướng dẫn cài đặt và sử dụng đầy đủ](../huong-dan-cai-dat-va-su-dung.md), có tạo venv, cấu hình database/cache và khóa mã hóa, hướng dẫn từng thao tác UI và bảng xử lý lỗi. Trang này là bản quickstart cho người đã chuẩn bị môi trường.

Cập nhật 2026-12-05. Bản này triển khai **extension Chrome/Chromium Manifest V3**, chưa triển khai Web Portal. Theo yêu cầu chủ dự án, extension hiện **chỉ gửi `X-User-ID`**, không đăng nhập, không dùng access/refresh token. Đây là chế độ phát triển local; ai biết UUID đều có thể thao tác dưới hồ sơ đó. Backend development mặc định dùng luồng này và tắt các route JWT/OAuth cũ.

## 1. Chuẩn bị backend

Dùng môi trường Python của backend, PostgreSQL và Redis theo `ReadHead-BE/README.md`. Trong `.env` của **backend**:

```dotenv
ENVIRONMENT=development
DEV_USER_ID_AUTH_ENABLED=true
# Cấu hình DATABASE_URL, REDIS_URL và ENCRYPTION_MASTER_KEY theo .env.example.
# Không cần JWT_SECRET_KEY cho luồng User ID.
```

```bash
cd /home/ntkien/ReadHead/ReadHead-BE
alembic upgrade head
python -m app.cli.create_dev_user --email reader@readhead.local --name "Local Reader"
uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

CLI là lựa chọn khôi phục/seed cũ, không bắt buộc cho người dùng mới. Nó in `user_id` UUID để dùng trong **Đã có hồ sơ**; chạy lại với cùng email trả hồ sơ cũ. Không cần xác minh email hoặc lấy token cho chế độ local này. Cũng có thể dùng UUID của user active đã có trong database. UUID không tồn tại/sai định dạng bị từ chối, không tự tạo user từ request header. Startup từ chối bật flag khi `ENVIRONMENT` khác `development`. Luồng cũ được giữ trong source nhưng không đăng ký; chỉ bật lại bằng flag false + JWT secret + restart. Không mở server với chế độ này ra Internet.

## 2. Build frontend

Cần Node.js **>=22.12**, npm và Chrome/Chromium **>=116** (dùng `sidePanel.open`, không chỉ API Side Panel cơ bản của Chrome 114; [tài liệu Chrome](https://developer.chrome.com/docs/extensions/reference/api/sidePanel)).

```bash
cd /home/ntkien/ReadHead/ReadHead-FE
npm ci
cp .env.example .env
npm run build
```

`.env` frontend mặc định:

```dotenv
VITE_API_BASE_URL=http://localhost:8000
VITE_AI_STREAM_ENDPOINT=/api/v1/ai/stream
VITE_APP_ENV=development
```

Đổi backend origin thì build lại. Không đặt BYOK/private secret vào `VITE_`. Dev HMR dùng `npm run dev` và nạp output do CRXJS tạo trong `dist-extension/`; dùng production build ở trên cho cài thử ổn định. Lệnh `npm run preview` chỉ phục vụ preview build, không thay cho cài extension.

## 3. Cài và dùng

1. Mở `chrome://extensions`, bật **Developer mode**.
2. Chọn **Load unpacked** và chọn `/home/ntkien/ReadHead/ReadHead-FE/dist-extension`. Bản đóng gói hiện có: `ReadHead-FE/readhead-extension.zip`; nếu dùng ZIP, giải nén ra thư mục rồi nạp thư mục chứa manifest.json.
3. Mở popup ReadHead → **Người dùng mới**, nhập **Tên hiển thị** và **Máy chủ ReadHead** → **Tạo hồ sơ & bắt đầu**. Đã có UUID: chọn **Đã có hồ sơ** để kết nối lại. Địa chỉ và hồ sơ được nhớ qua lần mở lại Chrome.
4. Mở **Cài đặt & API key**, chọn provider và nhập key. Sau **Xác thực & lưu key**, chọn model và bấm **Lưu tùy chọn**. Backend kiểm tra key thật; danh sách model trong source không bảo đảm tài khoản upstream được dùng mọi model.
5. Mở một bài viết HTTP(S), tải lại trang nếu nó đã mở trước khi cài extension.
6. Mở **Side Panel** từ popup, context menu **Mở ReadHead Side Panel**, hoặc `Ctrl+Shift+Y` (`Command+Shift+Y` trên macOS).
7. Bấm **Đọc nội dung trang này**, chọn Hỏi AI/Giải thích/Tóm tắt/Dịch rồi bấm gửi. Hoặc bôi đen một đoạn từ hai từ trở lên, bấm action nổi rồi xác nhận gửi trong panel.

Panel giữ luồng ở tab nguồn khi chuyển tab; quay lại tab để xem kết quả. Tab cùng URL vẫn độc lập. Bấm **Dừng** để hủy; không tự reconnect/retry gây gửi lặp. Cài đặt cho phép đổi model/ngôn ngữ, Privacy Mode và kiểm tra dữ liệu nhạy cảm. Khi kiểm tra riêng tư lỗi, không gọi provider. Khi bị chặn nhạy cảm, modal cần xác nhận gửi đúng một lần; blacklist vẫn do backend enforce, không bypass.

Xem [hướng dẫn chia sẻ và onboarding](shared-backend-and-onboarding.md). Popup có công tắc bật/tắt toàn extension trên trình duyệt hiện tại; không tự publish backend hoặc gửi lại AI khi bật lên.

## 4. Các màn hình đã có

- **Đọc**: AI SSE/Stop/Copy, kiểm tra nhạy cảm, mở trích dẫn, đánh giá/báo cáo phản hồi, lưu bài đọc.
- **Thư viện**: hội thoại (tìm/đổi tên/xóa/xem/tiếp tục đúng URL), bài đọc với bộ lọc ngày/nguồn, ghi chú màu và nội dung cá nhân.
- **Quiz**: tạo, làm, nộp, lời giải, lịch sử/bộ lọc/tiếp tục; **Tiến độ**: thống kê đọc, quiz, sử dụng AI và nhận xét có đồng ý cá nhân hóa.
- **Options**: AI/ngôn ngữ, trải nghiệm đọc và font đóng gói, riêng tư/blacklist, hồ sơ/xuất/xóa, đồng bộ trực tuyến. Quản trị chỉ hiện với role admin.
- **Trang web**: menu năm action (thêm Lưu đoạn → xác nhận ở panel), trình bày bài đọc, tô màu lại đoạn lưu khớp chính xác, gợi ý dwell có kích hoạt riêng trên phiên trình duyệt.

Đọc [hướng dẫn các tính năng](../huong-dan-cai-dat-va-su-dung.md#10-các-tính-năng-mở-rộng) để dùng từng luồng.

## 5. Giới hạn

Chưa có offline outbox/khôi phục draft sau khi đóng panel, PDF/OCR, iframe nâng cao, full SPA DOM recovery, i18n/English UI, KaTeX, citation jump DOM hoặc Web Portal/help site độc lập. UI luôn dùng theme sáng. Private chat/quiz không lưu xuống disk; quiz riêng tư hết hạn sau 30 phút. Lưu highlight là thao tác chủ động và vẫn persist khi bật Privacy Mode. Không có auto retry yêu cầu AI.

Sync pull và push phiên bản cho rename/highlight edit đã tích hợp; không coi đây là offline engine. Thời gian đọc chỉ ghi nhận khi chủ động lưu và khi khu vực Đọc đang mở/visible. Proactive là heuristic, không phải đo mức độ hiểu hay vị trí mắt.

## 6. Kiểm tra và tái lập

```bash
npm run type-check
npm run lint
npm test
npm run build
# Cài browser test một lần, sau đó:
npm exec -- playwright install chromium
npm run test:extension
```

Smoke test tạo fixture HTTP server và extension build riêng trong thư mục tạm, cài vào Chromium thật rồi kiểm tra kết nối, BYOK/settings, article/SSE/đổi tab, feedback/history/rename, lưu ghi chú, quiz/chấm/lời giải, thống kê và typography trên bài viết. **Provider/backend HTTP là fixtures tổng hợp**, không gọi AI/OAuth thật và không chứng minh backend DB hoạt động. Test không thay build `dist-extension/` cuối cùng. Báo cáo/screenshot ở `.test-reports/` (gitignored).

Tài liệu tham chiếu: [contract extension](../api/extension-backend-contract.md), [API matrix](../api/backend-contract.md), [status](implementation-status.md), [roadmap](tasks.md). Quyết định User-ID-only local mới nhất có ưu tiên hơn flow JWT dự kiến trong tài liệu cũ.
