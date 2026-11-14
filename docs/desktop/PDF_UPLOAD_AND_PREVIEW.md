# Tải lên và xem trước PDF trên Windows

Nhân viên có quyền mở hồ sơ ứng viên đang cho phép xử lý để thêm hoặc xem tài liệu. Mỗi lần tải dùng khóa thao tác gắn với tài khoản, ứng viên, chế độ, kích thước và mã SHA-256. Khi kết nối bị ngắt, lần thử lại gửi lại từ đầu bằng khóa cũ. Máy chủ chỉ xác nhận thành công sau khi kho tệp và PostgreSQL hoàn tất ghi. Nếu đã nhận tệp nhưng mất phản hồi, lần thử lại đọc lại cùng một tài liệu.

| Mục | Hành vi |
| --- | --- |
| Tải lên | Máy chủ kiểm tra chữ ký, cấu trúc, mã SHA-256, số trang và dấu hiệu có văn bản. Tệp mã hóa, hỏng, chỉ có ảnh hoặc vượt giới hạn trả lý do riêng. |
| Tệp trùng | Máy chủ kiểm tra nội dung trong phạm vi hồ sơ hiện tại, gồm tệp đã gỡ còn có thể khôi phục. Nhân viên có thể kiểm tra bản lưu hoặc xác nhận giữ thêm một phiên bản. Tên tệp chỉ dùng để nhận biết nguồn. |
| Xem trước | Ứng dụng lấy byte từ API có xác thực, giữ trong bộ nhớ và dựng từng trang. Tệp đang cách ly bị từ chối. Phiên hoặc chế độ thay đổi thì đóng chế độ xem và hủy yêu cầu đang chạy. |
| Gỡ và khôi phục | Gỡ ẩn tài liệu khỏi chế độ xem. Khôi phục cần quyền hiện hành, chính sách cho phép và tệp còn nguyên. Yêu cầu xóa dữ liệu đã hoàn tất khiến tài liệu không thể khôi phục. |

Bảng kiểm hiển thị riêng tiến độ gửi, tính toàn vẹn, khả năng xem và trạng thái phân tích. Phase 14 kiểm tra dấu hiệu có lớp văn bản. Trích xuất nội dung và dẫn chứng thuộc Phase 15.

API tải byte nhận `application/pdf` trên tuyến nhân viên. Ứng dụng chặn chuyển hướng và lấy tiến độ từ số byte máy chủ đã nhận trong lần gửi hiện tại. Tuyến nội dung hỗ trợ một khoảng byte hoặc toàn bộ tệp. Phản hồi dùng `Cache-Control: no-store` và tên tải xuống cố định. Lỗi trả mã và thông báo ngắn, không chứa vị trí kho tệp.
