# Hướng dẫn sử dụng tính năng "Đề xuất AI"

Tài liệu này hướng dẫn nhân viên tuyển dụng sử dụng khối "Đề xuất AI" trong khung "Đánh giá" của hồ sơ ứng tuyển trên ứng dụng máy tính CV Manager.

> **Về các ảnh trong tài liệu:** ảnh chụp giao diện thật của ứng dụng từ kiểm thử tự động, nhưng dữ liệu AI trong ảnh là dữ liệu mô phỏng. Các ảnh không chụp cùng một hồ sơ (ảnh 03 có 4 tiêu chí, ảnh 04 và 05 có 3 tiêu chí). Ảnh chỉ để minh họa cách trình bày, không cho biết AI chấm đúng hay sai.

## 1. Đề xuất AI là gì, làm được gì và không làm gì

Trong khung "Đánh giá", khối "Đề xuất AI" luôn hiển thị dòng nhắc: "Đề xuất của AI chỉ để tham khảo; nhân viên quyết định mức cuối cùng." Tính năng này dùng hai mô hình trí tuệ nhân tạo chạy trực tiếp trên máy tính của bạn để hỗ trợ đọc CV và gợi ý đánh giá theo bộ tiêu chí của vị trí.

### Đề xuất AI làm được gì

- Đọc phần chữ đã trích xuất từ bản CV mới nhất mở được của ứng viên (sau khi hệ thống đã che thông tin liên hệ và một số thông tin cá nhân, xem mục 7) cùng mô tả công việc và bộ tiêu chí.
- Trích nguyên văn tối đa 3 đoạn liên quan từ CV cho mỗi tiêu chí, phân loại căn cứ và gắn kèm số trang để bạn mở kiểm tra lại ngay trên tệp PDF.
- Viết phần giải thích và thông tin còn thiếu bằng tiếng Việt, kèm tối đa 3 từ khóa AI chép từ mô tả công việc (giữ nguyên ngôn ngữ của mô tả).
- Viết phần "Tóm tắt", liệt kê "Điều cần xác minh" và gợi ý "Câu hỏi phỏng vấn" bằng tiếng Việt.
- Đề xuất mức 1–5 cho từng tiêu chí kèm bảng phân bố xác suất, hoặc để "Chưa rõ" khi không có đủ căn cứ chắc chắn.

### Đề xuất AI không làm gì

- **Không tự quyết định và không tự lưu đánh giá:** AI không tự ghi điểm vào phiếu chấm, không tự tính "Tổng điểm", không tự chốt "Khuyến nghị" và không tự chuyển giai đoạn tuyển dụng của ứng viên.
- **Không gửi dữ liệu ra mạng:** Mọi bước đọc CV và tính đề xuất đều chạy ngay trên máy tính đang dùng, không gửi CV lên dịch vụ bên ngoài.
- **Không bắt buộc phải có AI mới chấm được:** Khi AI đang tắt, chưa cài đặt hoặc gặp lỗi, bạn vẫn chấm tay hoàn toàn bình thường theo quy trình đánh giá tiêu chuẩn.
- **Chưa có số liệu về độ chính xác:** bước kiểm định AI trên bộ hồ sơ độc lập chưa chạy. Vì vậy luôn mở lại trích dẫn trên CV để kiểm tra trước khi chọn mức.

---

## 2. Chạy đề xuất AI

### Điều kiện để chạy

Nút "Chạy đề xuất AI" chỉ bấm được khi đồng thời thỏa các điều kiện sau:

- Tài khoản của bạn có quyền chấm đánh giá và hồ sơ chưa bị lưu trữ.
- Hồ sơ đã gắn bộ tiêu chí và bộ tiêu chí đó đã được duyệt.
- Mô hình AI trên máy đã sẵn sàng.
- Hồ sơ không có lượt AI nào đang chạy.

**Khi nút bị mờ mà khối "Đề xuất AI" không ghi lý do:** hãy nhìn phần bên dưới khối.

- Hồ sơ chưa gắn bộ tiêu chí hoặc bộ tiêu chí chưa được duyệt: bảng chấm không hiện, thay vào đó là dòng "Hồ sơ này chưa gắn bộ tiêu chí. Hồ sơ tạo sau khi vị trí có bộ tiêu chí đã duyệt mới chấm được." hoặc "Bộ tiêu chí đã gắn chưa được duyệt. Duyệt bộ tiêu chí của vị trí trước khi chấm.". Nút "Dùng tất cả đề xuất" cũng không hiện.
- Hồ sơ đã lưu trữ: có dòng "Hồ sơ ứng tuyển đã lưu trữ. Bạn vẫn xem được lịch sử đánh giá nhưng không thể chấm thêm."
- Tài khoản chỉ có quyền xem: màn hình không báo gì; nút chạy, các nút "Dùng đề xuất" và ô chọn mức đều mờ. Nếu bạn cần chấm hồ sơ này, nhờ quản trị viên cấp quyền.

