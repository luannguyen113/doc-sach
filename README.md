# Đọc sách

App đọc sách cá nhân (PWA): PDF, EPUB, MOBI, PRC, AZW3. Sách lấy từ Google Drive, đọc được offline, chạy trên Samsung Fold, tablet và laptop.

## Giai đoạn P1 (bản này)
- Đăng nhập Google, quét thư mục `Đọc sách/<Thể loại>/` trên Drive.
- Hai chế độ đọc: **Sách chữ** (vừa chiều rộng) và **Truyện tranh** (lật phải → trái, 2 trang khi mở Fold).
- Tải offline: Wi-Fi thì tự tải tập đang đọc và tập kế tiếp; 4G thì hỏi trước. Mở sách chưa tải bằng 4G chỉ lấy những trang đang đọc.
- Tập đọc xong tự xoá khỏi máy (file trên Drive giữ nguyên).
- Đồng bộ trang đang đọc giữa các máy qua file ẩn trong Google Drive (appDataFolder).
- Ghi phiên đọc và streak (thống kê chi tiết ở P2).

## Highlight & tìm kiếm (v1.7.0)
- Sách chữ có lớp chữ bên trong: giữ tay lên một từ, kéo để chọn cụm → thanh **Highlight · Ghi chú · Tìm Google · Sao chép**.
- Highlight lưu trang, đoạn chữ, vị trí, ghi chú, tag; xem lại ở tab **Ghi chép → Highlight**, bấm để mở đúng trang. Chạm vào highlight trên trang để sửa/xoá.
- PDF dạng ảnh scan chưa hỗ trợ (để sau: khoanh vùng → Gemini đọc chữ).

## Đánh giá khi đọc xong (v1.10.0)
- Đọc xong một cuốn (PDF hoặc sách giấy), app hỏi chấm **điểm nguyên 1–10** (bắt buộc) và **nhận xét** (không bắt buộc).
- Bộ nhiều tập chấm cho **cả bộ**: đọc xong một tập mà thư viện chưa có tập sau thì app hỏi “Đây có phải tập cuối của bộ?”. Nếu thư viện còn tập sau thì app không hỏi.
- PDF: app hỏi khi lật quá trang cuối hoặc khi về thư viện. Sách giấy: app hỏi ngay sau khi ghi lần đọc tới trang cuối, hoặc khi đổi trạng thái sang “Đã đọc xong”.
- “Để sau” → thẻ sách mang nhãn **Chưa đánh giá**, app không nhắc lại. Điểm hiện trên thẻ sách/bộ (vd **8/10**), bấm vào để sửa. Mỗi cuốn/bộ chỉ giữ điểm mới nhất.
- Đánh giá tay: nút “Đánh giá” trên thẻ sách đã đọc xong, “Đánh giá bộ” khi mở rộng thẻ bộ, hoặc trong trang chi tiết sách giấy.
- Lưu ở `js/ratings.js`, đồng bộ chung file ẩn trên Drive.

## Điều tâm đắc cho bài viết & podcast (v1.11.0)
- Hộp lưu/sửa bài viết (Substack, web) và tập podcast có ô **Điều tâm đắc** (không bắt buộc, không chấm điểm).
- Thẻ trong tab Ghi chép → Bài viết hiện 3 dòng đầu, chạm để xem hết. Ô tìm kiếm tìm cả trong điều tâm đắc.
- Đồng bộ cùng bài viết (trường `note`).

