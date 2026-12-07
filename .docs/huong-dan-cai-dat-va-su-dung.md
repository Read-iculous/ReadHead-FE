# Hướng dẫn cài đặt và sử dụng ReadHead

Cập nhật: **05/12/2026** · Áp dụng cho **extension cơ bản v0.1.0**, chạy cùng backend local hiện tại.

Tài liệu này hướng dẫn từ lúc chuẩn bị môi trường đến lần hỏi AI đầu tiên. Các lệnh chính dành cho Linux/macOS và dùng đường dẫn workspace hiện tại `/home/ntkien/ReadHead`; nếu đặt mã nguồn ở nơi khác, thay đường dẫn tương ứng. Ghi chú Windows nằm ở cuối tài liệu.

## 1. ReadHead hiện làm được gì?

ReadHead là extension mở cạnh bài viết để giải thích, tóm tắt, dịch và trả lời câu hỏi theo nội dung trang. Bạn dùng API key của mình, lưu qua kho mã hóa của backend.

Luồng sử dụng hiện tại:

```text
Chạy PostgreSQL + Redis + backend
                 ↓
Backend có API tạo hồ sơ theo tên
                 ↓
Cài extension → nhập tên và địa chỉ máy chủ
                 ↓
Thêm API key → chọn provider/model → lưu tùy chọn
                 ↓
Mở bài viết → đọc nội dung trang/chọn đoạn → gửi yêu cầu
```

**Bản này không cần đăng nhập, mật khẩu hay access/refresh token.** Extension gửi header `X-User-ID`; backend kiểm tra user tồn tại và đang active. Luồng JWT/OAuth cũ không hoạt động khi `DEV_USER_ID_AUTH_ENABLED=true`.

User ID không chứng minh danh tính: ai biết ID đều có thể thao tác dưới hồ sơ đó. Vì vậy hướng dẫn này dùng chế độ development và API chỉ lắng nghe ở `127.0.0.1`, không dùng để triển khai công khai.

## 2. Chuẩn bị trước khi cài

| Thành phần | Yêu cầu cho bản hiện tại |
|---|---|
| Mã nguồn | Có đủ hai thư mục `ReadHead-BE` và `ReadHead-FE` |
| Python | Dùng Python **3.12**, phù hợp Dockerfile và môi trường đã kiểm tra của backend |
| Node.js | **22.12 trở lên**, theo `package.json` |
| npm | Đi kèm Node.js; dùng lockfile `package-lock.json` để cài dependency |
| Docker | Docker Engine hoặc Docker Desktop đang chạy, có lệnh `docker compose` |
| Trình duyệt | Chrome/Chromium **116 trở lên**, theo manifest của extension |
| API key | Key hợp lệ của Gemini, OpenAI hoặc Anthropic Claude, có quyền dùng model sẽ chọn |

Kiểm tra các công cụ:

```bash
python3.12 --version
node --version
npm --version
docker --version
docker compose version
```

Cấu trúc mã nguồn cần có:

```text
/home/ntkien/ReadHead/
├── ReadHead-BE/
│   ├── app/
│   ├── alembic/
│   ├── requirements-dev.txt
│   └── docker-compose.yml
└── ReadHead-FE/
    ├── src/
    ├── package.json
    ├── package-lock.json
    └── manifest.config.ts
```

Nếu checkout thiếu `app/` hoặc `src/`, cần lấy đầy đủ mã backend/frontend trước; không chạy các bước build trên một thư mục chỉ có tài liệu.

## 3. Cài và chạy backend

### 3.1. Tạo môi trường Python

Mở terminal thứ nhất:

```bash
cd /home/ntkien/ReadHead/ReadHead-BE
python3.12 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install -r requirements-dev.txt
```

Nếu máy dùng lệnh `python3` nhưng phiên bản của nó là 3.12, có thể thay `python3.12` bằng `python3`.

Khi mở terminal mới để thao tác backend, luôn vào đúng thư mục và kích hoạt lại môi trường:

```bash
cd /home/ntkien/ReadHead/ReadHead-BE
source .venv/bin/activate
```

### 3.2. Tạo file cấu hình backend

Chỉ thực hiện lệnh sao chép sau khi **chưa có `.env`**. Nếu đã có, sửa file hiện tại để giữ các cấu hình và khóa mã hóa đang dùng.

```bash
cp .env.example .env
```

Tạo một khóa mã hóa mới cho lần cài đầu:

```bash
python -c 'import base64, secrets; print(base64.b64encode(secrets.token_bytes(32)).decode())'
```

Dán kết quả vào `ENCRYPTION_MASTER_KEY` trong `.env`. Cấu hình tối thiểu cần kiểm tra:

```dotenv
ENVIRONMENT=development
DEV_USER_ID_AUTH_ENABLED=true
DEBUG=false
PORT=8000

POSTGRES_PORT=5432
REDIS_PORT=6379
DATABASE_URL=postgresql+asyncpg://readhead_user:readhead_password@localhost:5432/readhead_db
REDIS_URL=redis://localhost:6379/0

ENCRYPTION_MASTER_KEY=THAY_BANG_KHOA_BASE64_VUA_TAO
CURRENT_KEY_VERSION=v1

CORS_ORIGINS=chrome-extension://*,http://localhost:5173,http://127.0.0.1:5173
```

