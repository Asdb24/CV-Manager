# Kịch bản demo M2: Tính năng "Đề xuất AI" (5–7 phút)

Tài liệu này dành cho người trình bày khi bảo vệ mốc M2 (hai AI chạy ngay trên máy hỗ trợ chấm CV). Thời lượng thiết kế chuẩn là **6 phút** (nằm trong khung **5–7 phút**).

> **Về 6 ảnh trong thư mục này:** đó là ảnh chụp giao diện thật từ kiểm thử tự động, nhưng dữ liệu AI trong ảnh là dữ liệu mô phỏng, không phải kết quả AI thật. Các ảnh không chụp cùng một hồ sơ (ảnh 03 có 4 tiêu chí, trích dẫn ở trang 2; ảnh 04 và 05 có 3 tiêu chí, trang 1), và ảnh 06 giống hệt ảnh 02. Khi chiếu ảnh, nói rõ với hội đồng rằng đó là dữ liệu mô phỏng và không dùng ảnh để nói về chất lượng AI. Phần demo trực tiếp dùng kết quả AI thật chạy trên máy demo.

## 1. Mục tiêu và 4 điểm nhấn cần làm rõ

Trong buổi demo, người trình bày cần truyền đạt rõ nguyên tắc xuyên suốt: AI chỉ đóng vai trò gợi ý tham khảo, không tự quyết định điểm hay giai đoạn tuyển dụng, và dự án chưa công bố độ chính xác vì bước kiểm định trên tập dữ liệu độc lập chưa chạy.

Bốn điểm nhấn bắt buộc phải chỉ rõ trên màn hình:

1. **Chạy hoàn toàn trên máy (không gửi dữ liệu ra mạng):** Hai mô hình chạy trên máy tính cá nhân, lần lượt từng mô hình để giữ mức dùng RAM trong giới hạn, bảo vệ dữ liệu CV.
2. **Trích dẫn nguyên văn mở đúng trang PDF:** Nhận định của từng tiêu chí gắn kèm đoạn trích nguyên văn từ CV (tóm tắt, điều cần xác minh và câu hỏi phỏng vấn không có trích dẫn riêng); bấm vào nút số trang sẽ mở đúng trang của đúng phiên bản CV mà AI đã đọc.
3. **Trung thực với mức "Chưa rõ":** Khi không có đoạn trích hợp lệ hoặc AI chưa đủ chắc chắn, ô mức để "Chưa rõ", không quy về mức 1 hay 0 điểm, và tổng điểm không được tính khi còn tiêu chí Chưa rõ có trọng số.
4. **Con người quyết định, bắt buộc ghi lý do khi khác đề xuất:** Khi đã gắn đề xuất AI, mọi tiêu chí có mức khác với AI đều phải nhập "Lý do khác đề xuất AI" trước khi lưu, kể cả tiêu chí AI để "Chưa rõ".

**Vì sao AI đang bật trong demo dù chưa kiểm định:** máy demo chạy cấu hình phát triển `infra/config/development.json`, trong đó AI được bật (`"enabled": true`) để phát triển và trình diễn. Bản phát hành chỉ bật AI mặc định khi đạt kiểm định; nếu không đạt, AI tắt mặc định ([AI_QUALIFICATION.md](../../process/AI_QUALIFICATION.md), mục 7). Nói ý này khi trả lời Câu 2 để hội đồng không thấy mâu thuẫn.

---

## 2. Chuẩn bị

### 2.1 Chuẩn bị dữ liệu (làm trước buổi bảo vệ ít nhất một ngày, trên chính máy demo)

1. **Môi trường:**
   - Chạy API và ứng dụng theo [DEVELOPMENT.md](../../process/DEVELOPMENT.md): `uv run python -m scripts.dev_stack`, rồi `npm run dev:desktop -- --config infra/config/development.json --profile development`. Dữ liệu được giữ giữa các lần chạy. Mô hình và chương trình chạy AI phải được cài sẵn theo mục "AI local (tùy chọn)" của DEVELOPMENT.md; thiếu thì khối đề xuất chỉ hiện "AI chưa khả dụng".
   - **Không** chạy `uv run python -m scripts.dev_stack --reset` (lệnh này xóa dữ liệu và tạo lại mật khẩu quản trị), kể cả trong bước đầu của mục test giao diện M1 ở DEVELOPMENT.md. **Không** chạy `scripts/ai_check.py` trước buổi bảo vệ.
   - Bộ dữ liệu mẫu của `scripts.dev_seed` chỉ có bộ 3 tiêu chí và CV 1 trang, không đủ cho Bước 3–4. Dữ liệu demo cần tự tạo như dưới đây.