Khi mô hình AI chưa sẵn sàng, khối hiện "AI chưa khả dụng" kèm lý do (xem mục 6).

### Cách thực hiện và thời gian chờ

1. Mở hồ sơ ứng tuyển của ứng viên. Khung "Đánh giá" có bốn tab: "Chấm điểm", "AI", "Dữ kiện" và "Lịch sử"; chọn tab "AI".
2. Ở đầu khối "Đề xuất AI", bấm nút "Chạy đề xuất AI".
3. Nút sẽ đổi thành "AI đang đánh giá…" và khung trạng thái sẽ hiện thông báo: "Quá trình đánh giá có thể mất vài phút cho mỗi CV. Bạn vẫn có thể chấm thủ công ở tab Chấm điểm trong lúc chờ."

![AI đang đánh giá](02-ai-dang-danh-gia.png)

**Lưu ý khi chờ:**

- **Máy chỉ chạy một mô hình AI mỗi lúc, chung cho mọi hồ sơ.** Các hồ sơ đang chờ có thể được gom thành một lô (cấu hình hiện tại: tối đa 5 hồ sơ) và chạy cùng nhau. Nếu hồ sơ khác đã bấm chạy trước, hồ sơ của bạn có thể chờ lô đang chạy xong hoặc chạy chung lô với các hồ sơ khác; màn hình vẫn hiện "AI đang đánh giá…", nên có thể phải chờ lâu hơn vài phút. Mỗi lượt có một thời hạn tăng theo số tiêu chí (cấu hình hiện tại: khoảng 6 phút với 4 tiêu chí, khoảng 11 phút với 9 tiêu chí); quá hạn thì lượt chạy báo lỗi.
- **Tab "Chấm điểm" vẫn dùng được trong lúc chờ.** Bạn có thể chọn dữ kiện căn cứ và chọn mức bằng tay; chuyển qua lại giữa các tab không làm mất phần đang chấm dở; khi AI xong, kết quả tự hiện mà không xóa những gì bạn đang nhập và không cần tải lại trang. Riêng khi bạn bấm "Dùng đề xuất" hoặc "Dùng tất cả đề xuất" sau đó, mức AI sẽ thay mức bạn đã chọn tay (xem mục 4).
- **Có thể rời hồ sơ.** Lượt chạy vẫn tiếp tục khi bạn đóng hồ sơ hoặc chuyển sang hồ sơ khác; mở lại hồ sơ là thấy ngay kết quả hoặc lỗi. Nếu tắt hoặc khởi động lại ứng dụng khi AI đang chạy, lượt chạy dừng và hiện "Lượt chạy AI bị ngắt trước khi xong."; khi cần, bấm "Chạy lại".

---

## 3. Đọc kết quả đề xuất AI

Khi AI chạy xong, tab "AI" hiển thị phần tổng hợp chung và bảng xác suất các mức. Phần phân tích chi tiết của từng tiêu chí nằm ngay trong dòng tiêu chí đó ở tab "Chấm điểm", để bạn đọc lời AI ngay cạnh chỗ chọn mức.

![Kết quả đề xuất AI (dữ liệu mô phỏng)](03-de-xuat-ai.png)

Ở đầu khối kết quả có thời gian tạo đề xuất. Nếu AI đưa ra đoạn trích không khớp nguyên văn với CV, hệ thống tự loại bỏ đoạn đó và ghi số đoạn bị loại ngay cạnh thời gian (ví dụ "2 trích dẫn không khớp CV đã bị loại"), nên mọi trích dẫn còn lại trên màn hình đều khớp nguyên văn CV. Khớp nguyên văn không có nghĩa là AI hiểu đúng đoạn đó, nên vẫn cần tự đọc lại.

### Phần tổng quan hồ sơ

Ngay dưới dòng thời gian là ba mục tổng hợp cho toàn bộ CV. Cả ba mở sẵn; bấm vào tên mục để thu gọn:

- "Tóm tắt": Khái quát ngắn gọn những điểm CV đã thể hiện so với yêu cầu vị trí. Nếu trống sẽ hiện "Chưa có nội dung tóm tắt."
- "Điều cần xác minh": Các điểm cần hỏi lại hoặc kiểm tra thêm khi trao đổi với ứng viên. Nếu trống sẽ hiện "Chưa có mục cần xác minh thêm."
- "Câu hỏi phỏng vấn": Một số câu hỏi gợi ý bám theo những điểm cần làm rõ trong CV. Nếu trống sẽ hiện "Chưa có gợi ý câu hỏi phỏng vấn."

### Nhãn trạng thái và mức đề xuất của từng tiêu chí

Ở tab "Chấm điểm", mỗi tiêu chí là một dòng. Cạnh tên tiêu chí có nhãn "AI: Mức 4" (hoặc "AI: Chưa rõ") và nút "Dùng đề xuất". Bấm "Giải thích của AI" ở cuối dòng để mở phần chi tiết: nhãn trạng thái đứng đầu, ngay sau là mức đề xuất.

| Nhãn trạng thái    | Ý nghĩa                                                                                                                                                                                                |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| "Khớp"             | CV có đoạn trích cho thấy ứng viên đã làm những việc đáp ứng tiêu chí.                                                                                                                                 |
| "Khớp một phần"    | CV có đoạn liên quan nhưng mới đáp ứng một phần tiêu chí. Tiêu chí mà mọi đoạn trích chỉ liệt kê tên kỹ năng, công cụ cũng mang nhãn này.                                                              |
| "CV chưa thể hiện" | CV chưa nêu thông tin liên quan tới tiêu chí này. **Lưu ý:** Điều này không có nghĩa là ứng viên không có kỹ năng, mà chỉ là trong CV chưa thấy nhắc đến.                                              |
| "Chưa rõ"          | Hệ thống chưa kiểm được lời AI: AI nói CV có căn cứ nhưng không đoạn trích nào khớp nguyên văn CV, hoặc AI nói CV chưa thể hiện trong khi vẫn trích được đoạn liên quan. Hãy tự đọc CV ở tiêu chí này. |

Nhãn trạng thái và mức đề xuất là hai thông tin khác nhau. Nhãn cho biết CV thể hiện tiêu chí tới đâu; mức cho biết AI có chọn được mức hay không. Ví dụ có thể gặp "Khớp" đi cùng "Chưa rõ" (AI chưa đủ chắc chắn).

Mức đề xuất:

- Nếu AI chọn được mức, nhãn hiện mức cụ thể, ví dụ "AI: Mức 4" hoặc "AI: Mức 2".
- Nếu không có đoạn trích hợp lệ hoặc AI chưa đủ chắc chắn, nhãn hiện "AI: Chưa rõ". Hệ thống không bao giờ tự hạ về mức 1 hay coi là 0 điểm.
- Một số tiêu chí có thêm ghi chú ngắn trong ngoặc:
  - "Không có trích dẫn hợp lệ": không có đoạn trích nào khớp nguyên văn CV (AI không trích đoạn nào, hoặc mọi đoạn AI trích đều bị loại), nên AI không chọn mức.
  - "AI chưa đủ chắc chắn": AI phân vân giữa các mức, nên để "Chưa rõ".
  - "CV chỉ liệt kê, mức bị giới hạn": chỉ hiện khi mọi đoạn trích của tiêu chí đều là "Chỉ liệt kê" và AI chọn mức cao hơn 2; hệ thống giữ mức đề xuất ở 2.

Phần "Giải thích của AI" của mỗi tiêu chí còn có các mục:

- "Giải thích": Lý do ngắn gọn giải thích vì sao AI đưa ra nhận định như vậy.
- "Thông tin còn thiếu": Những khía cạnh mà tiêu chí yêu cầu nhưng CV chưa thể hiện rõ (chỉ hiện khi có thông tin còn thiếu).
- "Từ khóa mô tả công việc": tối đa 3 từ khóa AI chép từ mô tả công việc của vị trí (giữ nguyên ngôn ngữ của mô tả).

### Trích dẫn trong CV, loại căn cứ và mở đúng trang PDF

Cuối phần "Giải thích của AI" là các đoạn trích nguyên văn lấy từ CV. Mỗi đoạn trích đi kèm một nhãn loại căn cứ và một nút bấm số trang:

- "Chỉ liệt kê": CV chỉ nhắc tên kỹ năng, công cụ hoặc liệt kê danh sách mà chưa mô tả ngữ cảnh áp dụng.
- "Có ngữ cảnh": CV mô tả công việc, dự án hoặc thời gian đã làm gắn với kỹ năng đó.
- "Có sản phẩm/kết quả": CV nêu đường dẫn, kho mã, sản phẩm công khai, chứng chỉ hay tài liệu mở ra xem được; một con số CV tự ghi chưa tính. Đây là cách AI đọc CV, hệ thống không kiểm chứng bên ngoài.