`THAY_BANG_KHOA_BASE64_VUA_TAO` là chỗ để điền, không phải khóa sử dụng được. Khóa phải giải mã thành đúng 32 byte.

Lưu ý cấu hình:

- Không cần thiết lập JWT secret, OAuth client hay dịch vụ email cho luồng User ID này.
- `ENCRYPTION_MASTER_KEY` là khóa mã hóa của **server**, khác API key của Gemini/OpenAI/Claude. API key provider sẽ được nhập trong extension.
- Khi đã lưu BYOK trong database, giữ nguyên khóa mã hóa. Đổi ngẫu nhiên khóa này có thể làm backend không giải mã được các key đã lưu; việc xoay khóa có quy trình riêng.
- Không đưa `.env` hoặc các khóa thật vào Git. `.env` backend và `.env` frontend là hai file khác nhau.

### 3.3. Chạy PostgreSQL và Redis

Vẫn trong thư mục backend:

```bash
docker compose up -d
docker compose ps
```

Hai service `postgres` và `redis` cần ở trạng thái chạy; chờ healthcheck chuyển sang `healthy` trước bước tiếp theo. Compose chỉ chạy database/cache, không tự chạy API.

Nếu cần xem lỗi:

```bash
docker compose logs --tail=50 postgres redis
```

Nếu cổng 5432 hoặc 6379 đã bị dùng, đổi **cả cổng publish lẫn URL kết nối** trong `.env`, ví dụ:

```dotenv
POSTGRES_PORT=15432
REDIS_PORT=16379
DATABASE_URL=postgresql+asyncpg://readhead_user:readhead_password@localhost:15432/readhead_db
REDIS_URL=redis://localhost:16379/0
```

Sau khi sửa cổng, chạy lại `docker compose up -d`.

### 3.4. Khởi tạo schema database

```bash
alembic upgrade head
alembic current
```

Backend không tự tạo schema khi khởi động. Chạy migration trước khi tạo user hoặc sử dụng extension.

### 3.5. Tạo hoặc lấy User ID

```bash
python -m app.cli.create_dev_user --email reader@readhead.local --name "Local Reader"
```

Ví dụ định dạng kết quả, **không phải ID đã tồn tại trên máy bạn**:

```json
{
  "user_id": "7694e4e8-3c9c-4a4b-9fb5-748e21c7af73",
  "email": "reader@readhead.local"
}
```

Lưu UUID từ kết quả thực tế để nhập vào extension. Chạy lại CLI với cùng email sẽ trả lại hồ sơ cũ; không cần tự nghĩ UUID hay tạo user mới mỗi lần mở trình duyệt. Có thể dùng ID của user active đã có sẵn trong database.

### 3.6. Chạy API

```bash
uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

Giữ terminal này đang chạy. Mở các địa chỉ sau trên trình duyệt:

| Địa chỉ | Kết quả cần thấy |
|---|---|
| `http://localhost:8000/api/v1/health/live` | JSON có `status: "alive"` |
| `http://localhost:8000/api/v1/health` | JSON có `status: "healthy"` khi PostgreSQL và Redis hoạt động |
| `http://localhost:8000/docs` | Swagger UI; API nghiệp vụ có trường header `X-User-ID` |

`health/live` chỉ xác nhận tiến trình API phản hồi. Readiness `health` trả `degraded` nếu Redis lỗi và `unhealthy`/HTTP 503 nếu database lỗi. Với lần cài đầu, xử lý các lỗi này trước khi dùng AI.

Trong Swagger: mở `GET /api/v1/users/me` → **Try it out** → nhập UUID vào `X-User-ID` → **Execute**. Mong đợi HTTP 200 và đúng hồ sơ vừa tạo. Không dùng nút Bearer/Authorize cho chế độ này. `/api/v1/auth/login` trả 404 là đúng vì luồng auth cũ đang tắt.

## 4. Build và cài extension

### 4.1. Cài dependency frontend

Mở terminal thứ hai:

```bash
cd /home/ntkien/ReadHead/ReadHead-FE
npm ci
```

Dùng `npm ci` để cài theo phiên bản đã khóa; không cần cài dependency từng gói hoặc chạy server web riêng để sử dụng bản extension đã build.

### 4.2. Cấu hình frontend

Nếu chưa có `.env` trong thư mục frontend:

```bash
cp .env.example .env
```

Kiểm tra nội dung:

```dotenv
VITE_API_BASE_URL=http://localhost:8000
VITE_AI_STREAM_ENDPOINT=/api/v1/ai/stream
VITE_APP_ENV=development
```

`VITE_API_BASE_URL` chỉ là origin, **không thêm `/api/v1`**. Stream endpoint đã chứa prefix. Nếu API dùng cổng hoặc địa chỉ khác, sửa origin cho khớp rồi build lại. Không nhập API key provider vào file cấu hình frontend; các biến `VITE_` được nhúng vào bundle.

### 4.3. Build bản cài thử

```bash
npm run build
```

Khi thành công sẽ có:

```text
/home/ntkien/ReadHead/ReadHead-FE/dist-extension/manifest.json
```