## Nhiều đoạn hay cho bài viết & podcast (v1.29.0)
- Mỗi bài Substack / tập podcast giữ được **nhiều đoạn hay** (`quotes` trong bản ghi bài: `id, text, note, sec, createdAt`), tách khỏi ô **Điều tâm đắc** (`note`, giữ nguyên).
- **Chia sẻ lại cùng link = thêm đoạn mới**: bài đã có thì mở thẳng hộp **Thêm đoạn hay**; Substack "Share quote" gửi kèm đoạn đã bôi thì app tự điền. Có nút **Dán** (đọc clipboard) cho đoạn đã Copy, và nút **Sửa thông tin bài** để về hộp sửa cũ.
- Link `open.substack.com/pub/<tên>/p/<bài>` được đổi về `<tên>.substack.com/p/<bài>` để không tạo bản ghi trùng.
- Podcast: mốc thời gian của đoạn (nhập `12` hoặc `12:30`); link Spotify có `?t=` thì tự điền.
- Thẻ bài có nút **❝ n đoạn hay** mở danh sách, mỗi đoạn sửa/xoá được (có Hoàn tác); nút **+** thêm đoạn tay. Đoạn hay cũng hiện trong tab **Ghi chép → Highlight** (nhóm theo bài, lọc theo tag của bài). Ô tìm kiếm tìm cả trong đoạn hay.

## Nhật ký đọc cho Claude Duet (v1.30.0)
- App tự ghi file **`Nhật ký đọc/nhat-ky-doc.md`** trên Google Drive (file thấy được) sau mỗi lần đồng bộ có thay đổi; Claude Duet đọc file này mỗi sáng để gợi ý bài Substack sát gu hơn.
- Nội dung: (1) hồ sơ gu đọc 30 ngày (số bài, đoạn hay, tag/nguồn nổi bật, bài nhiều đoạn hay nhất); (2) bài đọc 14 ngày kèm điều tâm đắc và toàn văn đoạn hay (podcast có mốc thời gian); (3) toàn bộ link đã đọc để Duet không gợi ý lại. Chỉ có bài viết và podcast, không có sách.
- Chỉ ghi khi nội dung đổi (bỏ qua dòng giờ cập nhật). Mọi máy ghi chung một file (tìm theo `appProperties.docsach = readlog`); file bị xoá trên Drive thì app tạo lại.
- Quyền: thêm `drive.file` (chỉ chạm file do app tạo). Không bắt buộc: chưa cấp thì app vẫn chạy, Cài đặt hiện nút **Cấp quyền**.
- **Cài đặt → Nhật ký đọc cho Claude Duet**: công tắc tự ghi (mặc định bật, đồng bộ giữa các máy), **Ghi ngay**, **Copy nhật ký** (dán tay khi chưa ghi được), **Mở file trên Drive**.
- Mã: `js/readlog.js` (`buildLog` thuần, kiểm thử được).

## Phút Substack & streak 5 phút (v1.34.0)
- Bài Substack (bài viết, không gồm podcast) là **proxy thời gian đọc**: mỗi bài **3 phút** ở ngày lưu bài, mỗi đoạn hay **1 phút** ở ngày lưu đoạn. Cấu hình: `CONFIG.articleMin`, `CONFIG.quoteMin`.
- Phút này tính như phiên đọc ở mọi chỗ: giờ đọc, số phiên, heatmap, ống 7 ngày/14 ngày, thể loại "Bài viết", Nếp đọc (khung giờ theo giờ lưu, kênh **Substack**). Không vào nhịp hoàn thành/tỷ lệ treo và không làm "Đọc gần nhất".
- Phiên Substack là **phiên ảo** (`articleSessions()` trong `js/articles.js`), sinh lại mỗi lần tính, không lưu vào `sessions` và không đồng bộ. Tính lùi cho mọi bài cũ.
- **Streak**: một ngày phải có tổng từ **5 phút** (mọi kênh) mới tính (`CONFIG.streakMin`); áp cho cả lịch sử nên "dài nhất" có thể giảm.