Loại căn cứ do AI gán, nên hãy tự đọc lại đoạn trích. Để kiểm chứng, bấm vào nút số trang cạnh đoạn trích (ví dụ "Trang 2", hoặc "Xem trang 2" trên màn hình đánh giá có CV bên trái). Hệ thống mở trình xem PDF và nhảy tới đúng trang chứa đoạn trích đó để bạn đối chiếu tận mắt.

### Phân bố xác suất các mức 1–5

Ở cuối tab "AI" có mục thu gọn "Phân bố xác suất các mức 1–5". Khi bấm mở rộng, bạn sẽ thấy một bảng: mỗi hàng là một tiêu chí, mỗi cột là một mức từ 1 đến 5, mức AI chọn được tô đậm. Tiêu chí không có đoạn trích hợp lệ thì không có tỉ lệ. Bảng này giúp bạn biết AI đang nghiêng về mức nào hay phân vân giữa hai mức liền kề (chẳng hạn mức 3 và mức 4 xấp xỉ nhau nên AI để "Chưa rõ").

---

## 4. Dùng đề xuất AI khi chấm điểm

Bạn luôn giữ quyền chủ động khi áp dụng đề xuất của AI vào tab "Chấm điểm".

![Dùng đề xuất và nhập lý do khi chọn mức khác AI (dữ liệu mô phỏng)](04-dung-de-xuat-va-ly-do-khac-ai.png)

### Áp dụng từng tiêu chí hoặc toàn bộ

- **Dùng cho từng tiêu chí:** Bấm nút "Dùng đề xuất" trên dòng tiêu chí bạn muốn áp dụng. Nút này bị mờ khi AI để mức "Chưa rõ" và không có dữ kiện gợi ý nào dùng được, vì không có gì để điền.
- **Dùng cho cả phiếu:** Bấm nút "Dùng tất cả đề xuất" ở dải "Đề xuất AI lúc …" phía trên danh sách tiêu chí.

Khi bạn bấm, hệ thống gắn đề xuất AI đang hiện vào bản đánh giá bạn đang chấm (chưa lưu), chọn thêm các dữ kiện đã duyệt mà AI gợi ý (dữ kiện nằm đúng chỗ đoạn trích trong CV) và chọn mức AI trên thanh mức 1–5 của tiêu chí đó.

> **Lưu ý:** "Dùng đề xuất" và "Dùng tất cả đề xuất" sẽ thay các mức bạn đã chọn tay bằng mức AI, kể cả đưa về "Chưa rõ" ở tiêu chí AI để Chưa rõ. Các dữ kiện bạn đã chọn được giữ, dữ kiện AI gợi ý được thêm vào.

Một số trường hợp cần biết:

- Nếu CV đã có dữ kiện nhưng bạn chưa duyệt dữ kiện nào, tab "Chấm điểm" sẽ nhắc duyệt dữ kiện trước khi chọn mức (trên màn hình đánh giá có nút "Mở tab Dữ kiện"; trong hồ sơ ứng viên thì vào "Tài liệu CV → Xem PDF").
- AI chỉ gợi ý những dữ kiện đã được duyệt vào lúc bấm chạy. Dữ kiện duyệt sau đó không có trong gợi ý; muốn có, hãy chạy lại AI.
- Nếu CV có chữ nhưng hệ thống không tách được dữ kiện nào, "Dùng đề xuất" sẽ tự đánh dấu "Có trong CV (tự xác nhận)" và điền mức AI; hãy mở CV kiểm tra trước khi lưu.
- Mức được điền không vượt quá mức mà các dữ kiện đã chọn cho phép. Theo cấu hình hiện tại: 1 dữ kiện cho tối đa mức 3, 2 dữ kiện tối đa mức 4, 3 dữ kiện mới tới mức 5; nếu không có dữ kiện kinh nghiệm nào ("Số lượng", "Thời gian làm việc", "Mô tả công việc") thì tối đa mức 2. Các mức vượt giới hạn bị mờ; rê chuột hoặc chuyển tiêu điểm vào mức đó để xem lý do. Khi mức bị hạ, ngay dưới thanh mức hiện ghi chú (ví dụ: "AI đề xuất mức 4/5 nhưng căn cứ hiện tại chỉ cho phép tối đa mức 2. Chọn thêm dữ kiện kinh nghiệm để dùng mức này."). Mức đã hạ khác mức AI, nên ô lý do (không bắt buộc) cũng hiện ra.
- Nếu AI đề xuất có mức nhưng chưa chọn được dữ kiện làm căn cứ, ô mức để trống và hệ thống nhắc bạn tự chọn dữ kiện (ví dụ: "AI đề xuất mức 4/5. Chọn ít nhất một dữ kiện làm căn cứ để áp dụng mức này.").

