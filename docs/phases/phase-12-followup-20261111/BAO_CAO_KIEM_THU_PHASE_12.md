# Kiểm thử Phase 12 và căn chỉnh cột Thao tác

Ngày 11/11/2026. Lượt kiểm thử dùng ứng dụng Tauri trên Windows, trình duyệt Chromium, API FastAPI và PostgreSQL 18.6 với dữ liệu tổng hợp riêng. Mã được đối chiếu với commit Phase 12 `982a859c2fd701c83209e7c779953d709ae017ac`. Trong 661 tệp mã, test và cấu hình đối chiếu, chỉ `apps/desktop/src/applications/style.css` khác ở phần căn chỉnh được yêu cầu.

## Kết quả trên giao diện

- Cột **Thao tác** ở danh sách hồ sơ ứng tuyển căn giữa tiêu đề, “Đang xem” và “Xem chi tiết” trên cùng trục. Hai nút rộng 112,66 CSS pixel và cao 46 CSS pixel ở hai trạng thái thử. Khi kéo từ cửa sổ tối thiểu đến cửa sổ rộng hơn, độ lệch tâm đo được là 0 CSS pixel. Không có cuộn ngang toàn trang trong các lượt đo. [Ảnh cửa sổ nhỏ](candidate-minimum-after.png) · [Số đo và thao tác bàn phím](native-flow.json)
- Trên Windows thật, đăng nhập, tạo hai hồ sơ cho cùng một ứng viên, chuyển giai đoạn của một hồ sơ, đọc lại cả hai qua API, đóng hộp thoại bằng Escape và kiểm tra điểm đặt focus đều đã thực hiện. Chuyển trang chín lần bằng thanh điều hướng giữ đúng tiêu đề và mục đang chọn. [Lượt thao tác và số đo](native-verified.json) · [Điều hướng](native-nav.json)
- Tạo rồi vô hiệu hóa một tài khoản nhân viên trong bản chạy thử. API trả trạng thái vô hiệu hóa, phiên bản 2. [Kết quả đọc lại](accounts-verified.json)

## Kết quả các bộ kiểm thử

| Bộ kiểm thử | Kết quả quan sát |
| --- | --- |
| Backend Phase 12 | 20/20 qua trong bộ auth rộng, gồm tạo hồ sơ trùng, thử lại, gửi đồng thời, phân quyền, thu hồi quyền, xung đột, rollback, bảo toàn lịch sử migration và khôi phục. |
| Bộ auth và nghiệp vụ rộng | 473 mã test đã chạy. 309 qua lượt đầu. 164 dừng ở bước thu bằng chứng do thiếu ngữ cảnh ghi. Hai lượt cô lập có ngữ cảnh đúng chạy 166 mã, cả 166 qua, gồm đủ 164 mã ban đầu bị lỗi và 2 mã lặp. |
| Giao diện Phase 12 | 10/10 qua. Tám ca desktop dùng API và PostgreSQL thật. Hai ca Next.js kiểm tra giao diện công khai ở trạng thái chưa tiếp nhận hồ sơ. |
| Hồi quy vị trí, JD, rubric | 19/19 qua, có tạo và đọc lại bằng API, mất kết nối, xung đột và bảo vệ phiên. |
| Hồi quy ứng viên và phân quyền | 18/18 qua trên schema 0042, gồm nguồn, đồng ý, sửa, tra cứu và thu hồi. Lượt thử tài khoản riêng có kết quả đọc lại API. |
| Hồi quy công ty | 6/7 qua theo kịch bản cũ. Một kịch bản chờ hai lần lưu đồng thời hết thời gian. Ca riêng theo hành vi hiện tại qua sau khi tái hiện chặn thao tác thứ hai và xác nhận thao tác thứ nhất. |
| Nền tảng Python và bộ kiểm tra bằng chứng | 770/770 qua. |
| Node.js | 106/106 qua. Lượt riêng kiểm tra khởi động API/worker và client OpenAPI cũng qua. |
| SQL lịch sử | 94/94 qua trên schema tiền nhiệm 0017, với kiểm tra readiness trỏ đúng revision của môi trường thử. Kết quả này chỉ áp dụng cho hồi quy lịch sử. |

Các nhóm có phần trùng nhau. Bảng không cộng chúng thành một tổng duy nhất. [Kết quả đọc từ JUnit, Playwright và biên nhận Windows](results.json)

## Điểm dễ gây nhầm còn lại

**Mức thấp · Nút Sửa công ty vẫn hiện khả dụng khi một lần lưu khác chưa được xác nhận.** Giữ phản hồi lần lưu A sau khi PostgreSQL đã ghi. Chuyển sang công ty B và bấm **Sửa công ty**. Nút nhận thao tác, sau đó ứng dụng mới báo cần xác nhận lần lưu A và giữ hộp thoại B đóng. Ca thử tiếp tục trở lại A, xác nhận A rồi sửa B. Nhật ký ghi đúng một lần cập nhật cho từng công ty. Điểm còn lại là cách thể hiện trạng thái nút ở B. [Biên nhận ca thử theo hành vi hiện tại](company-current-outcomes.json)

## Các lần thử và giới hạn

- Các lần thử đầu thiếu ngữ cảnh ghi bằng chứng, đặt nhầm revision cho bộ SQL lịch sử và dùng một số điều kiện chưa đúng trong bộ điều khiển Windows. Log gốc được giữ riêng. Các lượt sau dùng cấu hình thích hợp và có kết quả đọc lại mới.
- Kiểm tra cuối đối chiếu 657 tệp bảo toàn và xác nhận đã dừng ứng dụng cùng các dịch vụ thử do lượt này khởi động. Lượt này giữ hồ sơ nghiệm thu Phase 12 hiện có và không chạy Phase 13.
- AI, website nhận CV và bản cài đặt phát hành nằm ngoài phạm vi đã triển khai đến Phase 12. Lượt này kiểm chứng tính năng hiện có bằng dữ liệu tổng hợp trên máy Windows đang dùng.