## Chia sẻ bài & đoạn hay ra app chat (v1.35.0)
- Thẻ bài/tập podcast có nút **Chia sẻ** (giữa nút sửa và nút xoá). Hộp Chia sẻ: tick đoạn hay muốn gửi (mặc định chọn hết, có Chọn hết/Bỏ chọn hết), xem trước nội dung, rồi **Chia sẻ** (bảng Chia sẻ của máy: Zalo, Messenger, Telegram…) hoặc **Sao chép**. Máy không có bảng Chia sẻ thì chỉ còn Sao chép.
- Nội dung: mỗi đoạn `❝ …` (podcast thêm `(phút mm:ss)`), rồi `— tiêu đề`, `(nguồn · Substack)` hoặc `(🎧 chương trình)`, link đã làm sạch. Tất cả gửi trong một khối `text`, không tách `url` (vài app chat chỉ giữ link).
- Không gửi ghi chú của đoạn và điều tâm đắc. Bài chưa có đoạn hay thì gửi tiêu đề + link.
- Mã: `shareText()` thuần trong `js/articles.js`; hộp `openShareSheet()` trong `js/app-notes.js`.

## Tóm tắt tới đây (v1.33.0)
- Sách chữ (PDF chế độ Sách chữ có lớp chữ, EPUB/MOBI/PRC/AZW3): nút **Tóm tắt tới đây** trong bảng ⋯ (PDF) hoặc Aa (EPUB). Truyện tranh, CBZ, PDF scan không có.
- **Chống spoil**: chỉ gửi chữ từ đầu sách tới chỗ đang hiện (PDF: tới trang cuối đang hiện, đã bỏ số trang/tiêu đề lặp; EPUB: các chương trước lấy trọn, chương đang mở chỉ tới chỗ đang hiện). Lời nhắc cấm Gemini dùng hiểu biết có sẵn về tác phẩm. Với truyện nổi tiếng vẫn có rủi ro, app ghi rõ dưới bản tóm tắt.
- **Sách dài**: chia đoạn cố định (PDF 40 trang; EPUB gom chương theo dung lượng ~300 KB). Đoạn đã đọc qua được ghi chú một lần, lưu ở `kv recapNotes` (kèm mã băm chữ; file đổi thì làm lại); phần đang đọc dở gửi nguyên văn (tối đa 120.000 ký tự cuối).
- **Bộ nhiều tập**: nếu tập ngay trước có bản tóm tắt đã lưu thì nối vào làm bối cảnh.
- Kết quả 150–250 từ, 3 phần: Nhân vật đã xuất hiện · Diễn biến chính · Đang dừng ở đâu. Lưu ở `kv recaps` theo sách (riêng từng máy, không đồng bộ); mở lại đúng chỗ thì hiện ngay, không gọi Gemini; đọc tiếp thì có nút **Tóm tắt tới chỗ này**. Không tính vào giờ đọc.
- **Gợi ý**: mở lại cuốn sách chữ đang đọc dở mà hơn 7 ngày chưa mở → thông báo một chạm "Tóm tắt tới đây"; không tự gọi Gemini.
- Mã: `js/recap.js` (chia đoạn, lời nhắc, gọi Gemini dạng chữ), `js/app-recap.js` (bảng hiển thị, gợi ý); `recapSource()` trong `reader.js` và `ebook.js`.

## Nếp đọc (v1.32.0)
- Khối **Nếp đọc** trong Thống kê (sau heatmap), theo kỳ Tuần/Tháng/Năm đang chọn. Dưới 10 phiên hợp lệ thì báo "cần thêm x phiên".
- **Chân dung một dòng** do app gán theo ngưỡng cố định, không dùng AI: khung giờ chiếm ≥ 40% → "Đọc <khung>"; trung vị phiên ≥ 30′ "phiên dài", ≤ 10′ "phiên ngắn"; thể loại ≥ 50% → "nghiêng <thể loại>"; nghe ≥ 40% "nghe nhiều"; sách giấy ≥ 40% "chuộng sách giấy".
- **Khung giờ** (6 khung, theo giờ bắt đầu phiên, không gồm sách giấy) · **Độ dài phiên** (<10′, 10–30′, 30–60′, ≥60′, trung vị) · **Ngày trong tuần** · **Kênh đọc** (màn hình / nghe / sách giấy) · **Nhịp hoàn thành** (trung vị số ngày từ phiên đầu tới ngày xong; trong các cuốn bắt đầu trong kỳ, tỷ lệ đang treo = sách giấy Bỏ dở hoặc chưa xong và hơn 30 ngày chưa mở).
- Mã: `js/dna.js` (`computeDna` thuần, kiểm thử được).