### Chọn mức khác đề xuất AI

Một khi phiếu chấm đang gắn với một đề xuất AI, thanh tổng điểm ở cuối tab "Chấm điểm" có dòng nhắc: "Đang lưu kèm đề xuất AI. Tiêu chí có mức khác AI được ghi vào lịch sử là nhân viên đã sửa đề xuất; ghi lý do là tùy chọn."

Bạn có thể chọn mức khác AI ở bất kỳ tiêu chí nào, kể cả tiêu chí AI để "Chưa rõ", mà **không phải gõ lý do**. Bên dưới tiêu chí đó hiện ô "Lý do khác đề xuất AI (không bắt buộc)" và dòng "AI đề xuất: Mức 4/5. Lịch sử ghi nhận bạn chọn mức khác." Nếu muốn, gõ lý do vào ô này; để trống thì lịch sử ghi lý do của lần sửa đánh giá (nếu có), hoặc câu "Nhân viên chọn mức khác đề xuất AI."

Thanh tổng điểm luôn nằm ở đáy khung, kể cả khi bạn cuộn danh sách tiêu chí. Trong lúc sửa, thanh hiện tổng tạm tính và chữ "chưa lưu"; tab "Chấm điểm" cũng có dấu chấm báo còn thay đổi chưa lưu. Sau khi kiểm tra kỹ căn cứ, mức điểm và các lý do, bấm "Lưu đánh giá" trên thanh này. Nếu hồ sơ đã có đánh giá lưu trước đó, nút là "Lưu phiên bản mới" và chỉ bấm được sau khi bạn nhập "Lý do sửa đánh giá". Lưu xong, hệ thống báo "Đã lưu đánh giá.", cập nhật "Tổng điểm đã lưu", "Khuyến nghị", lịch sử ở tab "Lịch sử" và tự bỏ gắn đề xuất AI.

Nếu còn tiêu chí "Chưa rõ" có trọng số, "Tổng điểm đã lưu" hiện "Chưa đủ dữ kiện để tính tổng" và "Khuyến nghị" là "Chờ bổ sung". Đây là chủ ý: "Chưa rõ" không bao giờ bị tính là 0 điểm.

### Bỏ gắn đề xuất AI

Nút "Bỏ gắn đề xuất AI" ở dải đề xuất của tab "Chấm điểm" chỉ hiện khi phiếu đang gắn đề xuất. Nếu chỉ muốn tham khảo AI thì không cần bấm "Dùng đề xuất". Nếu đã gắn mà không muốn lưu phiếu kèm đề xuất nữa, bấm "Bỏ gắn đề xuất AI": các mức và dữ kiện đã chọn được giữ, nhưng các lý do khác AI đã nhập sẽ bị xóa.

Nếu bạn đã gắn một đề xuất cũ rồi mới bấm chạy lại AI và có đề xuất mới hơn, hệ thống sẽ hiện dòng nhắc: "Đang gắn đề xuất từ lần chạy trước. Chọn “Dùng tất cả đề xuất” để gắn đề xuất đang hiện, hoặc chọn “Bỏ gắn đề xuất AI”." Bạn chỉ cần chọn một trong hai nút theo nhu cầu.

---

## 5. Khi CV đã có phiên bản mới hơn sau lần chạy AI

Hệ thống luôn gắn mỗi bản đề xuất AI với đúng phiên bản CV mà AI đã đọc lúc chạy, không bao giờ tráo sang bản CV mới, để số trang trích dẫn không bị lệch.

