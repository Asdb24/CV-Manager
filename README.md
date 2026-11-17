# CV Manager

Ứng dụng Windows quản lý CV cho một đơn vị tuyển dụng, dùng Tauri/React, FastAPI và PostgreSQL.

## Tiến độ trên `main`

**Phase 14 đã hoàn thành và merge ngày 14/11/2026.** Nhân viên có thể tải, xem trước, gỡ và khôi phục PDF theo quyền. Mốc tiếp theo trong lộ trình là Phase 15, trích xuất văn bản và dẫn chứng từ PDF.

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
| [15](docs/phases/PHASE_15_STATUS.md) | Chờ nghiệm thu | Trích xuất lớp văn bản PDF trong môi trường phát triển Windows. Kiểm tra đoạn trích theo phiên bản, số trang và phạm vi truy cập. | Chờ xác minh |

Các mốc trên xác nhận phần việc của từng phase. AI chấm điểm vẫn chưa đạt nghiệm thu. Bộ cài và luồng nộp CV công khai vẫn thuộc các mốc sau.

### Cập nhật khi bàn giao

Trong mỗi PR bàn giao, cập nhật README cùng thay đổi của dự án. Với phase đã nghiệm thu, thêm dòng theo thứ tự số phase, ghi ngày nghiệm thu theo giờ Việt Nam, phần việc đã kiểm chứng và liên kết đến báo cáo hoặc PR. Nếu PR chỉ sửa một phase cũ, bổ sung ghi chú có ngày vào phase tương ứng và giữ nguyên ngày nghiệm thu ban đầu. Cập nhật dòng tiến độ hiện hành theo phase mới nhất đã đạt. Sau merge, đọc lại `main` để xác nhận nội dung và ngày merge theo GitHub. Ghi ngày merge thực tế từ GitHub vào cột tương ứng. Nếu ngày này chưa có trong PR, cập nhật README ngay sau merge.

---

## Ghi chú bàn giao trước đây

### Giao diện và quyền tài khoản ngày 04/11/2026

[Bàn giao giao diện và quyền tài khoản](docs/phases/ui-reference-role-access-20261101/README.md)
gồm 14 màn hình, 64 bộ ảnh actual/expected/diff, lệnh chạy/build riêng và giới hạn
đã kiểm chứng. Staff dùng vai trò tài khoản do server xác nhận; quản trị cấp tài
khoản nhân viên. Không còn chọn “Mục đích sử dụng”. Điểm chưa khả dụng vẫn null,
AI vẫn STOP; đây chưa phải bộ cài phát hành hay dịch vụ public intake hoạt động.

Phần README phía dưới là bản đã công bố trước lượt tích hợp này, giữ làm lịch sử.
Các checkpoint/baseline có ngày riêng không phải lệnh chạy lại từ clone hiện tại.
Dùng hướng dẫn context, configuration và build riêng trong bàn giao hiện hành;
không tự làm mới baseline sau mismatch hoặc chạy wrapper lịch sử đã retire.

---

### Trạng thái dự án ngày 23/10/2026

Ứng dụng Windows quản lý CV cho một đơn vị tuyển dụng, dùng Tauri/React, FastAPI và PostgreSQL.
Môi trường hiện tại dành cho phát triển và dữ liệu tổng hợp; chưa phải bộ cài phát hành.

#### Các mốc đã ghi nhận

- Phase10 (mốc đã ghi nhận trước lượt sửa này): PASS trong phạm vi authoring và desktop đã ghi nhận.
- [Sửa SQL22/10](docs/phases/RUBRIC_SQL_REPAIR_STATUS.md): PASS trong phạm vi riêng; bằng chứng cũ được giữ nguyên.
- [Sửa sáu phát hiện audit23/10](docs/phases/PROJECT_AUDIT_REPAIR_STATUS.md): xem con trỏ này để biết kết quả hiện tại.
- Company, position, JD và rubric authoring đã có luồng staff. Điểm vẫn null; AI qualification vẫn STOP.
- Phase11 chỉ được chạy khi có prompt đầy đủ riêng và các điều kiện tiền nhiệm thực sự đạt.

Đọc [yêu cầu lượt sửa](docs/verification/project-audit-repair/REQUIREMENTS.md),
[quy tắc bằng chứng](docs/verification/EVIDENCE_INTEGRITY.md),
[roadmap](docs/architecture/PHASE_ROADMAP.md) và [ledger](docs/product/ACCEPTANCE_LEDGER.md).
Các PASS lịch sử không xác nhận release, public intake hay model inference.

### Kiểm chứng trên máy phát triển

Dùng đúng toolchain/dependency đã khóa. Mọi tác vụ ghi kết quả kiểm tra cần context do
coordinator cấp; không chạy riêng test/client-check rồi coi đó là checkpoint hoàn chỉnh.
Các wrapper checkpoint cũ đã retire. Lệnh hỗ trợ hiện tại là `scripts/evidence.mjs`,
với owner, settings, profile, requirements và report được chọn rõ ràng.

Ví dụ cho một lượt `project-audit-repair` đã được cấp quyền, từ Git root:

```powershell
$settings = Read-Host 'Đường dẫn settings của baseline riêng đã được phê duyệt cho lượt này'
$env:APP_CONFIG_FILE = (Resolve-Path 'infra/config/test.json').Path
$env:APP_PROFILE = 'test'
node scripts/evidence.mjs baseline-check --root . --settings $settings
node scripts/evidence.mjs checkpoint --root . --settings $settings --owner project-audit-repair --evidence-root docs/verification-runs --profile test --requirements infra/verification/project-audit-repair.json --report docs/verification/project-audit-repair/REPORT_TEMPLATE.md --await-review
```

Ví dụ này chỉ dành cho worktree/lượt gốc có đúng entry và HEAD đã ghim trong
`project-audit-repair-inputs.json`; đây không phải lệnh chạy lại từ một clone mới.
Sau commit hoặc checkout khác, chỉ chọn settings mới là chưa đủ. Cần một lượt replay
được cấp quyền với bộ entry/inputs/requirements riêng và các đầu vào lịch sử bắt buộc.
Giữ nguyên dữ liệu của lượt đã đóng; không đưa `.local` lên Git.

Dừng khi baseline-check lỗi. Baseline được gắn với byte lịch sử và trạng thái Git của
một lượt cụ thể; commit hợp lệ làm Git identity đổi nhưng không tự chứng minh byte cũ hỏng.
Giữ baseline cũ và ghi rõ chuyển đổi. Chỉ tạo snapshot mới ở vị trí ngoài worktree khi
owner/lượt mới được cấp quyền, bằng `baseline-create` với settings mới và `--external-root`
đã được duyệt. Không thay settings cũ hoặc tự refresh sau mismatch. Con trỏ lượt sửa dẫn
đến report chứa identity/settings/receipts thực tế; không dùng baseline mặc định cũ làm
mốc hiện hành. `--await-review` yêu cầu main checks/self-review rồi đúng một reviewer;
không hoàn tất review bằng cách tự điền nhãn PASS.

Database synthetic chỉ được quản lý qua selector được kiểm tra kiểu và cluster có dấu sở hữu.
Không dùng CV thật, database của người dùng hoặc model download để chạy kiểm chứng này.
Các lệnh dành cho developer; quy trình Windows zero-setup thuộc phase phát hành riêng.