2. **Tài khoản:** dùng tài khoản giả lập có quyền chấm; không để lộ mật khẩu hoặc email thật trên màn hình chia sẻ.
3. **Vị trí:** 1 vị trí tuyển dụng giả lập có bộ tiêu chí đã duyệt gồm **từ 4 tiêu chí trở lên**.
4. **Hồ sơ A (chạy AI thật từ trước):**
   - CV giả lập từ **2 trang trở lên**, tên tổ chức đều ghi "(giả định)", số điện thoại và email đều là số giả. Trang 2 nên có kinh nghiệm làm việc với thời gian và số liệu cụ thể, để AI có cơ hội trích ở trang 2.
   - Sau khi PDF được trích xuất, mở "Tài liệu CV → Xem PDF" và duyệt các dữ kiện kinh nghiệm và kỹ năng **trước khi chạy AI**: AI chỉ gợi ý những dữ kiện đã được duyệt vào lúc bấm chạy.
   - Bấm "Chạy đề xuất AI" cho Hồ sơ A và chờ xong. Không có cách tạo sẵn hay sửa đề xuất AI: AI trả kết quả nào thì trình bày kết quả đó.
   - **Ghi một tờ ghi chú** cho Hồ sơ A: với mỗi tiêu chí, nhãn trạng thái, ô mức (mức số hay "Chưa rõ"), ghi chú trong ngoặc nếu có, và trích dẫn nào nằm ở trang 2. Bước 3–4 đi theo tờ này.
   - **Chọn một tiêu chí trình diễn** cho Bước 3 và 5: có mức số từ 2 trở lên (để Bước 5 hạ được một bậc), có trích dẫn (ưu tiên trích dẫn ở trang 2), và có ít nhất 2 dữ kiện đã duyệt nằm đúng chỗ câu trích, trong đó ít nhất 1 dữ kiện kinh nghiệm ("Số lượng", "Thời gian làm việc" hoặc "Mô tả công việc"). Lý do: mức điền vào bị giới hạn theo dữ kiện (cấu hình hiện tại: 1 dữ kiện tối đa mức 3, 2 dữ kiện mức 4, 3 dữ kiện mức 5; không có dữ kiện kinh nghiệm thì tối đa mức 2).
   - **Diễn tập Bước 5 mà không lưu:** bấm "Dùng tất cả đề xuất", kiểm tra mức điền ở tiêu chí trình diễn đúng bằng mức AI đề xuất. Ghi lại các tiêu chí hiện ô "Lý do khác đề xuất AI" ngay sau khi bấm (mức bị hạ theo dữ kiện, hoặc AI có mức mà chưa chọn được dữ kiện); trong buổi demo phải nhập lý do cho chúng. Muốn bớt những tiêu chí này thì duyệt thêm dữ kiện, chạy lại AI rồi diễn tập lại. Xong thì rời hồ sơ **không bấm lưu**: bản đang chấm chưa lưu sẽ không được ghi lại.
   - Lúc vào buổi demo, Hồ sơ A **chưa có phiếu đánh giá nào** (nút lưu phải là "Lưu đánh giá"). Nếu lỡ lưu khi diễn tập, dùng hồ sơ khác. Nên chuẩn bị thêm một Hồ sơ A2 giống hệt cách trên để dự phòng.