- **Khi ứng viên có tệp CV mới hơn:** Phía trên phần tổng quan sẽ hiện ghi chú: "CV của ứng viên đã có phiên bản mới hơn sau khi AI chạy. Các trích dẫn dưới đây thuộc phiên bản 1 mà AI đã đọc; bấm số trang sẽ mở đúng phiên bản đó. Hãy chạy lại AI nếu muốn đánh giá theo CV mới." (số phiên bản hiển thị đúng theo bản cũ mà AI đã đọc). Khi bạn bấm nút số trang trên trích dẫn, trình xem PDF vẫn mở đúng bản cũ đó để đối chiếu chính xác. Muốn AI đọc bản CV mới, bạn chỉ cần bấm "Chạy đề xuất AI".
- **Khi phiên bản CV cũ mà AI đã đọc bị gỡ hoặc không còn quyền mở:** Khối đề xuất hiện ghi chú dạng: "Phiên bản 1 của CV mà AI đã đọc đã bị gỡ hoặc không còn được phép mở, nên không mở được trang của các trích dẫn dưới đây. Hãy chạy lại AI hoặc chấm tay theo CV hiện có." Lúc này các nút bấm số trang sẽ bị khóa; nếu cố mở, hệ thống cũng từ chối với thông báo: "Không mở được phiên bản 1 của CV mà AI đã đọc: tệp đã bị gỡ hoặc không còn được phép mở. Hệ thống không mở phiên bản khác vì số trang của trích dẫn có thể không khớp."

---

## 6. Các thông báo thường gặp và cách xử lý

### AI chưa khả dụng

Khi tính năng AI đang tắt hoặc máy chưa đủ điều kiện chạy mô hình, khối đề xuất hiện thông báo "AI chưa khả dụng" kèm lý do cụ thể và dòng "Bạn vẫn có thể chấm thủ công theo bộ tiêu chí." Nút "Chạy đề xuất AI" sẽ bị khóa, nhưng tab "Chấm điểm" vẫn chấm thủ công được bình thường.

![AI chưa khả dụng](01-ai-chua-kha-dung.png)

Các lý do thường gặp và hướng xử lý:

| Thông báo lý do trên màn hình                                                    | Ý nghĩa và cách xử lý                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Hệ thống đang kiểm tra tệp mô hình AI; trang sẽ tự cập nhật khi kiểm tra xong." | Ứng dụng vừa khởi động và đang tự kiểm tra tệp mô hình. Bạn chỉ cần chờ một lát (có thể chấm tay trong lúc chờ), trang sẽ tự mở khóa nút và báo "Đã kiểm tra xong mô hình AI. Bạn có thể chạy đề xuất AI." (hoặc "Đã kiểm tra xong mô hình AI; AI đã sẵn sàng." nếu bạn đang xem hồ sơ không sửa được, hoặc hồ sơ chưa có bộ tiêu chí đã duyệt). Nếu kiểm tra xong vẫn chưa đạt, hệ thống sẽ báo "Đã kiểm tra xong mô hình AI nhưng AI vẫn chưa khả dụng." |
| "Tính năng đề xuất AI đang tắt trong cấu hình hệ thống."                         | Đề xuất AI đang được cấu hình tắt. Bạn tiếp tục chấm tay hoặc liên hệ quản trị viên nếu máy cần bật lại tính năng này.                                                                                                                                                                                                                                                                                                                                     |
| "Thiếu chương trình chạy mô hình AI trên máy."                                   | Máy chưa cài đủ thành phần chạy AI. Tiếp tục chấm tay và báo bộ phận kỹ thuật kiểm tra bản cài.                                                                                                                                                                                                                                                                                                                                                            |
| "Chưa cài đặt đầy đủ tệp mô hình AI trên máy."                                   | Thư mục chứa mô hình AI đang thiếu tệp. Tiếp tục chấm tay và liên hệ kỹ thuật bổ sung gói mô hình.                                                                                                                                                                                                                                                                                                                                                         |
| "Tệp mô hình AI bị hỏng hoặc không khớp mã kiểm tra."                            | Tệp mô hình bị lỗi hoặc không đúng phiên bản quy định. Không dùng được AI; cần kỹ thuật kiểm tra lại tệp mô hình.                                                                                                                                                                                                                                                                                                                                          |
| "Cấu hình chỉ thị AI chưa khớp bản kiểm định hiện tại."                          | Gói AI trên máy không đúng bản đã được kiểm tra và chốt dùng. Tiếp tục chấm tay và báo bộ phận kỹ thuật cài lại gói AI.                                                                                                                                                                                                                                                                                                                                    |
| "Trình chạy AI cục bộ đang dừng hoạt động."                                      | Phần chạy AI trên máy đã dừng. Khởi động lại ứng dụng; nếu vẫn vậy, báo bộ phận kỹ thuật.                                                                                                                                                                                                                                                                                                                                                                  |
| "Mô hình AI cục bộ hiện chưa sẵn sàng."                                          | Trạng thái chung khi AI chưa sẵn sàng hoạt động; bạn tiếp tục chấm tay.                                                                                                                                                                                                                                                                                                                                                                                    |