## Kệ thông minh (v1.31.0)
- Ở kiểu **Kệ sách**, các kệ ✦ nằm trên kệ thể loại; kệ không có sách thì tự ẩn. Thanh thể loại có thêm nút ✦ cho từng kệ.
- 5 kệ có sẵn: **Đang đọc dở** (mở trong 14 ngày, chưa xong) · **Bỏ quên** (đã bắt đầu, hơn 30 ngày chưa mở) · **Chưa mở** · **Chờ đánh giá** (xong, đã bấm "Để sau") · **Đáng đọc lại** (từ 9 điểm, gồm cả sách đã dọn khỏi Drive: bìa mờ, ghi "đã dọn", chạm thì nhắc chép lại file).
- Một mục trên kệ = một cuốn lẻ, một bộ (tính trạng thái theo cả bộ), một sách giấy hoặc bộ sách giấy.
- **⇅ Sắp xếp kệ** có thêm phần Kệ thông minh: bật/tắt, ↑↓ xếp thứ tự, **Tạo kệ thông minh** với điều kiện cộng dồn (thể loại, loại sách, trạng thái, điểm tối thiểu, số ngày chưa mở); kệ tự tạo sửa/xoá được.
- Lưu ở pref `smartShelves` (`{ list: [{ id, on, name?, rules? }] }`), đồng bộ giữa các máy. Logic lọc thuần ở `js/smart.js`.

## Sách dàn chữ: EPUB, MOBI, PRC, AZW3 (v1.12.0)
- Chép file vào cùng thư mục thể loại trên Drive như PDF; thẻ sách hiện thêm nhãn định dạng (vd **EPUB**).
- Chữ tự dàn theo màn hình: màn ngoài Fold 1 cột, màn trong / tablet / laptop 2 cột. Nút **Aa**: cỡ chữ (70–220%), font có chân / không chân, giãn dòng, kiểu đọc **Lật trang** hoặc **Cuộn dọc**. Tuỳ chọn chữ dùng chung cho mọi sách và đồng bộ giữa các máy.
- Nút **Mục lục** (hoặc chạm dòng tên chương ở dưới) để nhảy chương. Chạm cạnh trái/phải để lật, chạm giữa để hiện/ẩn thanh công cụ, vuốt ngang để lật.
- Mở lần đầu: tải trọn file (thường 1–5 MB) rồi giữ luôn bản offline. Số byte giống nhau nên dùng 4G cũng không tốn thêm.
- **Trang quy đổi**: 1 trang ≈ 1.500 ký tự, không đổi theo cỡ chữ hay màn hình, nên tiến độ, phiên đọc, streak và thống kê khớp giữa các máy. Vị trí đọc nhớ chính xác tới đoạn (CFI), không phụ thuộc trang.
- Sách có DRM (mua trên Kindle) không mở được.
- An toàn: file sách tải trên mạng có thể chứa JavaScript; app chặn bằng CSP (`index.html`) và gỡ thẻ script trước khi hiển thị.