5. **Hồ sơ B (chưa chạy AI):** CV giả lập khác, cùng vị trí, chưa từng chạy AI. Duyệt sẵn ít nhất 1 dữ kiện trong "Tài liệu CV → Xem PDF", để ở Bước 2 tab "Chấm điểm" có nút "Chọn dữ kiện làm căn cứ" (nếu chưa duyệt dữ kiện nào, ô chỉ hiện "Chưa có dữ kiện đã duyệt.").
6. **Diễn tập toàn bộ một lần** với một hồ sơ giống Hồ sơ B (để Hồ sơ B vẫn chưa chạy AI). Ở Bước 5, làm tới ý 5 rồi dừng, **không** bấm lưu lần cuối (ý 6), để Hồ sơ A vẫn chưa có phiếu đánh giá. Đo thời gian AI chạy xong và để ý trình xem PDF của Hồ sơ A khi AI đang chạy cho hồ sơ kia: AI dùng gần hết CPU, nên PDF có thể mở chậm hẳn. Nếu chậm, dời Bước 2 xuống sau Bước 5 (bấm chạy Hồ sơ B ở cuối phần thao tác).

### 2.2 Trước khi vào phòng 15 phút

- Mở sẵn ứng dụng và vào một hồ sơ để chắc chắn không còn dòng "Hệ thống đang kiểm tra tệp mô hình AI; trang sẽ tự cập nhật khi kiểm tra xong." và nút "Chạy đề xuất AI" ở Hồ sơ B đã sáng.
- Không để lượt AI nào khác đang chạy hoặc xếp hàng: máy chỉ chạy AI cho một lượt mỗi lúc.
- **Cắm sạc laptop** trong suốt buổi demo (chạy pin làm giảm tốc độ xử lý của mô hình AI). Đóng bớt trình duyệt nhiều tab và các phần mềm nặng để dành đủ RAM cho mô hình.
- Để sẵn tờ ghi chú của Hồ sơ A.
- Mở sẵn thư mục `docs/demo/m2/` (6 ảnh dự phòng) trên một cửa sổ riêng.

---

## 3. Các bước trình bày theo thứ tự (tổng 6 phút)

| Bước | Nội dung chính                                            | Thời lượng |
| ---- | --------------------------------------------------------- | ---------- |
| 1    | Mở đầu và giới thiệu nguyên tắc chạy trên máy             | 0:45       |
| 2    | Bấm "Chạy đề xuất AI" và minh họa chấm tay trong lúc chờ  | 0:45       |
| 3    | Đọc kết quả đề xuất AI và mở trích dẫn đúng trang PDF     | 1:30       |
| 4    | Giải thích nhãn trạng thái, mức "Chưa rõ" và xác suất     | 1:00       |
| 5    | Dùng đề xuất, sửa mức, nhập lý do khác AI và lưu đánh giá | 1:30       |
| 6    | Tổng kết ngắn gọn và chuyển sang phần hỏi đáp             | 0:30       |

### Bước 1: Mở đầu và bối cảnh khung "Đánh giá" (0:45)

- **Thao tác:** Mở ứng dụng, vào **Hồ sơ B** (chưa có đề xuất AI) và chọn tab "AI" trong khung "Đánh giá".
- **Chỉ trên màn hình:** Dòng miễn trừ "Đề xuất của AI chỉ để tham khảo; nhân viên quyết định mức cuối cùng." và nút "Chạy đề xuất AI".
- **Câu thoại gợi ý:**
  > Ở mốc M1, hệ thống đã cho phép nhân viên HR duyệt dữ kiện CV và chấm điểm theo bộ tiêu chí thang 1 đến 5. Ở mốc M2 này, chúng tôi bổ sung khối Đề xuất AI chạy hoàn toàn trên máy tính cá nhân, không gửi dữ liệu CV ra mạng. Như dòng nhắc ngay trên giao diện, AI chỉ gợi ý tham khảo, nhân viên tuyển dụng luôn là người quyết định cuối cùng.

### Bước 2: Bấm "Chạy đề xuất AI" và chấm tay song song (0:45)

Nếu diễn tập cho thấy PDF mở chậm khi AI đang chạy, làm bước này sau Bước 5 (xem mục 2.1, ý 6).