### AI đang chạy cho hồ sơ này

Khi một người khác (hoặc một cửa sổ khác) đã bấm chạy AI cho cùng hồ sơ trước đó và bạn bấm "Chạy đề xuất AI", hệ thống sẽ không chạy trùng lặp mà tự động chuyển màn hình sang trạng thái "AI đang đánh giá…" để theo dõi tiếp lượt đang chạy đó.

![AI đang bận cho hồ sơ này](06-ai-dang-ban.png)

Ảnh 06 giống hệt ảnh 02: màn hình theo dõi lượt người khác đã bấm trông y như khi bạn tự bấm chạy.

Nếu tại thời điểm đó hệ thống chưa đọc được trạng thái lượt chạy, màn hình sẽ hiện nhắc: "AI đang chạy cho hồ sơ này nhưng chưa đọc được trạng thái. Hãy thử lại." Bạn chỉ cần đợi vài giây rồi bấm lại hoặc mở lại hồ sơ.

### Khi bấm chạy mà chưa gửi được lệnh

- "Chưa nhận được kết quả. Kiểm tra kết nối rồi thử lại cùng thao tác.": ứng dụng chưa nhận được trả lời khi gửi lệnh chạy. Bấm "Chạy đề xuất AI" lại; hệ thống gửi lại đúng lệnh cũ và không tạo lượt chạy thứ hai.
- "Chưa khởi chạy được đề xuất AI. Hãy thử lại.": lỗi hiếm gặp khi gửi lệnh. Bấm lại một lần; nếu vẫn lỗi thì chấm tay.

### Chạy đề xuất AI không thành công

Nếu lượt chạy gặp sự cố, khối đề xuất hiện khung cảnh báo "Chạy đề xuất AI không thành công", đổi nút chạy thành "Chạy lại", và vẫn giữ nguyên kết quả cũ trước đó (nếu có) kèm nhãn "Đề xuất từ lần chạy trước" để bạn không mất thông tin tham khảo.

![Chạy đề xuất AI không thành công (dữ liệu mô phỏng)](05-ai-that-bai.png)

Bảng tóm tắt các thông báo lỗi lượt chạy và cách xử lý dành cho nhân viên tuyển dụng:

| Thông báo lỗi                                                                                                                                                                                                                                                         | Nguyên nhân và cách HR xử lý                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| "Máy không còn đủ RAM trống để nạp mô hình AI." hoặc "Mô hình AI dùng vượt mức RAM cho phép nên đã bị dừng."                                                                                                                                                          | Máy đang chạy nhiều ứng dụng nặng khác. Hãy đóng bớt trình duyệt, phần mềm không cần thiết rồi bấm "Chạy lại", hoặc chuyển sang chấm tay.                          |
| "Mô hình AI không khởi động kịp thời gian cho phép." hoặc "Mô hình AI không trả lời kịp thời gian cho phép."                                                                                                                                                          | Máy xử lý chậm (ví dụ đang chạy pin ở chế độ tiết kiệm điện) hoặc đang bận việc nặng khác. Hãy cắm sạc, đóng bớt ứng dụng nặng rồi bấm "Chạy lại".                 |
| "CV chưa có chữ trích xuất được; chạy trích xuất PDF hoặc chấm tay."                                                                                                                                                                                                  | Tệp PDF là bản quét ảnh hoặc chưa trích xuất xong chữ. Hãy kiểm tra phần trích xuất PDF (hoặc duyệt dữ kiện thủ công) rồi chấm tay.                                |
| "Không kiểm chứng được phần chữ đã trích xuất của CV; hãy chấm tay."                                                                                                                                                                                                  | Hệ thống không chắc phần chữ đọc từ PDF còn đúng với tệp gốc; hãy tự mở PDF và chấm tay.                                                                           |
| "CV và mô tả công việc quá dài để mô hình AI đọc hết; hãy chấm tay."                                                                                                                                                                                                  | CV và mô tả công việc dài quá mức mô hình trên máy đọc được trong một lần. Bạn hãy đọc trực tiếp PDF và chấm tay.                                                  |
| "Bộ tiêu chí hoặc dữ liệu đầu vào không dùng được cho AI."                                                                                                                                                                                                            | Bộ tiêu chí hoặc dữ liệu hồ sơ không hợp lệ cho AI; hãy chấm tay và báo quản trị viên kiểm tra bộ tiêu chí.                                                        |
| "Thiếu chương trình chạy mô hình AI.", "Thiếu tệp mô hình AI.", "Tệp mô hình AI bị hỏng hoặc không khớp mã kiểm tra."                                                                                                                                                 | Tệp cài đặt AI trên máy bị thiếu hoặc hỏng trong lúc chạy; hãy chấm tay và báo bộ phận kỹ thuật.                                                                   |
| "Mô hình AI trả về kết quả không hợp lệ.", "Tiến trình mô hình AI dừng bất thường.", "Lượt chạy AI bị ngắt trước khi xong.", "Lượt chạy AI gặp lỗi không mong đợi; hãy thử lại hoặc chấm tay.", "Lượt chạy AI không hoàn tất; bạn có thể thử chạy lại hoặc chấm tay." | Sự cố tạm thời khi chạy mô hình, hoặc ứng dụng bị tắt hay khởi động lại khi AI đang chạy. Bạn có thể bấm "Chạy lại" một lần; nếu vẫn lỗi thì chấm tay bình thường. |