Build đã bao gồm type-check. Nếu dừng ở lỗi TypeScript hoặc dependency, chưa chuyển sang bước nạp extension.

### 4.4. Nạp vào Chrome

1. Mở `chrome://extensions`.
2. Bật **Developer mode / Chế độ dành cho nhà phát triển**.
3. Bấm **Load unpacked / Tải tiện ích đã giải nén**.
4. Chọn thư mục `/home/ntkien/ReadHead/ReadHead-FE/dist-extension` — thư mục chứa `manifest.json`, không chọn thư mục gốc frontend.
5. Kiểm tra ReadHead xuất hiện và đang bật.
6. Mở menu Extensions của Chrome và ghim ReadHead để dễ truy cập.

Nếu dùng `readhead-extension.zip` đã được cung cấp: giải nén, sau đó nạp **thư mục chứa `manifest.json`**. Không nạp trực tiếp file ZIP. ZIP là bản build tại thời điểm đóng gói; nếu đã thay source hoặc địa chỉ backend, dùng thư mục vừa build từ source.

Sau khi cài/reload extension, tải lại các bài viết đã mở trước đó để content script mới được nạp.

## 5. Thiết lập lần đầu trong extension

### 5.1. Tạo hồ sơ bằng tên hoặc mở hồ sơ cũ

1. Mở popup, để công tắc **ReadHead đang bật**.
2. Ở **Người dùng mới**, nhập **Tên hiển thị** và **Máy chủ ReadHead** do người vận hành cung cấp.
3. Bấm **Tạo hồ sơ & bắt đầu**. Backend tự tạo user + settings; không cần lấy UUID từ CLI.
4. Hồ sơ và địa chỉ được nhớ trên trình duyệt. Tên trùng vẫn tạo hồ sơ độc lập; tên không dùng để mở dữ liệu cũ.

Đã có mã: chọn **Đã có hồ sơ**, nhập mã UUID và đúng server. Lưu mã ở **Cài đặt → Hồ sơ & dữ liệu → Mã khôi phục hồ sơ** nếu đổi máy/trình duyệt. Giữ mã riêng. Hướng dẫn cho người nhận và người vận hành: [Chia sẻ backend dùng chung](development/shared-backend-and-onboarding.md).

`localhost` chỉ dùng trên máy chạy backend. Muốn người khác dùng, cần server thực sự truy cập được từ máy họ; tiến trình hiện tại vẫn chỉ bind loopback. Người nhận không cần cài backend riêng.

### 5.2. Thêm API key

1. Chọn **Cài đặt & API key** trong popup, hoặc biểu tượng cài đặt trong Side Panel.
2. Ở mục **API key của bạn**, chọn **Nhà cung cấp**: Google Gemini, OpenAI hoặc Anthropic Claude.
3. Dán key vào ô **API key**.
4. Bấm **Xác thực & lưu key** và chờ kết quả.

Backend kiểm tra key với nhà cung cấp trước khi lưu. Key hợp lệ được mã hóa phía backend; extension hiển thị bản che một phần. Key mới không hợp lệ không thay thế key cũ đang lưu.

### 5.3. Chọn model và ngôn ngữ

Sau khi lưu key, tiếp tục ở mục **Tùy chọn đọc**:

1. Kiểm tra provider đang chọn ở phần trên.
2. Chọn model trong danh sách **Model của …**.
3. Chọn **Ngôn ngữ dịch**.
4. Bấm **Lưu tùy chọn**.

**Lưu key và lưu tùy chọn là hai bước khác nhau.** Thêm key không tự chuyển provider mặc định. Có thể lưu key của nhiều provider, rồi chọn provider/model muốn dùng bằng cách lưu tùy chọn.

Model trong danh sách phải đồng thời được backend hỗ trợ và tài khoản nhà cung cấp của bạn cho phép sử dụng. Danh sách trong source không bảo đảm model còn khả dụng upstream. Nếu bị lỗi model, xem mục **9**.

Mỗi yêu cầu AI có thể tiêu thụ quota của key đó. Smoke test của dự án dùng dữ liệu giả lập; việc sử dụng extension với key thật là gọi provider thật.

## 6. Sử dụng hằng ngày

Popup có công tắc **Bật/tắt ReadHead**: tắt để dừng menu nổi, gợi ý, typography/highlights và request AI phía client; dữ liệu đã lưu vẫn giữ. Bật lại không tự gửi lại yêu cầu AI đã hủy. Trạng thái được nhớ qua khởi động lại Chrome. Công tắc áp dụng cho trình duyệt này, không ảnh hưởng người khác trên backend dùng chung.


### 6.1. Đọc toàn bài

1. Mở bài viết HTTP hoặc HTTPS có nội dung văn bản.
2. Mở Side Panel bằng một trong các cách:
   - Popup ReadHead → **Mở Side Panel**.
   - Bấm chuột phải trên trang → **Mở ReadHead Side Panel**.
   - Phím `Ctrl+Shift+Y`; trên macOS là `Command+Shift+Y`.
3. Kiểm tra tên/địa chỉ trong thẻ **TRANG ĐANG ĐỌC** đúng với bài hiện tại.
4. Bấm **Đọc nội dung trang này**.
5. Chọn tác vụ ở phía dưới composer, nhập câu hỏi nếu cần rồi bấm nút gửi hình mũi tên.