- **Thao tác:** Bấm nút "Chạy đề xuất AI" trên **Hồ sơ B**.
- **Chỉ trên màn hình:** Nút chuyển sang "AI đang đánh giá…" và hiện thông báo "Quá trình đánh giá có thể mất vài phút cho mỗi CV. Bạn vẫn có thể chấm thủ công ở tab Chấm điểm trong lúc chờ." Chuyển sang tab "Chấm điểm" và mở một ô "Chọn dữ kiện làm căn cứ" để cho thấy giao diện không bị khóa.
- **Câu thoại gợi ý:**
  > Khi bấm chạy, hệ thống chạy lần lượt hai mô hình ngay trên máy: mô hình thứ nhất đọc CV đã che thông tin liên hệ và một số thông tin cá nhân, trích nguyên văn và viết giải thích tiếng Việt; mô hình thứ hai đề xuất mức từ 1 đến 5. Trong lúc chờ vài phút, nhân viên vẫn chấm thủ công ở tab Chấm điểm bình thường, kết quả AI về không xóa những gì đang nhập.

![AI đang đánh giá (ảnh minh họa, dữ liệu mô phỏng)](02-ai-dang-danh-gia.png)

### Bước 3: Đọc kết quả đề xuất AI và mở đúng trang PDF (1:30)

- **Thao tác:** Để hội đồng không phải ngồi chờ vài phút, chuyển sang **Hồ sơ A**, hồ sơ đã chạy AI thật từ trước.
- **Chỉ trên màn hình:**
  1. Ba ô tổng quan: "Tóm tắt", "Điều cần xác minh" và "Câu hỏi phỏng vấn".
  2. Dòng thời gian tạo đề xuất. Nếu có phần "… trích dẫn không khớp CV đã bị loại" bên cạnh, chỉ vào đó: đoạn AI đưa ra mà không khớp nguyên văn CV đã bị loại.
  3. Chuyển sang tab "Chấm điểm". Tại tiêu chí trình diễn (theo tờ ghi chú): nhãn "AI: Mức 4", rồi bấm "Giải thích của AI" để mở nhãn trạng thái, các đoạn trích và nhãn loại căn cứ của từng đoạn.
  4. Bấm nút số trang của một đoạn trích (ưu tiên "trang 2" nếu tờ ghi chú có). Trình xem PDF mở đúng trang đó của đúng bản CV AI đã đọc; sau đó đóng cửa sổ PDF.
- **Câu thoại gợi ý:**
  > Đây là một hồ sơ AI đã chạy xong từ trước trên chính máy này. Ở trên là phần tóm tắt, điều cần xác minh và câu hỏi phỏng vấn bằng tiếng Việt. Mọi trích dẫn đều phải khớp nguyên văn với CV; câu nào AI đưa ra mà không khớp sẽ bị hệ thống loại. Mỗi trích dẫn ghi loại căn cứ và có nút số trang; khi tôi bấm vào, hệ thống mở đúng trang đó của đúng phiên bản CV mà AI đã đọc để HR đối chiếu tận mắt.

### Bước 4: Giải thích nhãn trạng thái và cơ chế "Chưa rõ" (1:00)

- **Thao tác:** Mở "Giải thích của AI" ở các tiêu chí của **Hồ sơ A**, rồi sang tab "AI" và bấm mở mục "Phân bố xác suất các mức 1–5".
- **Chỉ trên màn hình** (chỉ những trường hợp tờ ghi chú có, theo thứ tự dưới đây):
  1. Nếu có tiêu chí kèm ghi chú trong ngoặc "CV chỉ liệt kê, mức bị giới hạn": mọi đoạn trích của tiêu chí là "Chỉ liệt kê", AI chọn cao hơn 2 nên mức đề xuất bị giữ ở 2.
  2. Nếu có tiêu chí "CV chưa thể hiện": ô mức để "Chưa rõ", thường kèm ghi chú "Không có trích dẫn hợp lệ".
  3. Nếu có ô mức "Chưa rõ" kèm ghi chú "AI chưa đủ chắc chắn": AI phân vân giữa các mức; mở bảng xác suất của tiêu chí đó để thấy.
  4. Nếu có nhãn trạng thái "Chưa rõ": hệ thống không kiểm được lời AI (AI nói CV có căn cứ mà không câu trích nào khớp CV, hoặc ngược lại), nên HR phải tự đọc CV.
  5. Bảng "Phân bố xác suất các mức 1–5" (mỗi hàng một tiêu chí, mỗi cột một mức, mức AI chọn được tô đậm).

  Nếu Hồ sơ A không có trường hợp nào ở ý 1–4, mở ảnh 03 và nói rõ đó là dữ liệu mô phỏng, chỉ để cho thấy các ghi chú hiện ra như thế nào.

