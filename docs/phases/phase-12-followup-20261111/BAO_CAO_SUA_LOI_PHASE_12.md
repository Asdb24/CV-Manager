# Kiểm thử lại sau sửa lỗi Phase 12

Ngày 11/11/2026. Kiểm thử tại máy trên ứng dụng Tauri cho Windows, Chromium, API FastAPI và PostgreSQL với dữ liệu tổng hợp. [Báo cáo kiểm thử ban đầu](BAO_CAO_KIEM_THU_PHASE_12.md)

## Các lỗi đã sửa

- Khi công ty A có lệnh lưu chưa được xác nhận, giao diện khóa các thao tác có thể gửi lệnh khác và chỉ rõ cách quay lại xác nhận lệnh A. Các nút mở lại sau khi có kết quả.
- Khi PostgreSQL đã lưu nhưng ứng dụng mất phản hồi, lần đọc định kỳ có thể coi phiên bản mới là thay đổi của người khác và khóa nút thử lại. Lượt thử mới chờ ứng dụng đọc đúng phiên bản đã lưu, sau đó thử lại bằng cùng mã yêu cầu. Hai lần gửi tạo một lần cập nhật. Ca thay đổi thật từ nhân viên khác vẫn yêu cầu xử lý xung đột.
- Nút **Tiếp tục thao tác** giữ vị trí bàn phím khi chuyển sang công ty đang chờ xác nhận. Enter bị chặn trong lúc tải và hoạt động lại khi dữ liệu sẵn sàng. Nút tạo công ty cũng giữ ổn định trong lúc tải trang. Trên Windows thật, Enter mở biểu mẫu và đưa con trỏ vào ô tên, Escape đóng hộp thoại. [Kết quả và số đo Windows](native-focus-112843/native-results.json)
- Bộ điều khiển kiểm thử dùng tệp lệnh và tệp kết quả riêng cho từng mã yêu cầu. Tiến trình chỉ đọc tệp đã được xuất hoàn chỉnh. Các ca kiểm thử đồng bộ theo phản hồi thật và trạng thái sẵn sàng của nút.
- Lệnh kiểm thử backend chạy được trực tiếp hoặc qua module khi không đặt `PYTHONPATH`. Lệnh dùng danh sách kiểm thử do pytest phân tích để phát hiện khi `addopts` chọn cả bộ auth. Bộ SQL lịch sử dùng schema 0017 và từ chối schema sai trước khi ghi dữ liệu thử. [11 ca lệnh backend](effective-backend-entry-probes.json) · [Ca chạy hẹp với rootdir](effective-rootdir-probe.json)

## Kết quả chạy lại

| Phạm vi | Kết quả |
| --- | --- |
| Công ty qua API thật | 7/7 ở mỗi lượt, hai lượt trên database riêng |
| Vị trí, JD và Rubric | 19/19 |
| Hồ sơ ứng tuyển, chuyển giai đoạn và khôi phục | 8/8 ca desktop |
| Giao diện công khai ở trạng thái hiện có | 2/2 trong lượt chạy 10 ca có bật website. Hai ca này được báo skipped trong lượt chỉ bật desktop. |
| Backend Phase 12 | 20/20 qua lệnh chạy trực tiếp với `--rootdir .`. Một ca auth có đăng ký bằng chứng qua riêng. |
| SQL lịch sử | 94/94 và ba kế hoạch truy vấn ở revision 0017 |

Các nhóm có ca trùng nhau giữa các lượt. Báo cáo giữ số liệu từng lượt. Kết quả được đọc lại từ báo cáo gốc và biên nhận tiến trình. Kiểm tra định dạng, lint và kiểu dữ liệu trên các tệp liên quan đều đạt. Các bộ thử đã giải phóng cổng và dừng tiến trình thuộc lượt kiểm thử. [Số liệu và đường dẫn bằng chứng](verified-results.json) · [Checksum tám tệp sửa](final-source-hashes.json)

Reviewer chỉ đọc Leibniz xác nhận ba phát hiện của mình đã được xử lý, kể cả lựa chọn bộ auth qua `addopts`, và đối chiếu đủ tám checksum. Lượt cuối cũng đối chiếu 657 tệp bảo toàn của dự án. Các lần thất bại ban đầu được giữ trong hồ sơ từng lượt.

Trong phạm vi kiểm thử sau sửa, các lỗi đã xác nhận không còn tái hiện. Phạm vi này thuộc phần đã triển khai đến Phase 12. AI, website tiếp nhận CV và bản phát hành Windows có mốc nghiệm thu riêng.