## Highlight, ghi chú, dấu trang cho EPUB/MOBI & nền sáng/tối (v1.13.0)
- Sách dàn chữ: giữ tay chọn chữ → thanh **Highlight · Ghi chú · Tìm Google · Sao chép**, giống PDF. Highlight neo bằng CFI (`cfi` trong bản ghi, `source: 'epub'`), xem lại ở tab Ghi chép → Highlight, bấm để mở đúng đoạn. Chạm highlight trong sách để sửa/xoá.
- **Dấu trang** cho cả PDF và sách dàn chữ: nút dấu trang trên thanh trên cùng (tô đầy = chỗ đang xem đã có dấu trang, bấm lại để bỏ). Danh sách: sách dàn chữ ở hộp **Mục lục → tab Dấu trang**; PDF ở **⋯ → Dấu trang…**. Lưu ở `js/bookmarks.js`, đồng bộ chung file ẩn trên Drive.
- **Nền**: Theo máy / Sáng / Tối, chọn trong Cài đặt hoặc bảng tuỳ chọn khi đọc. Lưu riêng từng máy (`js/theme.js`, chạy trước app để không nháy màu). Nền tối: trang PDF sách chữ đảo màu, truyện tranh giữ nguyên.

## Nghe sách (v1.14.0)
- Nút **tai nghe** trên thanh trên cùng (PDF chế độ Sách chữ và EPUB/MOBI; truyện tranh không có). App đọc to bằng giọng có sẵn của máy (Web Speech API), hết trang/chương tự lật và đọc tiếp; câu đang đọc được tô xanh.
- Thanh nghe ở đáy: **Lùi 1 câu · Phát/Dừng · Tiến 1 câu · Tốc độ (0,5×–2×, bước 0,1) · Hẹn giờ tắt (15/30/60 phút, hết chương) · Tắt**. Đổi tốc độ thì đọc lại câu đang đọc với tốc độ mới; tốc độ nhớ theo lần trước và đồng bộ giữa các máy (pref `ttsRate`).
- **Nghe từ đoạn đã chọn (v1.14.1):** giữ tay chọn chữ → thanh **Highlight · Ghi chú · Nghe · Tìm Google · Sao chép** → bấm **Nghe** để đọc từ câu chứa đầu đoạn đã chọn (đang nghe thì chuyển sang câu đó).
- Bắt đầu từ đầu phần đang hiện. Đang nghe mà chạm vào một câu khác ở giữa trang thì đọc từ câu đó; chạm cạnh trái/phải vẫn lật trang, lật tay thì đọc lại từ đầu trang mới.
- PDF: bỏ số trang và tiêu đề lặp ở mép trên/dưới trang (mức cố gắng: dòng trong 8% mép trang, là số trang hoặc ngắn và cách xa thân bài; PDF có gắn nhãn Artifact thì bỏ theo nhãn). Câu bị cắt ở cuối trang được ghép với đầu trang sau. Hết chương theo mục lục PDF; PDF không có mục lục thì không hẹn được theo chương.
- Giọng: tự chọn theo ngôn ngữ của trang (có dấu tiếng Việt → giọng Việt, còn lại → giọng Anh; EPUB ưu tiên ngôn ngữ ghi trong sách). Chọn giọng ở **Cài đặt → Nghe sách**, lưu riêng từng máy (localStorage).
- Màn hình phải bật: app giữ màn hình không tự tắt khi nghe; tắt màn hình hoặc chuyển app thì tự tạm dừng (giới hạn của trình duyệt).
- Thống kê: thời gian nghe vẫn tính vào giờ đọc và streak; phiên đọc có thêm `listenSec`, màn Thống kê hiện thêm ô **giờ nghe sách** và tỷ lệ nghe/đọc.
- Mã: `js/tts.js` (bộ điều khiển, tách câu, giọng đọc); phần lấy chữ/tô sáng/lật trang nằm trong `reader.js` và `ebook.js` (các hàm `tts*`).

