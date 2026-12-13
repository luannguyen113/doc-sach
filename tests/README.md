# Kiểm thử tự động

Chạy trước mỗi lần đẩy code để chắc tính năng cũ không bị hỏng:

```
python3 tests/run_all.py
```

Cần Python 3, Playwright (`pip install playwright`) và Google Chrome hoặc Chromium. Không cần đăng nhập Google.

## Bộ test gồm
| Phần | Kiểm tra |
|---|---|
| PDF | dấu trang, chạm cạnh lật trang ngay, highlight, nghe sách (bỏ số trang/tiêu đề, ghép câu qua trang, tự lật, tốc độ, tiến/lùi câu, chạm câu, nút Nghe trên thanh chọn chữ, hẹn giờ), ẩn nút nghe ở chế độ truyện tranh |
| EPUB | nghe sách (tách câu, sang chương, chạm câu, nút Nghe, hẹn "hết chương"), highlight, dấu trang |
| Cài đặt | danh sách giọng đọc, nghe thử |
| Thư viện | thẻ sách có khung cập nhật % tải tại chỗ |
| Giọng Google | dùng khi có key, SSML có mốc câu, đoạn đầu ngắn, tô câu, nút màn hình khoá, tắt màn hình vẫn phát, đổi tốc độ không tạo lại, đọc hết sách và tự lật, ghép câu qua trang, chuẩn bị trước không gửi trùng, đếm ký tự, tạm dừng nghe tiếp, key lỗi/hết mức miễn phí thì về giọng của máy, EPUB, Cài đặt (key, danh sách giọng, nghe thử) |
| Nền | 5 lựa chọn, Kem/Xám xanh đổi nền app và thanh trạng thái, giữ sau khi mở lại, giá trị lạ về theo máy, trang PDF sách chữ nhuộm màu giấy, chữ EPUB đổi theo nền |
| Hình nền | chọn ảnh thì hiện sau nội dung, ảnh xem trước, độ rõ, giữ sau khi mở lại, bỏ hình nền |
| Nhật ký đọc | hồ sơ 30 ngày, bài 14 ngày kèm đoạn hay, podcast có mốc giờ, mục link đã đọc bỏ bài đã xoá, chỉ đổi giờ thì không ghi, lần đầu tạo thư mục + file, sửa thì ghi đè đúng file, file bị xoá thì tạo lại, thiếu quyền báo ScopeError, Cài đặt (công tắc, nút Cấp quyền) |
| Kệ thông minh | 5 kệ có sẵn đúng sách và thứ tự, nằm trên kệ thể loại, sách đã dọn hiện mờ, tắt kệ, xếp thứ tự, tạo/sửa/xoá kệ tự tạo, lưu đồng bộ, Danh sách không có kệ ✦, kệ trống tự ẩn |
| Nếp đọc | chưa đủ phiên, bỏ phiên < 1 phút, khung giờ không gồm sách giấy, độ dài phiên + trung vị, kênh đọc, ngày trong tuần, nhịp hoàn thành, tỷ lệ treo, chân dung theo ngưỡng, hiện trên Thống kê |
| Tóm tắt tới đây | chia đoạn PDF/EPUB, ghi chú đoạn đã đọc không gửi lại, PDF chỉ gửi tới trang đang đọc, lời nhắc chống spoil, EPUB chương đang mở chỉ tới chỗ đang hiện, ẩn ở truyện tranh, gợi ý khi hơn 7 ngày chưa mở, bảng 3 phần bỏ Markdown, mở lại đúng chỗ không gọi Gemini (Gemini được trả lời giả) |
| Đồng bộ | lần đầu tạo file, không đổi thì không tải/ghi, sửa trên máy thì chỉ ghi, máy khác sửa thì tải về gộp, dữ liệu máy bị xoá thì không ghi đè mất dữ liệu |

## File
- `harness.html`: mở trình đọc PDF/EPUB với file mẫu trong `samples/`.
- `sync.html`, `fake_drive.js`: kiểm thử đồng bộ với Google Drive giả.
- `fake_speech.js`: giọng đọc giả (Chrome không giao diện không có giọng thật).
- `samples/book.pdf` (3 trang, có tiêu đề đầu trang, số trang, một câu vắt qua trang) và `samples/book.epub` (2 chương).
