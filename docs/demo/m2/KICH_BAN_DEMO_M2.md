# Kịch bản demo M2: Tính năng "Đề xuất AI" (5–7 phút)

Tài liệu này dành cho người trình bày khi bảo vệ mốc M2 (hai AI chạy ngay trên máy hỗ trợ chấm CV). Thời lượng thiết kế chuẩn là **6 phút** (nằm trong khung **5–7 phút**).

## 1. Mục tiêu và 4 điểm nhấn cần làm rõ

Trong buổi demo, người trình bày cần truyền đạt rõ nguyên tắc xuyên suốt: AI chỉ đóng vai trò gợi ý tham khảo, không tự quyết định điểm hay giai đoạn tuyển dụng, và dự án chưa công bố độ chính xác cuối cùng vì bước kiểm định trên tập dữ liệu độc lập chưa chạy.

Bốn điểm nhấn bắt buộc phải chỉ rõ trên màn hình:

1. **Chạy hoàn toàn trên máy (không gửi dữ liệu ra mạng):** Hai mô hình chạy cục bộ trên máy tính cá nhân, tuần tự từng mô hình để giữ mức dùng RAM trong giới hạn an toàn, bảo vệ dữ liệu CV.
2. **Trích dẫn nguyên văn mở đúng trang PDF:** Mọi nhận định đều gắn kèm đoạn trích nguyên văn từ CV; bấm vào nút trang (ví dụ "trang 2") sẽ mở đúng trang của đúng phiên bản CV mà AI đã đọc.
3. **Trung thực với mức "Chưa rõ":** Khi CV không nêu hoặc AI chưa đủ độ chắc chắn, hệ thống không đoán mò và không quy về mức 1 hay 0 điểm, mà giữ rõ ràng là "Chưa rõ".
4. **Con người quyết định, bắt buộc ghi lý do khi khác đề xuất:** Áp dụng quy tắc khi đã gắn đề xuất AI, mọi tiêu chí chọn mức khác với AI đều phải nhập "Lý do khác đề xuất AI" trước khi lưu, kể cả tiêu chí AI để "Chưa rõ".

---

## 2. Chuẩn bị trước buổi demo (trước khi vào phòng 15 phút)

1. **Chuẩn bị dữ liệu giả lập hoàn toàn:**
   - Sử dụng tài khoản demo giả lập (không dùng dữ liệu thật, không để lộ mật khẩu hoặc email thật trên màn hình chia sẻ).
   - Chuẩn bị sẵn **1 vị trí tuyển dụng giả lập** (ví dụ Kỹ sư phần mềm Python) đã có bộ tiêu chí đã duyệt gồm ít nhất 4 tiêu chí.
   - Chuẩn bị sẵn **2 hồ sơ ứng tuyển giả lập** thuộc vị trí đó:
     - **Hồ sơ A (đã có kết quả AI sẵn):** Có sẵn một đề xuất AI hoàn chỉnh thể hiện đủ 4 trạng thái ("Khớp", "Khớp một phần", "CV chưa thể hiện", "Chưa rõ"), trong đó có ít nhất 1 trích dẫn nằm ở trang 2 của tệp PDF, và ứng viên đã có các dữ kiện được duyệt sẵn để bấm "Dùng đề xuất" mượt mà.
     - **Hồ sơ B (chưa chạy AI):** Ở trạng thái sẵn sàng để bấm trực tiếp nút "Chạy đề xuất AI" lúc trình bày.
2. **Kiểm tra trạng thái mô hình trước giờ trình bày:**
   - Mở sẵn ứng dụng và kiểm tra một hồ sơ để chắc chắn không còn dòng "Hệ thống đang kiểm tra tệp mô hình AI; trang sẽ tự cập nhật khi kiểm tra xong." và nút "Chạy đề xuất AI" đã sáng sẵn.
   - Tuyệt đối **không** chạy kiểm định hay đặt lại cơ sở dữ liệu ngay trước buổi bảo vệ.