| Tác vụ | Khi dùng | Ví dụ câu hỏi |
|---|---|---|
| **Hỏi AI** | Hỏi nội dung của bài | “Tác giả đưa ra những bằng chứng nào?” |
| **Giải thích** | Làm rõ khái niệm hoặc đoạn khó | “Giải thích khái niệm này bằng ví dụ dễ hiểu.” |
| **Tóm tắt** | Nắm các ý chính | “Tóm tắt thành 5 ý ngắn.” |
| **Dịch** | Dịch sang ngôn ngữ đã lưu | Có thể để trống câu hỏi; tác vụ dùng ngôn ngữ trong Options |

Bấm chip gợi ý chỉ chọn tác vụ; vẫn cần bấm **Gửi** để thực hiện. Với hỏi tự do, nhập câu hỏi rõ ràng và gắn với bài đọc để câu trả lời có ích hơn.

`Enter` gửi yêu cầu; `Shift+Enter` xuống dòng. Nếu chưa có nội dung nguồn hoặc chưa có key active cho provider đang chọn, nút gửi chưa được bật.

### 6.2. Hỏi về một đoạn văn

1. Bôi đen một đoạn từ hai từ trở lên trên bài viết.
2. Menu nổi xuất hiện với **Giải thích**, **Tóm tắt**, **Dịch**, **Hỏi AI**.
3. Chọn thao tác. ReadHead mở Side Panel và đưa đoạn chọn vào vùng ngữ cảnh.
4. Kiểm tra đoạn văn/câu hỏi rồi bấm gửi.

Đoạn chọn đang hiển thị trong chip phía trên composer. Bấm dấu **X** để bỏ đoạn chọn; nếu muốn hỏi theo toàn bài, bảo đảm đã đọc nội dung trang.

Menu không xuất hiện trong ô nhập liệu, vùng `contenteditable`, PDF viewer hoặc khi chỉ chọn một từ. Bản cơ bản hỗ trợ top frame của trang; chưa hỗ trợ đầy đủ iframe.

### 6.3. Dừng, sao chép và bắt đầu cuộc trò chuyện mới

- Khi đang nhận câu trả lời, bấm nút **Dừng phản hồi** hình vuông để hủy.
- Bấm **Sao chép** dưới câu trả lời để giữ nội dung.
- Bấm dấu **+** trên thanh công cụ để bắt đầu cuộc trò chuyện mới trong ngữ cảnh hiện tại. Nút này tạm khóa khi đang kiểm tra/gửi yêu cầu.
- Nếu mất kết nối hoặc provider báo lỗi, phần text đã nhận vẫn được giữ trong panel. Kiểm tra lại tình trạng mạng/key trước khi chủ động gửi lại; không có tự động reconnect/resume stream.

Việc gửi lại là một lần gọi mới, không nối tiếp phần trả lời bị ngắt. Nếu báo **chưa lưu/lỗi lưu phản hồi**, dùng Sao chép trước khi đóng panel; chưa có chức năng retry-save riêng.

### 6.4. Đổi tab và đổi trang

- Chuyển sang tab B sẽ đổi nguồn hiển thị sang B; luồng đang chạy ở A vẫn tiếp tục.
- Quay lại A để xem phản hồi của A. Hai tab mở cùng URL vẫn có ngữ cảnh riêng.
- Khi URL thay đổi, panel tạo ngữ cảnh đọc mới. Bấm đọc nội dung trang trước lần hỏi tiếp theo.
- Nếu nội dung trang thay đổi nhưng URL giữ nguyên, bấm nút **Đọc lại trang** trong thẻ nguồn để lấy nội dung mới.
- Đóng tab nguồn sẽ hủy stream của tab đó. Đóng panel có thể làm mất draft và các turn đang giữ trong bộ nhớ.

### 6.5. Hiểu thông tin nguồn

Các nhãn `p-1`, `p-2`… là tham chiếu đoạn văn do backend tạo, có thể xem snippet bằng tooltip. Bản cơ bản chưa hỗ trợ bấm để nhảy tới DOM trên trang.

“Có tham chiếu nguồn” không có nghĩa mọi nội dung đã được kiểm chứng đúng về ngữ nghĩa. AI có thể sai; đối chiếu các kết luận quan trọng với bài gốc. Khi model bị giới hạn output, panel có thể báo phản hồi bị cắt ngắn.

## 7. Quản lý riêng tư và API key

### 7.1. Chế độ riêng tư

Trong Options → **Riêng tư**, bật **Chế độ riêng tư**:

- Các lượt chat private không được lưu vào lịch sử conversation/message ở database backend.
- Context nhiều lượt private được giữ trong bộ nhớ panel; đóng panel hoặc đổi User ID sẽ mất phần này.
- Nội dung vẫn được gửi tới provider khi bạn chủ động gửi yêu cầu AI.
- Thống kê sử dụng tổng hợp và dữ liệu vận hành vẫn có thể được ghi nhận.

