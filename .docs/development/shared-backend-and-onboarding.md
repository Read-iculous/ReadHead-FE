# Chia sẻ ReadHead với backend dùng chung

Cập nhật 2026-12-05. Người nhận extension không phải cài Python, PostgreSQL hay tự tạo UUID. Một người vận hành backend, mọi người dùng các hồ sơ riêng trên cùng server.

## Người nhận cần làm gì?

1. Nhận **ZIP extension mới** và **địa chỉ backend** từ người vận hành. Giải nén ZIP rồi nạp thư mục chứa `manifest.json` bằng Load unpacked trong `chrome://extensions` (Developer mode).
2. Mở popup ReadHead, để công tắc **ReadHead đang bật**. Ở **Người dùng mới**, nhập tên hiển thị và **Máy chủ ReadHead**, ví dụ `https://readhead.example.com` (địa chỉ minh họa, cần thay bằng server thật).
3. Bấm **Tạo hồ sơ & bắt đầu**. Server tạo user + settings, cấp ID riêng. Tên trùng vẫn là hai hồ sơ khác nhau; không tra cứu/đăng nhập bằng tên.
4. Mở **Cài đặt & API key**, kiểm tra máy chủ đang kết nối rồi thêm API key của chính mình. Chọn model/ngôn ngữ, lưu và mở bài đọc.

Hồ sơ và địa chỉ máy chủ được nhớ trong `chrome.storage.local` chỉ dành cho trusted extension contexts; đóng/mở Chrome không cần tạo lại. Key thô, nội dung chat và quiz riêng tư không được lưu cùng kết nối này.

## Bật/tắt extension

Công tắc lớn trong popup áp dụng **trên trình duyệt hiện tại**, không đổi cài đặt của người khác trên backend:

- Tắt: ẩn menu chọn văn bản và gợi ý, hoàn tác typography/highlights trên trang, khóa workspace và hủy các request AI phía client đang chạy.
- Bật lại: khôi phục hỗ trợ theo thiết lập đã lưu; không tự gửi lại câu hỏi/quiz đã hủy. Chat draft trong bộ nhớ panel được giữ khi tạm dừng; bản nháp thường được khôi phục từ máy khi mở lại đúng bài; bản nháp riêng tư chỉ ở bộ nhớ.
- Trạng thái được nhớ sau khi khởi động lại Chrome. Công tắc không xóa hồ sơ, API key hoặc lịch sử đã lưu.

## Đổi trình duyệt hoặc mở lại hồ sơ cũ

Trong **Cài đặt → Hồ sơ & dữ liệu → Mã khôi phục hồ sơ**, lưu mã cùng địa chỉ server. Ở trình duyệt mới chọn **Đã có hồ sơ**, nhập mã và đúng server. Giữ mã riêng: với chế độ không đăng nhập hiện tại, người biết mã có thể thao tác hồ sơ. Không thể khôi phục chỉ bằng tên hiển thị.

Trước khi cập nhật từ bản cũ, lưu mã hồ sơ hiện tại trước khi Reload extension. Hồ sơ cũ lưu trong `chrome.storage.session` được chuyển sang local storage khi mở giao diện bản mới, nếu phiên cũ vẫn còn. Nếu phiên đã mất trước khi cập nhật, dùng mã UUID cũ/CLI của người vận hành.

## Phần việc của người vận hành backend

- Cập nhật backend có `POST /api/v1/profiles`, áp dụng migrations hiện có và chạy PostgreSQL/Redis. Tính năng này dùng `users` + `user_settings` hiện có, không thay đổi schema.
- Giữ `ENVIRONMENT=development`, `DEV_USER_ID_AUTH_ENABLED=true` cho nhóm dùng thử tin cậy. `/auth/*` vẫn tắt; API nghiệp vụ tiếp tục gửi X-User-ID. Public onboarding có giới hạn 20 request/phút/IP mặc định, không thể đổi bucket bằng X-User-ID tự đặt.
- Cung cấp URL mà máy người nhận thực sự truy cập được. `http://127.0.0.1:8000` / `localhost` chỉ trỏ tới chính máy họ. **Tiến trình đang chạy trong workspace vẫn chỉ bind 127.0.0.1; thay đổi frontend không tự publish backend.**
- Trong LAN tin cậy, người vận hành có thể chủ động chạy Uvicorn với `--host 0.0.0.0 --port 8000` và cấp URL theo IP LAN của máy server; cần tự kiểm soát firewall/phạm vi truy cập. Không chuyển API không xác thực này thành dịch vụ Internet công khai.
- Nếu dùng một dịch vụ công khai lâu dài: cần HTTPS, xác thực/kiểm soát truy cập và vận hành phù hợp. Nhập tên chỉ tạo hồ sơ, không chứng minh danh tính. Cấu hình hiện tại chủ động từ chối User-ID mode ở environment production.
- Giữ nguyên encryption keyring và database của server để BYOK đã lưu vẫn dùng được. Mỗi người thêm key riêng; không đóng gói key, `.env` backend hoặc dữ liệu người dùng trong ZIP.

Không cần build lại extension khi người dùng đổi địa chỉ server ở bước kết nối. REST, SSE, health và các công việc background đều lấy URL theo hồ sơ hiện tại.

## Contract onboarding

`POST /api/v1/profiles` không yêu cầu header danh tính, chỉ được đăng ký ở User-ID mode:

```json
{"full_name":"Tên hiển thị","profile_id":"UUID-v4 do extension sinh cho lần thiết lập"}
```

- `full_name`: trim khoảng trắng đầu/cuối, 1–150 ký tự, không NUL.
- `profile_id`: optional UUID v4; server sinh nếu không có. Extension giữ cùng ID khi người dùng thử lại sau lỗi mạng, tránh tạo bản ghi trùng.
- Trả `201 {data: User, message: null}`. Cùng ID/tên và đúng hồ sơ đang active trả lại hồ sơ cũ; ID thuộc tài khoản khác/bị điều tiết trả `409 PROFILE_ID_CONFLICT`, không đổi role/trạng thái.
- Luôn tạo role user, không mật khẩu, email nội bộ reserved `.invalid` chưa verified, settings mặc định, proactive OFF. Không gửi email; không tạo JWT/AuthSession. Cùng tên nhưng ID khác tạo hồ sơ riêng.
- User + settings commit cùng một transaction. Không retry POST tự động trên client.

## Kiểm tra đã thực hiện

Bộ kiểm thử gồm frontend unit/component, Chromium dùng fixture và backend tập trung; xem báo cáo lần chạy mới nhất thay vì coi số lượng cũ là bằng chứng cho bản mới. type-check/lint/build và Mypy app. Smoke Chromium dùng backend/provider fixture kiểm tra onboarding, server tùy chỉnh, tắt giữa SSE, hoàn tác kiểu chữ và khởi động lại browser để kiểm tra persistence. Hai hồ sơ trùng tên cũng đã được tạo/xác nhận settings và retry trên PostgreSQL thật, rồi xóa đúng các hồ sơ thử đó. Không gọi provider thật trong các kiểm tra này.