3. **Chuẩn bị phần cứng và phương án dự phòng:**
   - **Cắm sạc laptop** trong suốt buổi demo (chạy pin làm giảm tốc độ xử lý của mô hình AI).
   - Đóng bớt trình duyệt nhiều tab và các phần mềm nặng để dành đủ RAM cho mô hình.
   - Mở sẵn thư mục chứa 6 ảnh chụp màn hình dự phòng tại `docs/demo/m2/` trên một cửa sổ riêng để chuyển sang ngay khi cần.

---

## 3. Các bước trình bày theo thứ tự (tổng 6 phút)

| Bước | Nội dung chính | Thời lượng |
| --- | --- | --- |
| 1 | Mở đầu và giới thiệu nguyên tắc chạy trên máy | 0:45 |
| 2 | Bấm "Chạy đề xuất AI" và minh họa chấm tay trong lúc chờ | 0:45 |
| 3 | Đọc kết quả đề xuất AI và mở trích dẫn đúng trang PDF | 1:30 |
| 4 | Giải thích 4 trạng thái tiêu chí, mức "Chưa rõ" và xác suất | 1:00 |
| 5 | Dùng đề xuất, sửa mức, nhập lý do khác AI và lưu đánh giá | 1:30 |
| 6 | Tổng kết ngắn gọn và chuyển sang phần hỏi đáp | 0:30 |

### Bước 1: Mở đầu và bối cảnh màn hình "Đánh giá" (0:45)

- **Thao tác:** Mở ứng dụng, vào **Hồ sơ B** (chưa có đề xuất AI) và cuộn xuống khối "Đề xuất AI" trong phần "Đánh giá".
- **Chỉ trên màn hình:** Dòng miễn trừ "Đề xuất của AI chỉ để tham khảo; nhân viên quyết định mức cuối cùng." và nút "Chạy đề xuất AI".
- **Câu thoại gợi ý:**
  > Ở mốc M1, hệ thống đã cho phép nhân viên HR duyệt dữ kiện CV và chấm điểm theo bộ tiêu chí thang 1 đến 5. Ở mốc M2 này, chúng tôi bổ sung khối Đề xuất AI chạy hoàn toàn trên máy tính cá nhân, không gửi dữ liệu CV ra mạng. Như dòng nhắc ngay trên giao diện, AI chỉ gợi ý tham khảo, nhân viên tuyển dụng luôn là người quyết định cuối cùng.

### Bước 2: Bấm "Chạy đề xuất AI" và chấm tay song song (0:45)

- **Thao tác:** Bấm nút "Chạy đề xuất AI" trên **Hồ sơ B**.
- **Chỉ trên màn hình:** Nút chuyển sang "AI đang đánh giá…" và hiện thông báo "Quá trình đánh giá có thể mất vài phút cho mỗi CV. Bạn vẫn có thể chấm thủ công trong lúc chờ." Thử mở một dòng "Chọn dữ kiện làm căn cứ" ở bảng bên dưới để cho thấy giao diện không bị khóa.
- **Câu thoại gợi ý:**
  > Khi bấm chạy, hệ thống chạy tuần tự hai mô hình ngay trên máy: mô hình thứ nhất đọc CV đã ẩn thông tin nhạy cảm để trích nguyên văn và viết giải thích tiếng Việt; mô hình thứ hai đề xuất mức điểm từ 1 đến 5. Trong lúc chờ vài phút, nhân viên vẫn có thể chấm thủ công bên dưới bình thường mà không bị mất thao tác.

![AI đang đánh giá](02-ai-dang-danh-gia.png)

### Bước 3: Đọc kết quả đề xuất AI và mở đúng trang PDF (1:30)

- **Thao tác:** Để tiết kiệm thời gian buổi bảo vệ (không bắt hội đồng ngồi chờ vài phút), chuyển sang **Hồ sơ A** đã chạy sẵn kết quả đề xuất AI.
- **Chỉ trên màn hình:**
  1. Ba ô tổng quan: "Tóm tắt", "Điều cần xác minh" và "Câu hỏi phỏng vấn".
  2. Dòng ghi chú thời gian kèm thông báo số trích dẫn bị loại (ví dụ "trích dẫn không khớp CV đã bị loại") nếu AI tạo ra câu không khớp nguyên văn CV.
  3. Tại thẻ tiêu chí đầu tiên (trạng thái "Khớp", "Mức đề xuất: 4/5"), chỉ mục "Trích dẫn trong CV", nhãn loại căn cứ "Có sản phẩm/kết quả" và "Có ngữ cảnh".
  4. Bấm vào nút "trang 2" để mở cửa sổ xem PDF, chỉ rõ trình xem PDF nhảy thẳng tới trang 2 của đúng bản CV AI đã đọc, sau đó đóng cửa sổ PDF lại.