Mở **Thư viện → Hội thoại** để xem lịch sử. Muốn tiếp tục, mở đúng URL nguồn, tắt chế độ riêng tư và chọn **Tiếp tục ở tab hiện tại**. Panel tải tối đa 100 tin nhắn gần nhất; lịch sử đầy đủ vẫn xem được qua phân trang.

### 7.2. Kiểm tra dữ liệu nhạy cảm

Mặc định bật **Kiểm tra dữ liệu nhạy cảm**. Trước khi gửi AI, extension gọi kiểm tra riêng tư; nếu dịch vụ kiểm tra lỗi, yêu cầu chưa được gửi tới provider.

Nếu xuất hiện hộp thoại **Nội dung có thể nhạy cảm**:

1. Đọc nội dung preview đã che thông tin.
2. Chọn **Hủy** để sửa/bỏ nội dung.
3. Chỉ chọn **Xác nhận gửi một lần** nếu đồng ý gửi nội dung gốc tới provider. Quyết định này chỉ áp dụng cho request đó, không tắt bảo vệ toàn cục.

Domain bị blacklist bởi backend không được vượt qua bằng nút xác nhận này. Quản lý tên miền trong **Options → Quyền riêng tư**; mỗi dòng một hostname hoặc mẫu `*.example.com`.

### 7.3. Thay, xóa key và đổi hồ sơ

- **Thay key:** chọn đúng provider, nhập key mới, bấm xác thực/lưu.
- **Xóa key:** bấm biểu tượng thùng rác cạnh key và xác nhận. Nếu xóa key của provider mặc định, cần thêm/chọn lại provider và lưu tùy chọn trước lần gửi tiếp theo.
- **Đổi hồ sơ:** Options → **Đổi hồ sơ**. Giữ mã khôi phục trước khi đổi. Extension ngắt kết nối, xóa workspace/cache của hồ sơ cũ rồi trở về màn hình tạo/kết nối hồ sơ. Thao tác này không xóa user hay key đã lưu trong database.
- Không phải tạo user mới sau mỗi lần reload trình duyệt. Nếu cần nhập lại ID, dùng UUID của hồ sơ cũ.

## 8. Lần chạy sau và cập nhật extension

### 8.1. Mỗi lần bắt đầu làm việc

```bash
cd /home/ntkien/ReadHead/ReadHead-BE
source .venv/bin/activate
docker compose up -d
uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

Không cần cài dependency, tạo lại khóa mã hóa hay tạo lại database mỗi lần chạy. Nếu mã backend mới có migration, chạy `alembic upgrade head` trước khi start API.

Nếu chưa thay frontend và đã nạp extension thành công, không cần chạy `npm run dev` hay build lại để dùng.

### 8.2. Sau khi sửa/lấy mã mới

Backend: cập nhật dependency khi có thay đổi, chạy migration nếu có, rồi restart Uvicorn. Thay `.env` cũng cần restart để đọc cấu hình mới.

Frontend:

```bash
cd /home/ntkien/ReadHead/ReadHead-FE
npm ci
npm run build
```

Sau đó vào `chrome://extensions` → bấm **Reload** của ReadHead → tải lại bài viết. Giữ nguyên đường dẫn thư mục đã nạp. Dùng lại User ID cũ nếu được hỏi.

### 8.3. Dừng hệ thống

- Terminal API: `Ctrl+C`.
- Khi muốn dừng PostgreSQL/Redis mà giữ dữ liệu:

```bash
cd /home/ntkien/ReadHead/ReadHead-BE
docker compose stop
```

Không dùng `docker compose down -v` như thao tác dừng thông thường: tùy chọn `-v` xóa volume dữ liệu của Compose.

## 9. Xử lý lỗi thường gặp

