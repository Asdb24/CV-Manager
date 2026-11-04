# Giao diện và quyền tài khoản — 4/11/2026

[Bàn giao hiện hành](docs/phases/ui-reference-role-access-20261101/README.md)
gồm đủ14màn hình,64bộ ảnh actual/expected/diff, lệnh chạy/build riêng và giới hạn
đã kiểm chứng. Staff dùng vai trò tài khoản do server xác nhận; quản trị cấp tài
khoản nhân viên. Không còn chọn “Mục đích sử dụng”. Điểm chưa khả dụng vẫn null,
AI vẫn STOP; đây chưa phải bộ cài phát hành hay dịch vụ public intake hoạt động.

Phần README phía dưới là bản đã công bố trước lượt tích hợp này, giữ làm lịch sử.
Các checkpoint/baseline có ngày riêng không phải lệnh chạy lại từ clone hiện tại.
Dùng hướng dẫn context, configuration và build riêng trong bàn giao hiện hành;
không tự làm mới baseline sau mismatch hoặc chạy wrapper lịch sử đã retire.

---

# CV Manager

Ứng dụng Windows quản lý CV cho một đơn vị tuyển dụng, dùng Tauri/React, FastAPI và PostgreSQL.
Môi trường hiện tại dành cho phát triển và dữ liệu tổng hợp; chưa phải bộ cài phát hành.

## Trạng thái hiện hành,23/10/2026

- Phase10 (mốc đã ghi nhận trước lượt sửa này): PASS trong phạm vi authoring và desktop đã ghi nhận.
- [Sửa SQL22/10](docs/phases/RUBRIC_SQL_REPAIR_STATUS.md): PASS trong phạm vi riêng; bằng chứng cũ được giữ nguyên.
- [Sửa sáu phát hiện audit23/10](docs/phases/PROJECT_AUDIT_REPAIR_STATUS.md): xem con trỏ này để biết kết quả hiện tại.
- Company, position, JD và rubric authoring đã có luồng staff. Điểm vẫn null; AI qualification vẫn STOP.
- Phase11 chỉ được chạy khi có prompt đầy đủ riêng và các điều kiện tiền nhiệm thực sự đạt.

Đọc [yêu cầu lượt sửa](docs/verification/project-audit-repair/REQUIREMENTS.md),
[quy tắc bằng chứng](docs/verification/EVIDENCE_INTEGRITY.md),
[roadmap](docs/architecture/PHASE_ROADMAP.md) và [ledger](docs/product/ACCEPTANCE_LEDGER.md).
Các PASS lịch sử không xác nhận release, public intake hay model inference.

## Kiểm chứng trên máy phát triển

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