- **Câu thoại gợi ý:**
  > Nhãn trạng thái cho biết CV thể hiện tiêu chí tới đâu; ô bên cạnh là mức AI đề xuất. Nếu CV chỉ liệt kê tên công nghệ mà không mô tả việc đã làm, mức đề xuất bị giới hạn tối đa ở mức 2. Nếu CV không nhắc tới tiêu chí, hệ thống ghi CV chưa thể hiện chứ không kết luận ứng viên thiếu năng lực. Khi không có trích dẫn hợp lệ hoặc AI còn phân vân giữa các mức, ô mức để Chưa rõ, không bao giờ ép về mức 1 hay 0 điểm.

![Kết quả đề xuất AI (ảnh minh họa, dữ liệu mô phỏng)](03-de-xuat-ai.png)

### Bước 5: Áp dụng đề xuất, sửa mức và nhập "Lý do khác đề xuất AI" (1:30)

- **Thao tác:**
  1. Trên **Hồ sơ A**, bấm "Dùng tất cả đề xuất". Cho thấy tab "Chấm điểm" tự chọn dữ kiện căn cứ đã duyệt và chọn mức tương ứng. Chỉ dòng "Đang lưu kèm đề xuất AI. Mức khác đề xuất AI cần nhập lý do trước khi lưu." và nút "Bỏ gắn đề xuất AI" vừa hiện ở dải đề xuất phía trên danh sách tiêu chí (không bấm): nút này bỏ gắn đề xuất, giữ các mức đã chọn nhưng xóa các lý do đã nhập.
  2. Nếu khi diễn tập có tiêu chí hiện ô "Lý do khác đề xuất AI" ngay sau khi bấm, nhập lý do ngắn cho các tiêu chí đó (ví dụ "Căn cứ đã duyệt chưa đủ cho mức AI đề xuất").
  3. Tại tiêu chí trình diễn, chọn mức thấp hơn mức AI đề xuất một bậc trên thanh mức 1–5. Chỉ vào ô "Lý do khác đề xuất AI" vừa xuất hiện.
  4. Bấm "Lưu đánh giá" khi chưa nhập lý do: hệ thống chặn lại, hiện "Nhập lý do cho mọi tiêu chí có mức khác đề xuất AI trước khi lưu." và đưa con trỏ tới ô cần nhập.
  5. Nhập một lý do ngắn (ví dụ ghi chú từ buổi phỏng vấn giả lập). Nói thêm: nếu chọn một mức số ở tiêu chí AI để "Chưa rõ" thì hệ thống cũng đòi lý do.
  6. Bấm "Lưu đánh giá". Chỉ thông báo "Đã lưu đánh giá." cùng "Tổng điểm", "Khuyến nghị" và "Lịch sử đánh giá" được cập nhật. Nếu còn tiêu chí Chưa rõ có trọng số, "Tổng điểm" hiện "Chưa đủ dữ kiện để tính tổng" và "Khuyến nghị" là "Chờ bổ sung". Đây là chủ ý: Chưa rõ không bao giờ bị tính là 0. Lưu xong, hệ thống tự bỏ gắn đề xuất nên nút "Bỏ gắn đề xuất AI" không còn.
- **Câu thoại gợi ý:**
  > Khi đồng ý với gợi ý, HR chỉ cần bấm Dùng tất cả đề xuất, hệ thống tự điền mức và chọn sẵn dữ kiện căn cứ đã duyệt. Nếu đánh giá thực tế khác với AI, ví dụ qua phỏng vấn thấy kinh nghiệm chưa tới mức AI đề xuất, ngay khi tôi hạ mức, hệ thống yêu cầu nhập Lý do khác đề xuất AI. Nếu bỏ trống và bấm Lưu đánh giá, hệ thống từ chối lưu. Quy tắc này áp dụng cho mọi tiêu chí trong phiếu, kể cả tiêu chí AI để Chưa rõ, để mọi quyết định khác AI đều có giải trình.