## Hình nền tải lên (v1.18.0)
- **Cài đặt → Hình nền:** Chọn ảnh / Đổi ảnh / Bỏ hình nền, độ rõ Nhạt / Vừa / Rõ. Chỉ hiện ở Thư viện, Ghi chép, Thống kê, Cài đặt; trình đọc vẫn dùng nền màu (`body:has(.rd)` ẩn hình).
- `js/wallpaper.js`: thu nhỏ ảnh (cạnh dài ≤ 1600px, JPEG 0,85) rồi lưu trong IndexedDB `kv/wallpaper`, độ rõ trong `localStorage.wallLevel`. Riêng từng máy, không đồng bộ.
- Lớp `#wall` cố định sau nội dung, có lớp phủ `--bg` (độ mờ 0,85 / 0,7 / 0,5) nên tự hợp với mọi nền màu, kể cả Tối; thẻ nội dung vẫn đặc nên chữ luôn rõ.

## Nền Kem và Xám xanh (v1.17.0)
- Nền có 5 lựa chọn: **Sáng / Kem / Xám xanh / Tối / Theo máy** (Cài đặt và bảng tuỳ chọn khi đọc), lưu riêng từng máy (`localStorage.theme`). Theo máy chỉ đổi giữa Sáng và Tối.
- `js/theme.js` gắn `<html data-theme="light|sepia|mist|dark">` và đổi màu thanh trạng thái; giá trị lạ thì về Theo máy.
- Kem `#F4ECD8` / chữ `#3B2F20`; Xám xanh `#EAEFF3` / chữ `#1F2A33`. Trang PDF sách chữ nhuộm theo `--paper` bằng `mix-blend-mode: multiply` (nền trắng thành màu giấy, chữ đen giữ nguyên); truyện tranh giữ nguyên màu. EPUB lấy màu chữ từ `--text`, nền trong suốt nên theo nền app.

## Giọng Google — nghe khi tắt màn hình (v1.16.0)
- **Cài đặt → Nghe sách → Giọng Google / Giọng của máy.** Giọng Google dùng Cloud Text-to-Speech (WaveNet tiếng Việt `vi-VN-Wavenet-A` mặc định, tiếng Anh `en-US-Wavenet-F`), cần API key (pref `ttsKey`, đồng bộ giữa các máy). Không có key / chọn Giọng của máy thì dùng giọng có sẵn như trước.
- **Cách chạy:** mỗi lần gửi một nhóm câu (đoạn đầu sau thao tác của người dùng ~350 ký tự cho nhanh có tiếng, các đoạn sau ~1.500 ký tự, ≤ 4.500 byte) dạng SSML có `<mark>` từng câu → MP3 + mốc thời gian từng câu (`v1beta1/text:synthesize`, `enableTimePointing`). Phát bằng một thẻ `<audio>` nên Chrome Android vẫn phát khi tắt màn hình; câu đang đọc, tiến độ và lật trang đi theo mốc thời gian.
- **Chuẩn bị trước:** đang phát đoạn nào thì tạo luôn đoạn kế tiếp; hết trang PDF thì tạo trước đầu trang sau (`Reader.ttsPeek`, lấy chữ từ textContent không cần vẽ trang, ghép nửa câu cuối trang giống hệt khi đọc thật nên dùng lại được âm thanh). EPUB: tạo trước trong cả chương.
- **Tốc độ** đổi bằng `audio.playbackRate`, không tạo lại âm thanh. **Tạm dừng → nghe tiếp** đúng chỗ trong đoạn.
- **Màn hình khoá** (Media Session): tên sách, Phát/Dừng, Lùi/Tiến 1 câu. Hệ thống tự dừng (rút tai nghe, cuộc gọi) thì nút trong app cập nhật theo.
- **Không giữ màn hình sáng** khi dùng giọng Google; phiên đọc vẫn đếm giờ đọc/giờ nghe khi tắt màn hình (tính theo đồng hồ thật, `sessTick`).
- **Chặn chi phí:** đếm ký tự tính phí (SSML trừ `<mark>`) theo tháng, lưu riêng từng máy (pref `ttsUsage:<máy>`) rồi cộng lại. Tới 3,6 triệu thì báo; tới 4 triệu (mức miễn phí WaveNet) thì tự dùng giọng của máy, trừ khi bật “Cho dùng tiếp tháng này” (pref `ttsAllowOver` = tháng).
- **Tự về giọng của máy** khi mất mạng, key bị từ chối hoặc Google báo lỗi (có thông báo).
- PDF: chữ để đọc giờ tính thuần từ textContent (`Reader.pageItems`, `Reader.spreadText`) cho cả trang đang hiện và trang sắp đọc; bỏ số trang/tiêu đề theo vị trí trong trang (và theo nhãn Artifact).