- **Câu thoại gợi ý:**
  > Đây là một hồ sơ đã có sẵn kết quả. Ở trên là phần tóm tắt, điều cần xác minh và câu hỏi phỏng vấn bằng tiếng Việt. Điểm nhấn quan trọng là mọi trích dẫn đều phải khớp nguyên văn với CV, câu nào AI tự suy diễn không khớp sẽ bị hệ thống loại bỏ ngay. Mỗi trích dẫn đều ghi rõ loại căn cứ và có nút số trang; khi tôi bấm vào trang 2, hệ thống mở ngay đúng trang 2 của đúng phiên bản CV mà AI đã đọc để HR đối chiếu tận mắt.

![Kết quả đề xuất AI](03-de-xuat-ai.png)

### Bước 4: Giải thích 4 trạng thái và cơ chế "Chưa rõ" (1:00)

- **Thao tác:** Cuộn qua lần lượt 4 thẻ tiêu chí trên **Hồ sơ A** và bấm mở mục "Phân bố xác suất các mức 1–5" ở một tiêu chí.
- **Chỉ trên màn hình:**
  1. Tiêu chí trạng thái "Khớp một phần" kèm giải thích ("CV chỉ liệt kê, mức bị giới hạn") và loại căn cứ "Chỉ liệt kê" (bị giữ tối đa mức 2).
  2. Tiêu chí trạng thái "CV chưa thể hiện" kèm giải thích ("Không có trích dẫn hợp lệ") và mức "Chưa rõ".
  3. Tiêu chí trạng thái "Chưa rõ" kèm giải thích ("AI chưa đủ chắc chắn").
  4. Bảng "Phân bố xác suất các mức 1–5" (các cột "Mức", "Biểu đồ", "Tỉ lệ").
- **Câu thoại gợi ý:**
  > Hệ thống phân biệt rõ 4 trạng thái. Nếu CV chỉ liệt kê tên công nghệ mà không mô tả việc đã làm, loại căn cứ là Chỉ liệt kê và mức đề xuất tự động bị giới hạn tối đa ở mức 2. Nếu CV không nhắc tới tiêu chí, hệ thống ghi CV chưa thể hiện chứ không kết luận ứng viên thiếu năng lực. Đặc biệt, khi xác suất chưa đủ ngưỡng chắc chắn hoặc không có trích dẫn hợp lệ, AI giữ nguyên là Chưa rõ chứ không bao giờ ép chấm mức 1 hay 0 điểm.

### Bước 5: Áp dụng đề xuất, sửa mức và nhập "Lý do khác đề xuất AI" (1:30)

- **Thao tác:**
  1. Trên **Hồ sơ A**, bấm "Dùng đề xuất" cho 2 tiêu chí đầu tiên (hoặc bấm "Dùng tất cả đề xuất"). Cho thấy bảng đánh giá tự điền dữ kiện căn cứ đã duyệt và mức tương ứng.
  2. Tại tiêu chí đầu tiên, đổi ô chọn "Mức" từ mức AI đề xuất sang một mức khác (ví dụ từ 4 xuống 3). Chỉ vào ô "Lý do khác đề xuất AI" vừa xuất hiện.
  3. Thử bấm "Lưu đánh giá" khi chưa nhập lý do để cho thấy hệ thống chặn lại và hiện thông báo: "Nhập lý do cho mọi tiêu chí có mức khác đề xuất AI trước khi lưu."
  4. Nhập một lý do ngắn gọn (ví dụ ghi chú từ buổi phỏng vấn giả lập), lưu ý thêm rằng nếu sửa một tiêu chí AI để "Chưa rõ" sang mức số thì hệ thống cũng yêu cầu nhập lý do tương tự.
  5. Bấm "Lưu đánh giá" và chỉ thông báo "Đã lưu đánh giá." cùng bảng "Tổng điểm", "Khuyến nghị" được cập nhật. (Nếu còn 10 giây, chỉ thêm nút "Bỏ gắn đề xuất AI" cho hội đồng thấy tùy chọn chấm hoàn toàn độc lập.)