### Lưu đánh giá bị từ chối hoặc gặp cảnh báo

- **Mất kết nối khi lưu:** hệ thống báo "Chưa nhận được kết quả. Bấm lưu lại để gửi lại cùng thao tác." Bấm lưu lại; hệ thống gửi lại đúng thao tác cũ và không tạo hai phiên bản đánh giá.
- **Đề xuất đã gắn không còn dùng được lúc lưu:** Nếu hồ sơ vừa được chuyển vị trí hoặc đổi bộ tiêu chí sau khi AI chạy, đề xuất đã cũ. Hệ thống tự bỏ gắn và hiện thông báo: "Đề xuất AI đã gắn không còn dùng được cho hồ sơ này nên đã được bỏ gắn. Mức đã chọn vẫn giữ; lưu lại để ghi đánh giá không kèm đề xuất, hoặc chạy lại AI." Bạn chỉ cần bấm lưu lại lần nữa nếu muốn giữ các mức đã chấm.
- **Có người khác vừa lưu phiên bản mới hơn:** Nếu một nhân viên khác vừa lưu đánh giá cho cùng hồ sơ trước bạn một nhịp, hệ thống báo: "Đánh giá vừa được người khác lưu phiên bản mới. Bảng đang hiện phiên bản đó; nhập lại thay đổi của bạn nếu vẫn cần." Hãy kiểm tra lại bảng mới nhất rồi nhập thay đổi nếu vẫn cần thiết.

---

## 7. Lưu ý công bằng và bảo vệ thông tin cá nhân

Để hạn chế thiên kiến khi sàng lọc hồ sơ và bảo vệ quyền riêng tư của ứng viên:

- **Che thông tin trước khi AI đọc:** Thông tin liên hệ riêng tư, tên ở dòng đầu CV khi hệ thống nhận ra đó là tên, và giá trị sau dấu hai chấm ở các dòng thuộc tính cá nhân (như tuổi, ngày sinh, giới tính, tình trạng hôn nhân, quê quán, tôn giáo, dân tộc, quốc tịch, chiều cao, cân nặng, sức khỏe, ảnh chân dung) đều được che trước khi mô hình AI đọc.
- **Việc che có giới hạn:**
  - Tên ở dòng đầu chỉ bị che khi trông như tên người Việt; tên kiểu "JOHN SMITH" không bị che.
  - Hệ thống chỉ che những dòng _bắt đầu_ bằng nhãn thuộc tính (ví dụ dòng "Tuổi: 30"). Thông tin viết lồng trong câu văn vẫn tới AI.
  - Năm học, năm tốt nghiệp không bị che; AI được dặn không dựa vào chúng.
- **Không dựa vào thuộc tính cá nhân:** AI được dặn trong chỉ thị chỉ đánh giá năng lực và kinh nghiệm nghề nghiệp so với mô tả công việc; không dựa vào tuổi, giới tính, quê quán, danh tiếng trường học hay các thuộc tính cá nhân tương tự; không coi khoảng trống thời gian làm việc là điểm trừ; và bỏ qua các câu chữ mang tính ra lệnh chèn trong CV. Đây là lời dặn, chưa phải điều đã được kiểm chứng: phép thử so cặp CV chỉ khác nhau ở thuộc tính cá nhân thuộc bước kiểm định chưa chạy.
- **Nhân viên HR là người kiểm soát cuối cùng:** Vì các giới hạn trên, bạn luôn cần đọc lại trích dẫn trên CV gốc, đối chiếu với tiêu chí công việc và đưa ra quyết định công bằng dựa trên năng lực thực tế của ứng viên.