## Tối ưu sau review (v1.15.0)
- **Chạm lật trang ngay** với PDF sách chữ (bỏ chạm đúp phóng to, vẫn có nút kính lúp); truyện tranh giữ chạm đúp.
- **Bản mới:** luôn hỏi GitHub bản `sw.js` mới nhất (`updateViaCache: 'none'`), kiểm tra lại mỗi khi mở app từ nền; có bản mới thì báo kèm nút **Tải lại** (không tự tải lại).
- **Thư viện khi đang tải offline:** chỉ cập nhật chữ "Đang tải x%" tại chỗ (khung `.dl-slot[data-dl]`), trạng thái đổi hẳn mới vẽ lại cả màn.
- **Nút tai nghe** đổi màu khi đang nghe (`aria-pressed`).
- **Đồng bộ:** nhớ `modifiedTime` của file trên Drive; không đổi thì không tải nội dung về, chỉ ghi lên khi dữ liệu trên máy đổi (so SHA-256). Chốt an toàn: số bản ghi trên máy ít hơn lần trước (dữ liệu máy bị xoá) thì tải đủ về rồi mới gộp.
- **Ảnh bìa:** sau mỗi lần quét Drive, xoá ảnh bìa của sách không còn trong thư viện (giữ bìa sách giấy).
- **Kiểm thử:** `python3 tests/run_all.py` (xem `tests/README.md`).

## Cấu trúc
- `index.html`, `css/app.css`: giao diện.
- `js/app.js`: thư viện, quy tắc tải theo mạng, phiên đọc, cài đặt.
- `js/ebook.js`: trình đọc sách dàn chữ (foliate-js).
- `js/reader.js`: trình đọc PDF (pdf.js, đọc từng phần qua range request, lớp chữ để chọn chữ, vẽ highlight).
- `js/bookmarks.js`: dấu trang.
- `js/theme.js`: nền sáng/tối.
- `js/tts.js`: nghe sách (đọc to, tốc độ, hẹn giờ).
- `js/cloudtts.js`: giọng Google (Cloud Text-to-Speech).
- `js/highlights.js`: lưu highlight (đồng bộ chung file ẩn trên Drive).
- `js/ratings.js`: điểm và nhận xét khi đọc xong (đồng bộ chung file ẩn trên Drive).
- `js/storage.js`: lưu offline (OPFS) và hàng đợi tải.
- `js/drive.js`, `js/auth.js`, `js/sync.js`: Google Drive, đăng nhập, đồng bộ.
- `sw.js`: service worker để app mở được khi offline.
- `tests/`: bộ kiểm thử tự động (Playwright).
- `vendor/pdfjs`: pdf.js 6.5.438 (Apache-2.0, xem `vendor/pdfjs/LICENSE`).
- `vendor/foliate`: foliate-js (MIT, xem `vendor/foliate/LICENSE` và `VERSION.txt`), chỉ gồm các file cần cho EPUB/MOBI.

Không cần build: đây là các file tĩnh, đăng bằng GitHub Pages.

