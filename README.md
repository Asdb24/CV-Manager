# CV Manager

Ứng dụng Windows quản lý CV cho một đơn vị tuyển dụng, dùng Tauri/React, FastAPI và PostgreSQL.

## Tiến độ trên `main`

**Mốc M1 (lõi đánh giá không cần AI) đã merge ngày 19/11/2026.** Mốc đang làm là M2: hai AI local đề xuất trích dẫn và mức điểm để nhân viên xác nhận. Lộ trình 6 tuần ở [docs/process/STATUS.md](docs/process/STATUS.md).

Ngày nghiệm thu và ngày merge dùng giờ Việt Nam. PR #1 tổng hợp Phase 01–12 và giao diện. PR #2 bàn giao riêng Phase 13.

| Phase | Ngày nghiệm thu | Kết quả đã kiểm chứng | Ngày merge vào `main` |
| --- | --- | --- | --- |
| [01](docs/phases/PHASE_01_STATUS.md) | 12/10/2026 | Chốt phạm vi sản phẩm, yêu cầu, tiêu chí nghiệm thu và kế hoạch phát hành. | [13/11/2026](https://github.com/Asdb24/CV-Manager/pull/1) |
| [02](docs/phases/PHASE_02_STATUS.md) | 13/10/2026 | Tạo khung desktop, web, API và worker. Khóa phiên bản công cụ và sinh client từ OpenAPI. | [13/11/2026](https://github.com/Asdb24/CV-Manager/pull/1) |
| [03](docs/phases/PHASE_03_STATUS.md) | 13/10/2026 | Tạo schema PostgreSQL, chuỗi migration, ràng buộc lịch sử và kiểm tra cách ly dữ liệu giữa các đơn vị tuyển dụng. | [13/11/2026](https://github.com/Asdb24/CV-Manager/pull/1) |
| [04](docs/phases/PHASE_04_STATUS.md) | 14/10/2026 | Thiết lập quản trị viên lần đầu, đăng nhập, thu hồi phiên và phân quyền nhân viên cho môi trường cục bộ và máy chủ. | [13/11/2026](https://github.com/Asdb24/CV-Manager/pull/1) |
| [05](docs/phases/PHASE_05_STATUS.md) | 14/10/2026 | Chốt lộ trình 45 phase và kiểm chứng workflow chất lượng chạy thủ công trên GitHub. | [13/11/2026](https://github.com/Asdb24/CV-Manager/pull/1) |
| [06](docs/phases/PHASE_06_STATUS.md) | 14/10/2026 | Xây bộ thành phần giao diện tiếng Việt dùng chung và kiểm tra thao tác bàn phím trong các màn hình mẫu. | [13/11/2026](https://github.com/Asdb24/CV-Manager/pull/1) |
| [07](docs/phases/PHASE_07_STATUS.md) | 14/10/2026 | Hoàn thành API tạo, tra cứu, cập nhật và lưu trữ doanh nghiệp, có kiểm tra quyền và lịch sử thay đổi. | [13/11/2026](https://github.com/Asdb24/CV-Manager/pull/1) |
| [08](docs/phases/PHASE_08_STATUS.md) | 14/10/2026 | Kết nối màn hình doanh nghiệp với API thật. Kiểm chứng tìm kiếm, chỉnh sửa, lưu trữ và xử lý xung đột cập nhật. | [13/11/2026](https://github.com/Asdb24/CV-Manager/pull/1) |
| [09](docs/phases/PHASE_09_STATUS.md) | 18/10/2026 | Hoàn thành API quản lý vị trí tuyển dụng và lưu phiên bản mô tả công việc (JD), giữ lịch sử khi thay phiên bản. | [13/11/2026](https://github.com/Asdb24/CV-Manager/pull/1) |
| [10](docs/phases/PHASE_10_STATUS.md) | 21/10/2026 | Hoàn thành giao diện soạn tiêu chí và thang đánh giá theo vị trí, gồm trọng số, phiên bản và chính sách phân loại. | [13/11/2026](https://github.com/Asdb24/CV-Manager/pull/1) |
| [11](docs/phases/PHASE_11_STATUS.md) | 27/10/2026 | Hoàn thành luồng quản lý ứng viên, nguồn hồ sơ và sự đồng ý sử dụng dữ liệu. Ngày ghi theo mốc bàn giao đã xác nhận. | [13/11/2026](https://github.com/Asdb24/CV-Manager/pull/1) |
| [12](docs/phases/PHASE_12_STATUS.md) | 10/11/2026 | Quản lý hồ sơ ứng tuyển theo vị trí, chuyển trạng thái thủ công và khôi phục doanh nghiệp, vị trí hoặc ứng viên trên desktop. | [13/11/2026](https://github.com/Asdb24/CV-Manager/pull/1) |
| [13](https://github.com/Asdb24/CV-Manager/pull/2) | 13/11/2026 | Hoàn thành lớp lưu tệp cục bộ và máy chủ, gồm ghi an toàn, phục hồi sau gián đoạn và xác nhận xóa đúng vùng lưu trữ. | [13/11/2026](https://github.com/Asdb24/CV-Manager/pull/2) |
| [14](https://github.com/Asdb24/CV-Manager/pull/4) | 14/11/2026 | Kiểm chứng tải và xem trước PDF theo quyền, thử lại sau gián đoạn, xác nhận tệp trùng, gỡ và khôi phục tài liệu trên Windows. | [14/11/2026](https://github.com/Asdb24/CV-Manager/pull/4) |
| [15](docs/phases/PHASE_15_STATUS.md) | 17/11/2026 | Trích xuất lớp văn bản PDF trong môi trường phát triển Windows. Kiểm tra đoạn trích theo phiên bản, số trang và phạm vi truy cập. | [17/11/2026](https://github.com/Asdb24/CV-Manager/pull/7) |
| [M0](https://github.com/Asdb24/CV-Manager/pull/10) | 19/11/2026 | Sửa lỗi audit: mã 401/403 đúng nghĩa, pool kết nối, worker không chết, CI trên mọi PR, chạy ứng dụng ở máy bằng hai lệnh. | [19/11/2026](https://github.com/Asdb24/CV-Manager/pull/10) |
| [M1](https://github.com/Asdb24/CV-Manager/pull/11) | 19/11/2026 | Chấm tay thang 1–5, điểm và khuyến nghị tính chính xác ở máy chủ. Duyệt dữ kiện CV có trích dẫn trang. Mức 1–5 phải trích dẫn dữ kiện đã duyệt, mức bị giới hạn theo số căn cứ. Lịch sử đánh giá chỉ thêm. F5 không thoát đăng nhập, có nút đóng phiên cũ nhất. | [19/11/2026](https://github.com/Asdb24/CV-Manager/pull/11) |

Các mốc trên xác nhận phần việc của từng phase. AI chấm điểm vẫn chưa đạt nghiệm thu. Bộ cài và luồng nộp CV công khai vẫn thuộc các mốc sau.

### Cập nhật khi bàn giao

Trong mỗi PR bàn giao, cập nhật README cùng thay đổi của dự án. Với phase đã nghiệm thu, thêm dòng theo thứ tự số phase, ghi ngày nghiệm thu theo giờ Việt Nam, phần việc đã kiểm chứng và liên kết đến báo cáo hoặc PR. Nếu PR chỉ sửa một phase cũ, bổ sung ghi chú có ngày vào phase tương ứng và giữ nguyên ngày nghiệm thu ban đầu. Cập nhật dòng tiến độ hiện hành theo phase mới nhất đã đạt. Sau merge, đọc lại `main` để xác nhận nội dung và ngày merge theo GitHub. Ghi ngày merge thực tế từ GitHub vào cột tương ứng. Nếu ngày này chưa có trong PR, cập nhật README ngay sau merge.

## Chạy và phát triển

Môi trường hiện tại dành cho phát triển và dữ liệu tổng hợp; bộ cài Windows thuộc mốc sau.
Quy trình, lệnh kiểm tra ở máy và cách dựng PostgreSQL thử nghiệm nằm trong
[docs/process/DEVELOPMENT.md](docs/process/DEVELOPMENT.md). CI chạy trên mọi pull request
và trên `main` ([.github/workflows/ci.yml](.github/workflows/ci.yml)).

Báo cáo audit gần nhất: [docs/audits/AUDIT_2026_11_18.md](docs/audits/AUDIT_2026_11_18.md).
Trạng thái lộ trình 6 tuần và việc còn lại: [docs/process/STATUS.md](docs/process/STATUS.md).
Ghi chú bàn giao của các lượt trước nằm trong lịch sử Git và trong `docs/phases/`.