| Hiện tượng | Kiểm tra và cách xử lý |
|---|---|
| `docker: command not found` hoặc không có Compose | Cài Docker/Compose cho máy trước khi tiếp tục. Nếu đã có PostgreSQL/Redis riêng, cấu hình URL tương ứng thay vì chạy Compose |
| Docker `permission denied` / không kết nối daemon | Kiểm tra Docker daemon/Desktop đang chạy và tài khoản hiện tại có quyền sử dụng Docker; chưa chạy migration khi storage chưa hoạt động |
| `port is already allocated` | Đổi `POSTGRES_PORT`/`REDIS_PORT` và cổng trong URL như mục 3.3; nếu là cổng API, đổi `--port` và origin frontend rồi build lại |
| Lỗi `DATABASE_URL`, `ENCRYPTION_MASTER_KEY` khi start | Chạy từ thư mục backend có `.env`; URL DB phải bắt đầu `postgresql+asyncpg://`; thay placeholder khóa bằng base64 của 32 byte |
| `DEV_USER_ID_AUTH_ENABLED is only allowed in development` | Đặt `ENVIRONMENT=development` cho quy trình local này. Không chuyển sang production khi vẫn dùng User ID |
| Backend đòi JWT hoặc Swagger còn `/auth/*` | Kiểm tra flag có bị đặt false không, restart API; nếu vẫn thấy cấu hình cũ, kiểm tra đúng tiến trình và đúng cổng đang chạy |
| Backend đã chạy nhưng connect User ID lỗi 401 | Kiểm tra UUID đúng, user tồn tại/active trong đúng DB, User-ID mode đang bật; thử `GET /users/me` bằng Swagger |
| `USER_SUSPENDED` | Hồ sơ đang bị suspended/banned hoặc không active; chọn user active. Nhập lại cùng UUID không khôi phục trạng thái tài khoản |
| Không kết nối được backend / lỗi CORS | Kiểm tra `/health`, origin trong frontend, port và `CORS_ORIGINS` có cho extension origin; đổi frontend `.env` cần build + reload extension |
| `npm ci` hoặc build lỗi Node engine | Kiểm tra `node --version` là >=22.12; chạy trong `ReadHead-FE` có lockfile |
| Chrome không nạp được extension | Chọn đúng thư mục chứa manifest, bảo đảm build thành công và Chrome đáp ứng minimum version; xem mục Errors trong `chrome://extensions` |
| Side Panel không mở | Thử nút mở trong popup, context menu hoặc kiểm tra phím tắt tại `chrome://extensions/shortcuts` |
| “Không lấy/đọc được ngữ cảnh tab” | Chọn tab bài viết HTTP(S), không phải tab Options/extension/chrome://; tải lại trang rồi thử đọc lại |
| “Hãy tải lại bài viết sau khi cài extension” | Reload bài viết để inject content script mới; reload riêng extension chưa cập nhật script của trang cũ |
| Không thấy menu chọn văn bản | Chọn từ hai từ trở lên trên nội dung không editable; tải lại trang; menu trong PDF/iframe chưa được hỗ trợ đầy đủ |
| Nút gửi bị khóa / “Thêm API key…” | Đọc nguồn hoặc chọn đoạn; thêm key active; chọn provider/model và **Lưu tùy chọn**; đợi tải settings hoàn tất |
| `KEY_VALIDATION_FAILED` / `UPSTREAM_KEY_INVALID` | Kiểm tra key đúng provider, chưa bị thu hồi và có quyền truy cập; thay key trong Options, không dán key vào câu hỏi |
| `UNSUPPORTED_MODEL` / `INVALID_PROVIDER_MODEL_PAIR` | Chọn model thuộc provider đang chọn. Nếu cần model chưa có trong picker/whitelist, phải cập nhật mã cả backend/frontend rồi build lại |
| `UPSTREAM_AI_ERROR` liên quan model | Model có thể bị upstream từ chối dù có trong danh sách source; chọn model khác được tài khoản hỗ trợ. Xem thêm [model whitelist backend](../../ReadHead-BE/app/core/ai/factory.py) và [picker frontend](../src/shared/services/config.ts) |
| `UPSTREAM_QUOTA_EXCEEDED` | Kiểm tra quota/rate limit tài khoản provider, hoặc chọn provider/key khác; không gửi lại liên tục |
| `RATE_LIMIT_EXCEEDED` / quá nhiều stream | Đợi theo thời gian trả về, dừng/đợi stream trước; mặc định tối đa 2 stream đồng thời/user khi Redis hoạt động bình thường |
| `SETTINGS_VERSION_CONFLICT` | Settings đã thay đổi ở nơi khác; đợi tải lại rồi kiểm tra lựa chọn và bấm lưu lại, không gửi lặp liên tục |
| `SERVICE_DEGRADED` hoặc health `degraded` | Kiểm tra Redis và các service; một số thao tác có thể chưa dùng được. Không coi liveness `alive` là xác nhận storage khỏe |
| Phản hồi dừng giữa chừng | Giữ/copy text đã nhận, kiểm tra mạng và backend. Mỗi lần gửi lại là request mới, không resume phần cũ |
| Đóng panel rồi mất draft/timeline | Đây là giới hạn hiện tại: draft/turn hiện tại ở bộ nhớ; chưa có persistent draft recovery. Hội thoại đã lưu có thể mở lại trong Thư viện |

## 10. Các tính năng mở rộng

### Thư viện: hội thoại, bài đọc và ghi chú

- **Hội thoại**: tìm theo tiêu đề, mở xem, đổi tên, xóa hoặc tiếp tục ở đúng URL nguồn. Dừng phản hồi hiện tại trước khi tiếp tục một hội thoại cũ.
- **Bài đã đọc**: trong tab Đọc, bấm **Lưu bài đọc** để ghi nhận trang và thời gian bạn đã xem trong khu vực đọc đang mở. Không tự theo dõi toàn bộ thời gian lướt web. Lọc theo từ khóa, tên miền hoặc khoảng ngày; xóa lịch sử cũng ẩn URL nguồn của hội thoại theo chính sách backend.
- **Ghi chú**: bôi đen đoạn văn → **Lưu đoạn** trên menu nổi → thêm ghi chú/chọn màu → **Lưu ghi chú**. Hoặc dùng **Lưu đoạn chọn** trong Side Panel. Đoạn trích được lưu theo URL đã chọn kể cả khi đổi tab trong lúc chỉnh sửa.
- Ghi chú hỗ trợ sửa, đổi màu, xóa và lọc theo trang hiện tại. Trên Chrome hỗ trợ CSS Highlights, đoạn khớp chính xác trong một paragraph được tô màu lại; nếu trang đã đổi nội dung/đoạn trải qua nhiều paragraph thì vẫn có thể xem ghi chú trong thư viện.
- Đổi tên và sửa ghi chú có kiểm tra phiên bản qua sync push. Nếu có xung đột, bản nháp vẫn mở để bạn sao chép; chọn **Đóng & tải bản mới** khi muốn nạp dữ liệu mới nhất, rồi mở lại mục cần sửa.