## Giao diện kính lỏng + "ly tiến độ", màu chủ đạo, font chữ (v1.19.0)
- Kính mờ chỉ ở lớp điều khiển: thanh tab nổi, nút trên đầu, thanh trên/dưới và bảng **Aa** khi đọc. Chữ trong sách và thẻ sách trong danh sách vẫn nền đặc.
- **Ly tiến độ**: thẻ Đọc tiếp có mực nước dâng theo % đã đọc (sóng chạy một lần khi mở Thư viện rồi đứng yên). Bộ nhiều tập tính **cả bộ** = (số tập xong + phần tập đang đọc) / số tập trong thư viện; thẻ bộ ghi thêm “% cả bộ”. Sách giấy: mặt nước phẳng.
- Streak 14 ngày thành 14 ống, mức nước theo số phút (đầy ở 90 phút). Thống kê có thêm 7 ống phút đọc; hôm nay chưa đọc mà streak đang chạy thì hiện cảnh báo kèm nút **Đọc tiếp**.
- Đang nghe sách: nút tai nghe gợn sóng. Thanh kéo vị trí trong trình đọc là một ống có mực theo tiến độ.
- **Cài đặt → Màu chủ đạo**: Aqua Splash (mặc định, màu của năm 2027 theo Pantone), Xanh dương, Chàm, Than chì. Chỉ tô phần tiến độ; cảnh báo giữ màu riêng. Riêng từng máy.
- **Cài đặt → Font chữ** (hoặc bảng Aa khi đọc EPUB): Có chân, Không chân, **Literata**, **Be Vietnam Pro**, **Bitter**. Đổi cả màn ngoài lẫn trang sách EPUB/MOBI/PRC; PDF giữ font trong file. 3 font sau đóng gói trong `fonts/` (SIL OFL 1.1), đủ dấu tiếng Việt, đọc được offline. Lần đầu lấy theo font đọc EPUB đã chọn trước đây. Riêng từng máy.

## Cài đặt gom nhóm (v1.20.0)
- Màn Cài đặt còn 2 nhóm lớn, mặc định thu gọn, bấm tiêu đề để mở: **Giao diện & trải nghiệm** (nền, màu chủ đạo, font chữ, hình nền) và **Cài đặt** (nghe sách, thư mục Drive, Gemini, tải offline, bộ nhớ, đồng bộ, tài khoản).
- Dòng dưới tiêu đề nhóm Giao diện tóm tắt lựa chọn hiện tại. Trong lúc dùng app, nhóm đang mở được giữ nguyên khi màn vẽ lại; mở app lần sau thì thu gọn lại.

## Thư viện dạng Kệ sách + thanh thể loại (v1.21.0)
- Mặc định **Kệ sách**: mỗi thể loại một kệ bìa to, vuốt ngang. Dưới bìa có vạch mực tiến độ, tên và một dòng trạng thái (%, Xong · điểm, Chưa đọc, Sách giấy). Bộ nhiều tập hiện bìa xếp chồng, ghi “% cả bộ · x/y tập”; chạm để mở tập đang đọc / tập kế tiếp.
- Thanh nổi ở đầu (dính khi cuộn): nút đổi **Kệ sách / Danh sách** (nhớ riêng từng máy) và các nút **Tất cả · <thể loại> <số>** để nhảy nhanh tới đúng kệ.
- **Xem hết** ở mỗi kệ: chuyển sang Danh sách (dạng thẻ như trước, có nút tải, mở rộng bộ, đánh giá) và cuộn tới thể loại đó.

## Sắp xếp kệ (v1.22.0)
- Nút **⇅** trên thanh nổi của Thư viện mở bảng **Sắp xếp kệ** với 3 chế độ: **Tự sắp xếp** (kéo tay nắm hoặc bấm ↑↓), **Đọc gần đây** (kệ có sách mới đọc lên đầu), **Theo tên** (A → Z, mặc định).
- Thứ tự dùng chung cho Kệ sách, Danh sách, thanh thể loại và đồng bộ giữa các máy (prefs `shelfOrder`).
- Tự sắp xếp: thể loại mới trên Drive (kể cả thư mục vừa đổi tên) tự nằm cuối, app báo một lần “Có kệ mới: …”.