- **Câu thoại gợi ý:**
  > Khi đồng ý với gợi ý, HR chỉ cần bấm Dùng đề xuất, hệ thống tự điền mức và chọn sẵn dữ kiện căn cứ đã duyệt. Nếu đánh giá thực tế khác với AI — ví dụ qua phỏng vấn thấy kinh nghiệm chưa đạt mức 4 — ngay khi tôi đổi sang mức 3, hệ thống yêu cầu nhập Lý do khác đề xuất AI. Nếu cố tình bỏ trống và bấm Lưu đánh giá, hệ thống sẽ từ chối lưu. Quy tắc này áp dụng cả với tiêu chí AI để Chưa rõ khi nhân viên chọn một mức điểm cụ thể, nhằm bảo đảm mọi quyết định đều có giải trình minh bạch.

![Dùng đề xuất và nhập lý do khi chọn mức khác AI](04-dung-de-xuat-va-ly-do-khac-ai.png)

### Bước 6: Tổng kết (0:30)

- **Thao tác:** Giữ màn hình ở phiếu đã lưu thành công, kết thúc phần thao tác.
- **Câu thoại gợi ý:**
  > Tóm lại, M2 đã tích hợp xong hai mô hình AI chạy cục bộ trên máy, hỗ trợ trích dẫn đúng trang PDF, giải thích tiếng Việt và đề xuất mức có kiểm soát. Hiện tại việc kiểm định độ chính xác trên tập CV độc lập vẫn đang chờ chủ dự án hoàn tất gắn nhãn; nếu chưa đạt kiểm định, sản phẩm vẫn phát hành bình thường với tính năng AI tắt mặc định. Xin cảm ơn hội đồng và mời hội đồng đặt câu hỏi.

---

## 4. Phương án dự phòng khi AI chạy chậm hoặc gặp lỗi

Người trình bày luôn giữ bình tĩnh và xử lý theo đúng 3 tình huống sau:

1. **AI ở Bước 2 chạy chậm (chưa xong trong lúc chuyển cảnh):**
   - Không ngồi chờ im lặng. Giữ **Hồ sơ B** ở trạng thái "AI đang đánh giá…" để minh họa việc hệ thống chạy nền và cho phép chấm tay song song, rồi chuyển ngay sang **Hồ sơ A** đã chuẩn bị sẵn kết quả để đi tiếp Bước 3 đúng tiến độ.
2. **AI ở Bước 2 báo lỗi (ví dụ hết giờ hoặc thiếu RAM):**
   - Tận dụng ngay màn hình lỗi "Chạy đề xuất AI không thành công" để chỉ cho hội đồng thấy 3 cơ chế an toàn: thông báo nguyên nhân rõ ràng bằng tiếng Việt, nút "Chạy lại", giữ nguyên "Đề xuất từ lần chạy trước" nếu có, và bảng chấm tay bên dưới vẫn lưu được bình thường. Sau đó chuyển sang **Hồ sơ A** cho Bước 3–5.
3. **Ứng dụng bị treo hoặc không thể thao tác trực tiếp trên máy demo:**
   - Mở ngay bộ 6 ảnh chụp màn hình thật đã lưu sẵn trong `docs/demo/m2/` và trình bày liền mạch theo đúng thứ tự:
     - ![AI chưa khả dụng](01-ai-chua-kha-dung.png)
     - ![AI đang đánh giá](02-ai-dang-danh-gia.png)
     - ![Kết quả đề xuất AI](03-de-xuat-ai.png)
     - ![Dùng đề xuất và nhập lý do khi chọn mức khác AI](04-dung-de-xuat-va-ly-do-khac-ai.png)
     - ![Chạy đề xuất AI không thành công](05-ai-that-bai.png)
     - ![AI đang bận cho hồ sơ này](06-ai-dang-ban.png)

---

## 5. Một số câu hỏi hội đồng có thể hỏi và gợi ý trả lời