### Quiz và tiến độ

1. Đọc nội dung trang (ít nhất 20 từ), mở tab **Quiz**, chọn **Tạo quiz từ bài đang đọc**. Mỗi lần bấm tạo là một yêu cầu AI mới.
2. Chọn một đáp án cho từng câu. Chỉ nộp được khi chọn đủ; mỗi quiz chỉ có một lượt nộp.
3. Xem số câu đúng, đáp án và giải thích. Lịch sử cho phép xem lại bài đã nộp hoặc tiếp tục bài chưa nộp, lọc trạng thái/ngày/tên miền.
4. Mở **Tiến độ** để xem thống kê 7/30/90 ngày, điểm theo ngày, nguồn đọc và lượng sử dụng AI. Token không phải số tiền thanh toán.

Quiz riêng tư chỉ tồn tại trong 30 phút trên backend và trong bộ nhớ panel; không xuất hiện trong lịch sử. Nhận xét độ khó theo nguồn chỉ được tải khi bật đồng ý cá nhân hóa.

### Tùy chỉnh trải nghiệm đọc

Mở **Options → Trải nghiệm đọc**: chọn cách AI giải thích, cỡ chữ, giãn dòng, OpenDyslexic, nhấn nét đầu từ và tương phản cao. Xem trước rồi bấm **Lưu trải nghiệm đọc**. Nội dung `article/main` được áp dụng và có thể hoàn tác bằng cách tắt tùy chọn/lưu lại. Không thay đổi mọi thành phần của website.

Gợi ý khi đọc chỉ hoạt động sau khi lưu tùy chọn để kích hoạt trên phiên trình duyệt này. Tính năng có thể gửi đoạn văn đang dừng đọc tới nhà cung cấp AI, có khoảng nghỉ giữa các lần gợi ý, dừng khi tab ẩn/không hoạt động và tạm dừng trong chế độ riêng tư. Bấm dấu × để bỏ qua; bấm Giải thích chỉ đưa đoạn văn vào panel, bạn vẫn chọn gửi yêu cầu.

### Hồ sơ, dữ liệu và quản trị

- **Options → Hồ sơ & dữ liệu**: sửa tên hiển thị, tải bản sao JSON, đổi User ID, làm mới dữ liệu đồng bộ. Không có key thô trong bản xuất.
- Thay đổi trực tuyến cần backend hoạt động; chưa có hàng đợi ngoại tuyến hoặc khôi phục draft sau khi đóng panel.
- Đổi mật khẩu nằm trong mục nâng cao, dành cho tài khoản có mật khẩu. Xóa tài khoản cần nhập **XÓA** và mật khẩu nếu backend yêu cầu; hành động không hoàn tác được.
- Tài khoản có role `admin` có thêm mục **Quản trị**: vận hành, người dùng/trạng thái, phản hồi và nhật ký. Tài khoản thường không có mục này.

### Giới hạn còn lại

PDF/OCR, iframe nâng cao, offline outbox, Web Portal/help site độc lập, English UI/i18n và KaTeX chưa được triển khai đầy đủ. Citation mở được snippet tham chiếu, chưa nhảy tới DOM. Text trang tối đa **102400 byte**, selection **10000 byte**, câu hỏi **2000 byte UTF-8**.

## 11. Dành cho người phát triển hoặc kiểm tra bản cài

Trong thư mục frontend:

```bash
npm run type-check
npm run lint
npm test
npm run build
```

Smoke test trình duyệt:

```bash
npm exec -- playwright install chromium
npm run test:extension
```

Smoke dùng Chromium thật nhưng backend/provider HTTP là **fixture tổng hợp**; không dùng key thật, không thay thế kiểm tra database hoặc chất lượng AI live. Báo cáo và screenshot được tạo tại `ReadHead-FE/.test-reports/`.

Các kiểm tra đã ghi nhận trong các lần phát triển trước gồm 42 test frontend, 40 test backend tập trung, type-check/lint và smoke Chromium. Tài liệu này không coi việc viết hướng dẫn là một lần chạy lại toàn bộ quá trình cài đặt hoặc test với key/provider thật.

## 12. Ghi chú Windows

- Dùng terminal trong thư mục clone trên máy; thay `/home/ntkien/ReadHead` bằng đường dẫn Windows của bạn.
- Tạo môi trường Python bằng `py -3.12 -m venv .venv`, kích hoạt trong PowerShell bằng `.\.venv\Scripts\Activate.ps1`.
- Có thể chạy trực tiếp `.\.venv\Scripts\python.exe -m pip install -r requirements-dev.txt`, `.\.venv\Scripts\python.exe -m alembic upgrade head`, `.\.venv\Scripts\python.exe -m app.cli.create_dev_user` và `.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log` nếu không kích hoạt venv.
- Dùng `Copy-Item .env.example .env` thay `cp` cho lần cấu hình đầu; giữ nguyên quy tắc không ghi đè `.env` hiện có.
- Khởi động Docker Desktop trước `docker compose up -d`; các bước npm và Load unpacked tương tự Linux.
- Có thể mở/sửa `.env` bằng trình soạn thảo bất kỳ. Nếu cần generate khóa, dùng Python của venv với biểu thức tại mục 3.2.