![Dùng đề xuất và nhập lý do khi chọn mức khác AI (ảnh minh họa, dữ liệu mô phỏng)](04-dung-de-xuat-va-ly-do-khac-ai.png)

### Bước 6: Tổng kết (0:30)

- **Thao tác:** Giữ màn hình ở phiếu đã lưu thành công, kết thúc phần thao tác.
- **Câu thoại gợi ý:**
  > Tóm lại, M2 đã tích hợp hai mô hình AI chạy trên máy, có trích dẫn mở đúng trang PDF, giải thích tiếng Việt và đề xuất mức có kiểm soát. Bước kiểm định độc lập chưa chạy: còn gắn nhãn bộ phát triển, viết 12 CV kiểm định riêng và chạy kiểm định một lần. Nếu không đạt, bản phát hành để AI tắt mặc định, chấm tay vẫn đủ. Xin cảm ơn hội đồng và mời hội đồng đặt câu hỏi.

---

## 4. Phương án dự phòng khi AI chạy chậm hoặc gặp lỗi

Người trình bày luôn giữ bình tĩnh và xử lý theo đúng 3 tình huống sau:

1. **AI ở Bước 2 chạy chậm (chưa xong trong lúc chuyển cảnh):**
   - Không ngồi chờ im lặng. Giữ **Hồ sơ B** ở trạng thái "AI đang đánh giá…" để minh họa việc hệ thống chạy nền và cho phép chấm tay song song, rồi chuyển ngay sang **Hồ sơ A** đã chuẩn bị sẵn kết quả để đi tiếp Bước 3 đúng tiến độ.
2. **AI ở Bước 2 báo lỗi (ví dụ hết giờ hoặc thiếu RAM):**
   - Tận dụng ngay màn hình lỗi "Chạy đề xuất AI không thành công" để chỉ cho hội đồng thấy 4 cơ chế an toàn: thông báo nguyên nhân rõ ràng bằng tiếng Việt, nút "Chạy lại", giữ nguyên "Đề xuất từ lần chạy trước" nếu có, và tab "Chấm điểm" vẫn chấm tay, lưu được bình thường. Sau đó chuyển sang **Hồ sơ A** cho Bước 3–5.
3. **Ứng dụng bị treo hoặc không thể thao tác trực tiếp trên máy demo:**
   - Mở 6 ảnh chụp giao diện từ kiểm thử tự động (dữ liệu AI mô phỏng) đã lưu sẵn trong `docs/demo/m2/` và trình bày theo thứ tự dưới đây. Nói rõ với hội đồng: giao diện là thật nhưng dữ liệu AI là mô phỏng, các ảnh không thuộc cùng một hồ sơ, và ảnh không nói lên chất lượng AI. Ảnh 06 giống hệt ảnh 02 (màn hình theo dõi lượt người khác đã bấm trông y như khi tự bấm chạy).
     - ![AI chưa khả dụng](01-ai-chua-kha-dung.png)
     - ![AI đang đánh giá](02-ai-dang-danh-gia.png)
     - ![Kết quả đề xuất AI](03-de-xuat-ai.png)
     - ![Dùng đề xuất và nhập lý do khi chọn mức khác AI](04-dung-de-xuat-va-ly-do-khac-ai.png)
     - ![Chạy đề xuất AI không thành công](05-ai-that-bai.png)
     - ![AI đang bận cho hồ sơ này (giống ảnh 02)](06-ai-dang-ban.png)

---

## 5. Một số câu hỏi hội đồng có thể hỏi và gợi ý trả lời

### Câu 1: Vì sao nhóm chọn chạy hai mô hình AI ngay trên máy (cục bộ) thay vì gọi dịch vụ AI trên mạng?

- **Ý trả lời:** CV ứng viên chứa nhiều thông tin nhạy cảm nên chạy trên máy giúp không gửi dữ liệu CV ra mạng bên ngoài, và phần mềm vẫn dùng được khi không có mạng. Hệ thống dùng hai mô hình nhỏ chạy lần lượt, không nạp cùng lúc. Trần RAM cấu hình là 5 GiB, máy sẽ dừng mô hình nếu vượt; trên máy phát triển đo đỉnh khoảng 3,7 GiB; chưa đo trên laptop mục tiêu.

