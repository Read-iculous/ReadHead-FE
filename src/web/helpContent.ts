export const helpContent = [
  {
    id: "start",
    title: "Cài đặt & bắt đầu",
    enTitle: "Install & get started",
    vi: "1. Mở chrome://extensions và bật Chế độ dành cho nhà phát triển.\n2. Chọn Tải tiện ích đã giải nén, trỏ đến thư mục dist-extension.\n3. Bấm ReadHead, nhập tên và địa chỉ backend. Mỗi người nên tạo hồ sơ riêng.\n4. Mở Cài đặt → API key, thêm key của bạn và chọn model.\n5. Tải lại bài viết đang mở. Chọn một đoạn văn hoặc mở Side Panel bằng Ctrl+Shift+Y.",
    en: "1. Open chrome://extensions and enable Developer mode.\n2. Choose Load unpacked and select dist-extension.\n3. Open ReadHead and enter your name and backend address. Create a separate profile for each person.\n4. Open Settings → API key, add your own key and choose a model.\n5. Reload an open article. Select a passage or open the Side Panel with Ctrl+Shift+Y.",
  },
  {
    id: "reading",
    title: "Đọc, ghi chú & quiz",
    enTitle: "Read, annotate & practice",
    vi: "Chọn Giải thích, Tóm tắt hoặc Dịch từ thanh công cụ trên đoạn văn. Bạn cũng có thể đọc cả bài trong panel rồi đặt câu hỏi. Nhấn Dừng để kết thúc phản hồi. Tham chiếu cho phép mở đúng đoạn trên trang khi tìm được vị trí duy nhất.\nLưu đoạn chọn vào Thư viện; bấm đoạn đã đánh dấu trên trang để sửa màu hoặc ghi chú.\nQuiz gồm 3–5 câu hỏi. Chọn đủ đáp án trước khi nộp. Mỗi bài có một lượt nộp; bản nháp đáp án thường được lưu trên máy.",
    en: "Choose Explain, Summarize or Translate from a selected passage. You can also extract the article in the panel and ask a question. Press Stop to end a response. Citations can reveal a passage when its position is unambiguous.\nSave a selection to your Library; click a marked passage on the page to edit its note or color.\nQuizzes have 3–5 questions. Answer all questions before submitting. Each quiz allows one submission; regular answer drafts are stored on your device.",
  },
  {
    id: "keys",
    title: "API key & lỗi AI",
    enTitle: "API keys & AI errors",
    vi: "ReadHead hỗ trợ Gemini, OpenAI và Claude qua backend. Key được mã hóa ở backend; trình duyệt chỉ giữ thông tin đã che. Bạn tự quản lý hạn mức và chi phí tại nhà cung cấp.\nKey không hợp lệ: thay key hoặc kiểm tra lại quyền. Hết hạn mức: kiểm tra billing/quota. Model không khả dụng: chọn model được tài khoản hỗ trợ. Timeout: đợi rồi thử thủ công. ReadHead không tự gửi lại yêu cầu AI.",
    en: "ReadHead supports Gemini, OpenAI and Claude through the backend. Keys are encrypted on the server; the browser retains masked metadata only. Manage costs and quotas with your provider.\nInvalid key: replace the key or check permissions. Quota exceeded: check provider billing and limits. Model unavailable: select a model your account supports. Timeout: wait and retry manually. ReadHead never automatically resends AI requests.",
  },
  {
    id: "offline",
    title: "Bản nháp & ngoại tuyến",
    enTitle: "Drafts & offline use",
    vi: "Bản nháp thường được lưu trên máy tối đa 30 ngày, giới hạn 50 mục mỗi loại. Quiz riêng tư không được lưu bền vững. Dữ liệu lưu trên máy được tách theo hồ sơ và máy chủ; đổi hồ sơ sẽ xóa dữ liệu cục bộ của phiên cũ.\nChỉnh sửa hội thoại và ghi chú có thể chờ trong hàng đợi khi mất mạng. Kết nối lại sẽ đồng bộ; xung đột cần bạn chọn bản muốn giữ. AI và tạo quiz cần mạng, không nằm trong hàng đợi. Khi đầy 500 thay đổi, ứng dụng từ chối thêm để bảo vệ dữ liệu đã có.",
    en: "Regular drafts remain on the device for up to 30 days, limited to 50 entries per type. Private quizzes are kept in memory only. Local data is isolated by profile and server; disconnecting purges the previous session’s local data.\nConversation and note edits can wait in an offline queue. Reconnecting starts synchronization; conflicts require your choice. AI and quiz generation require a connection and are never queued. At 500 pending changes, new changes are refused to preserve existing work.",
  },
  {
    id: "privacy",
    title: "Quyền riêng tư",
    enTitle: "Privacy",
    vi: "Chỉ gửi văn bản đã chọn hoặc bài đọc khi bạn yêu cầu AI; gợi ý chủ động chỉ hoạt động khi bạn bật. Bộ lọc thông tin nhạy cảm chặn yêu cầu trước khi gửi, trừ khi bạn chủ động xác nhận bỏ qua cho đúng yêu cầu đó.\nChế độ riêng tư không lưu hội thoại, quiz và lượt đọc mới trên máy chủ. Ghi chú được lưu khi bạn chủ động chọn lưu. Danh sách chặn áp dụng cả trang chính và iframe. Tắt extension trong popup sẽ dừng AI và khôi phục kiểu chữ.\nBản hiện tại kết nối bằng User ID, dành cho backend phát triển. Giữ kín ID khôi phục. Chưa triển khai công khai hay phát hành cửa hàng.",
    en: "Selected text or article content is sent when you request AI help; proactive hints run only when enabled. Sensitive-content checks block requests unless you explicitly approve an override for that request.\nPrivacy mode prevents new conversations, quizzes and reading visits from being retained on the server. Notes are stored when you explicitly save them. Blocked domains apply to the main page and frames. Turning the extension off stops AI and restores page typography.\nThis version uses User ID identity for a development backend. Keep your recovery ID private. Public deployment and store release are deferred.",
  },
  {
    id: "trouble",
    title: "Khắc phục sự cố",
    enTitle: "Troubleshooting",
    vi: "Không đọc được trang: tải lại trang sau khi cài extension; kiểm tra trang HTTP/HTTPS và danh sách chặn. Với bài nằm trong iframe, chọn một đoạn bên trong iframe để đặt nguồn đọc. Trang SPA thay đổi nội dung sẽ được cập nhật lại.\nKhông kết nối backend: kiểm tra địa chỉ, backend đang chạy và CORS. localhost trên máy người khác là chính máy họ.\nNguồn trích dẫn không tìm thấy: nội dung có thể đã đổi hoặc đoạn xuất hiện nhiều lần; mở lại bài gốc để kiểm tra.\nPDF/OCR và ML chưa triển khai trong đợt này.",
    en: "Cannot extract a page: reload it after installation; check that it uses HTTP/HTTPS and is not blocked. For an article inside an iframe, select a passage inside that frame to choose it as the reading source. SPA content changes are observed.\nBackend unreachable: check the address, running backend and CORS. localhost on another person’s computer refers to their computer.\nCitation not found: content may have changed or the passage may occur more than once; inspect the original article.\nPDF/OCR and ML are outside this release.",
  },
];