## 13. Tài liệu liên quan

- [Quickstart extension](development/extension-quickstart.md).
- [Contract backend cho extension](api/extension-backend-contract.md).
- [Trạng thái triển khai](development/implementation-status.md).
- [Backend README](../../ReadHead-BE/README.md).
- [Biến môi trường backend](../../ReadHead-BE/.docs/technical/environment-variables.md).
- [Quy trình vận hành/backup/xoay khóa](../../ReadHead-BE/.docs/development/commands.md).

## Bổ sung ngày 06/12/2026: Portal, khôi phục và chia sẻ dùng thử

- Extension: `npm run build`, sau đó **Reload** ở `chrome://extensions`. Thư mục nạp là `dist-extension` hoặc bản giải nén ZIP mới.
- Portal/help riêng: `npm run build:web` rồi `npm run preview:web`. Mở `http://127.0.0.1:5174/portal/` hoặc `/help/`. Backend cần cho phép origin 5174 trong CORS; `.env.example` đã bổ sung. Portal dùng cùng User ID và backend, nhưng lưu kết nối riêng với extension.
- Menu ngôn ngữ trên đầu giao diện đổi giữa tiếng Việt và English, độc lập ngôn ngữ dịch của AI. Công thức Markdown `$...$`/`$$...$$` hiển thị bằng KaTeX đi kèm gói cài.
- Bản nháp thường, phản hồi dở và đáp án quiz thường được lưu trên máy; mở lại đúng bài để khôi phục. Bản nháp riêng tư chỉ ở bộ nhớ. Khôi phục không tự gửi yêu cầu AI và không tự nối hội thoại cũ.
- Mất mạng: chỉnh sửa hội thoại/ghi chú và thiết lập có thể chờ đồng bộ. Xem trạng thái phía đầu giao diện hoặc mục Đồng bộ. Tạo ghi chú mới, thao tác xóa hàng loạt và các yêu cầu AI/quiz vẫn cần mạng.
- Xung đột: kiểm tra bản máy chủ rồi chọn giữ bản trên máy hoặc bỏ thay đổi cục bộ. Mục máy chủ đã xóa không được tự khôi phục. Đổi hồ sơ xóa cả hàng đợi chưa gửi của phiên cũ, nên xử lý các thay đổi đang chờ trước khi đổi.
- Iframe: chọn một đoạn văn bên trong iframe để chuyển nguồn đọc sang frame đó. Trang/frame trong blacklist không được dùng. Bấm trích dẫn để xem đoạn trên nguồn; nếu văn bản đã đổi hoặc xuất hiện nhiều lần, ứng dụng báo không tìm thấy vị trí duy nhất.

### Gửi cho người khác dùng với backend ở máy bạn

1. Gửi ZIP extension, URL backend HTTPS và hướng dẫn nạp thư mục. Không gửi `.env`, database hay key cá nhân. Mỗi người tạo hồ sơ và nhập BYOK riêng.
2. Máy bạn phải bật, PostgreSQL/Redis/backend và tunnel phải tiếp tục chạy. Ngủ máy, đổi mạng hoặc tắt tunnel sẽ làm người khác mất kết nối. `localhost` trên máy người nhận không trỏ tới máy bạn.
3. Tunnel chỉ chuyển tiếp tới `http://127.0.0.1:8000`, không cần mở cổng PostgreSQL/Redis và không cần đổi Uvicorn sang `0.0.0.0` khi tunnel chạy cùng máy.
4. Chọn tunnel hỗ trợ SSE và kiểm tra một phản hồi AI từ máy ngoài mạng của bạn. Cloudflare **Quick Tunnel** (`trycloudflare.com`) hiện không hỗ trợ SSE theo tài liệu nhà cung cấp: https://developers.cloudflare.com/tunnel/get-started/quick-tunnels/ . Tunnel có tên với hostname riêng là luồng khác, cần cấu hình và kiểm thử riêng.
5. Nếu dùng ngrok, frontend đã thêm header `ngrok-skip-browser-warning` đúng hostname ngrok cho REST/health/SSE; backend cho phép header qua CORS. Đây chỉ là xử lý trang cảnh báo HTML, không phải biện pháp xác thực. Xem https://ngrok.com/docs/faq/browser-warning . Chưa có tunnel thật được mở hoặc kiểm thử từ Internet trong workspace.
6. Bản hiện tại chỉ phù hợp nhóm dùng thử tin cậy. `X-User-ID` không chứng minh danh tính; người biết ID có thể đọc/sửa/xóa dữ liệu và gọi AI bằng key đã lưu của hồ sơ đó. HTTPS/tunnel/CORS không khắc phục điều này. Trước khi mở cho người lạ, cần thêm cơ chế kiểm soát truy cập phù hợp; không phải bắt buộc dùng refresh token.

PDF/OCR, ML, triển khai công khai và phát hành Chrome Web Store chưa thực hiện theo lựa chọn của chủ dự án.