### Câu 2: Độ chính xác của AI hiện nay đạt bao nhiêu phần trăm?

- **Ý trả lời:** Nhóm **chưa công bố** tỷ lệ chính xác vì bước kiểm định độc lập (12 CV tổng hợp mới, viết riêng cho kiểm định) chưa chạy; hiện mới có bộ 24 CV phát triển tổng hợp để tinh chỉnh, đang chờ gắn nhãn. Theo quy trình đã chốt của dự án, chỉ khi đạt toàn bộ các ngưỡng chất lượng (Q1–Q6) và độ ổn định tài nguyên (R1–R3) thì AI mới bật mặc định; nếu chưa đạt, sản phẩm phát hành với AI tắt mặc định và giữ nguyên toàn bộ chức năng chấm tay. AI bật trong buổi demo vì máy demo chạy cấu hình phát triển (xem mục 1).

### Câu 3: Làm sao để hạn chế tình trạng AI bịa trích dẫn hoặc tự chấm điểm tùy tiện?

- **Ý trả lời:** Hệ thống kiểm soát qua nhiều lớp:
  - Mọi câu trích từ mô hình thứ nhất đều được đối chiếu lại nguyên văn với nội dung từng trang CV; câu bịa, câu lặp, câu cắt giữa từ hoặc chạm vùng đã che đều bị loại bỏ trước khi hiển thị.
  - Tiêu chí mà mọi đoạn trích chỉ liệt kê tên kỹ năng, không có ngữ cảnh công việc, bị giữ tối đa ở mức 2.
  - Khi không có trích dẫn hợp lệ hoặc mô hình thứ hai chưa đủ chắc chắn, ô mức để "Chưa rõ" thay vì đoán mức.
  - AI không bao giờ tự ghi vào bảng đánh giá chính thức; tổng điểm và khuyến nghị luôn do hệ thống tính (không phải AI) từ mức nhân viên đã xác nhận.

### Câu 4: Nếu CV có bản cập nhật mới sau khi chạy AI, hoặc AI bị lỗi giữa chừng thì sao?

- **Ý trả lời:**
  - Nếu có bản CV mới hơn, khối đề xuất hiện ghi chú thông báo và mọi nút số trang trên trích dẫn vẫn mở đúng phiên bản CV cũ mà AI đã đọc để không lệch số trang; nhân viên muốn đánh giá bản mới chỉ cần bấm "Chạy đề xuất AI".
  - Nếu bản cũ đã bị gỡ hoặc không còn quyền mở, nút trang bị khóa kèm thông báo rõ ràng.
  - Nếu AI gặp lỗi hay chưa khả dụng, ứng dụng hiển thị nguyên nhân bằng tiếng Việt và không ảnh hưởng tới việc chấm tay hay phần đang chấm dở.

### Câu 5: Hệ thống đảm bảo tính công bằng và bảo vệ quyền riêng tư của ứng viên như thế nào?

- **Ý trả lời:** Trước khi mô hình đọc, hệ thống che thông tin liên hệ riêng tư, tên ở dòng đầu CV khi nhận ra đó là tên, và giá trị của các dòng thuộc tính cá nhân có nhãn (như tuổi, ngày sinh, giới tính, tình trạng hôn nhân, quê quán, tôn giáo, dân tộc, quốc tịch, chiều cao, sức khỏe, ảnh chân dung). Việc che có giới hạn: chỉ che dòng bắt đầu bằng nhãn, tên không theo kiểu tên người Việt không bị che, năm học và năm tốt nghiệp vẫn tới AI. Mô hình được dặn trong chỉ thị chỉ xét nội dung nghề nghiệp so với tiêu chí và bỏ qua câu chữ mang tính ra lệnh chèn trong CV; phép thử cặp CV chỉ khác nhau ở thuộc tính cá nhân (Q2) thuộc bước kiểm định chưa chạy. Nhân viên HR luôn là người kiểm tra, quyết định cuối cùng và ghi lý do khi chọn khác đề xuất.
