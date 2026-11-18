# Quy trình phát triển

Áp dụng cho mọi việc mới từ 18/11/2026. Tài liệu này thay các quy tắc bằng chứng cũ
(seal, receipt, catalog hash, reviewer cố định) cho phần việc mới. Hồ sơ lịch sử của
Phase 01–15 được giữ nguyên, không sửa.

## Một thay đổi đi qua những bước nào

1. Tạo nhánh từ `main`, đặt tên theo việc: `feature/…`, `fix/…`, `codex/…` hoặc `claude/…`.
2. Viết code kèm test tự động cho hành vi mới hoặc lỗi vừa sửa.
3. Chạy kiểm tra ở máy (mục dưới). Các bước giống hệt CI.
4. Mở PR. Mô tả ngắn: thay đổi gì, vì sao, đã kiểm tra bằng cách nào, còn gì chưa làm.
5. CI phải xanh. Một người hoặc một agent khác review diff và chạy thử ứng dụng.
6. Merge khi chủ dự án đồng ý. README chỉ thêm một dòng tiến độ cho mốc đã xong.

Không commit dữ liệu thật, mật khẩu, khóa, file mô hình hay thư mục `.local/`.

## Quy tắc chất lượng

- **Không hardcode.** Giới hạn, timeout, cổng, URL và ngưỡng nằm trong `infra/config/*.json`,
  được kiểm tra kiểu bởi `packages/foundation/src/cv_foundation/settings.py`.
- **Mã HTTP có nghĩa cố định.** Phân loại tập trung ở `apps/api/src/cv_api/errors.py`:
  - 401: phiên đã chết; app desktop sẽ đăng xuất.
  - 403: phiên còn sống nhưng thiếu quyền.
  - 409: xung đột hoặc vượt giới hạn.
  - 422: dữ liệu nhập sai.
  - 503: chưa biết kết quả; được gửi lại với cùng khóa thao tác.
  - 500: lỗi máy chủ.
- **Migration đã áp dụng không được sửa.** Thêm file mới trong `apps/api/migrations/versions/`,
  thêm một bước vào `contracts/migration-chain.json` và cập nhật `SCHEMA_REVISION` trong
  `packages/foundation/src/cv_foundation/database.py`. `scripts/migration_check.py` kiểm tra
  rằng byte của migration cũ không đổi.
- **Điểm và đề xuất.** Thang 1–5 hoặc "Chưa đủ căn cứ". Thiếu căn cứ không bao giờ thành 0.
  AI chỉ đề xuất; nhân viên xác nhận hoặc sửa, có lý do và lịch sử.
- **Dữ liệu tổng hợp.** Chỉ dùng CV tổng hợp cho tới khi có quyết định về dữ liệu cá nhân
  (Luật Bảo vệ dữ liệu cá nhân 91/2025/QH15).
- **Chữ trên giao diện là tiếng Việt**, nói đúng điều đang xảy ra. Không để màn hình hay nút
  giả: chức năng chưa có thì ghi rõ "chưa khả dụng".

## Kiểm tra ở máy

Cần Node 26.8.2, Python 3.13 qua `uv`, Rust 1.98.1 và PostgreSQL 18 có trong `PATH`.

Cài dependency:

```bash
npm ci
```

```bash
uv sync --frozen
```

Kiểm tra định dạng, lint và kiểu. Lint cần build frontend desktop trước vì Tauri đọc
`apps/desktop/dist`; `APP_CONFIG_FILE` phải là đường dẫn tuyệt đối. Trong PowerShell, từ
thư mục gốc:

```powershell
node scripts/tasks.mjs format:check
```

```powershell
$env:APP_CONFIG_FILE = (Resolve-Path infra/config/test.json).Path; $env:APP_PROFILE = 'test'
```

```powershell
Push-Location apps/desktop; node ../../node_modules/vite/bin/vite.js build; Pop-Location
```

```bash
node scripts/tasks.mjs lint
```

```bash
uv run python -m mypy
```

Test không cần database:

```bash
uv run python -m pytest tests/python -q
```

Test với PostgreSQL tạo một cluster riêng trong `.local/phase03/`:

```bash
uv run python scripts/test_postgres.py start
```

```bash
uv run python scripts/test_postgres.py prepare
```

```bash
uv run python -m pytest tests/database --database-config .local/phase03/database-test.json -q
```

```bash
uv run python -m pytest tests/auth --database-config .local/phase03/database-test.json -q --ignore tests/auth/test_project_audit_repair.py --ignore tests/auth/test_rubric_sql_migration.py
```

```bash
uv run python scripts/test_postgres.py stop
```

PostgreSQL trên Windows tạo một tiến trình cho mỗi kết nối. Không chạy hai bộ `tests/auth`
song song trên cùng một cluster: Windows có thể dừng tiến trình con (mã `0xC0000142`).

## Công cụ lịch sử

`tests/verification`, `scripts/verification/` và các script `scripts/phase*.py` thuộc quy
trình bằng chứng cũ. Một số test Node (`tests/runtime.mjs`, `tests/ui-*-repair.mjs`,
`tests/quality-ci.mjs`) và lệnh `scripts/clients.mjs check` cần "evidence context" của công
cụ đó. Hai file `tests/auth/test_project_audit_repair.py` và
`tests/auth/test_rubric_sql_migration.py` cũng vậy. CI không chạy các phần này. Workflow
`quality.yml` (chạy tay) được giữ nguyên cho hồ sơ cũ.