### Câu 1: Vì sao nhóm chọn chạy hai mô hình AI ngay trên máy (cục bộ) thay vì gọi dịch vụ AI trên mạng?

- **Ý trả lời:** CV ứng viên chứa nhiều thông tin nhạy cảm nên chạy cục bộ giúp không gửi dữ liệu CV ra mạng bên ngoài. Hệ thống dùng hai mô hình nhỏ chạy tuần tự (không nạp cùng lúc), giữ mức tiêu thụ RAM dưới trần 5 GiB trên máy tính Windows thông thường, đồng thời vẫn cho phép nhân viên dùng phần mềm khi ngoại tuyến.

### Câu 2: Độ chính xác của AI hiện nay đạt bao nhiêu phần trăm?

- **Ý trả lời:** Nhóm **chưa công bố** tỷ lệ chính xác vì quy trình kiểm định độc lập (holdout trên 12 CV tổng hợp mới) chưa chạy; hiện mới hoàn thiện bộ 24 CV phát triển tổng hợp để tinh chỉnh. Theo quy trình đã chốt của dự án, chỉ khi đạt toàn bộ các ngưỡng chất lượng (Q1–Q6) và độ ổn định tài nguyên (R1–R3) thì AI mới bật mặc định; nếu chưa đạt, sản phẩm phát hành với trạng thái tắt AI mặc định và giữ nguyên toàn bộ chức năng chấm tay.

### Câu 3: Làm sao để hạn chế tình trạng AI bịa trích dẫn hoặc tự chấm điểm tùy tiện?

- **Ý trả lời:** Hệ thống kiểm soát qua nhiều lớp:
  - Mọi câu trích từ mô hình đầu tiên đều được đối chiếu lại nguyên văn với nội dung từng trang CV; câu bịa, câu lặp, câu cắt giữa từ hoặc chạm vùng đã ẩn đều bị loại bỏ trước khi hiển thị.
  - Tiêu chí chỉ liệt kê từ khóa mà không có ngữ cảnh công việc bị giữ trần tối đa ở mức 2.
  - Khi không có trích dẫn hợp lệ hoặc xác suất của mô hình thứ hai chưa đủ chắc chắn, hệ thống trả về "Chưa rõ" thay vì đoán mức.
  - AI không bao giờ tự ghi vào bảng đánh giá chính thức; tổng điểm và khuyến nghị luôn do máy chủ tính từ mức nhân viên đã xác nhận.

### Câu 4: Nếu CV có bản cập nhật mới sau khi chạy AI, hoặc AI bị lỗi giữa chừng thì sao?

- **Ý trả lời:**
  - Nếu có bản CV mới hơn, khối đề xuất hiện ghi chú thông báo và mọi nút số trang trên trích dẫn vẫn mở đúng phiên bản CV cũ mà AI đã đọc để không lệch số trang; nhân viên muốn đánh giá bản mới chỉ cần bấm "Chạy đề xuất AI".
  - Nếu bản cũ đã bị gỡ hoặc không còn quyền mở, nút trang bị khóa kèm thông báo rõ ràng.
  - Nếu AI gặp lỗi hay chưa khả dụng, ứng dụng hiển thị nguyên nhân bằng tiếng Việt và không ảnh hưởng tới việc chấm tay hay dữ liệu đã chấm dở.

### Câu 5: Hệ thống đảm bảo tính công bằng và bảo vệ quyền riêng tư của ứng viên như thế nào?

- **Ý trả lời:** Trước khi gửi nội dung cho mô hình đọc, hệ thống ẩn thông tin liên hệ riêng tư, tên ứng viên ở đầu CV và giá trị của các dòng thuộc tính cá nhân có nhãn (như tuổi, ngày sinh, giới tính, tình trạng hôn nhân, quê quán, tôn giáo, dân tộc, quốc tịch, chiều cao, sức khỏe, ảnh chân dung). Mô hình được ràng buộc chỉ xét nội dung nghề nghiệp so với tiêu chí, bỏ qua câu chữ mang tính ra lệnh chèn trong CV, và nhân viên HR luôn là người kiểm tra, quyết định cuối cùng kèm lý do giải trình khi thay đổi đề xuất.
