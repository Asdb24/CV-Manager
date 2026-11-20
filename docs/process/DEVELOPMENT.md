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

## Chạy ứng dụng ở máy (dữ liệu tổng hợp)

Terminal 1, API cùng database phát triển có dữ liệu giữ lại giữa các lần chạy:

```bash
uv run python -m scripts.dev_stack
```

Lần đầu, script tạo tài khoản quản trị và ghi thông tin đăng nhập vào `.local/dev/admin.json`
(không in ra màn hình). Tên database, cổng PostgreSQL và chính sách kho tài liệu nằm trong
`infra/config/development-stack.json`. Thêm `--reset` để xóa database phát triển và
`.local/dev` rồi bắt đầu lại.

### AI local (tùy chọn)

API không bao giờ tải mô hình hay runtime; chấm tay vẫn chạy khi thiếu AI. Tên file, kích thước
và SHA-256 của từng file nằm trong `contracts/model-manifest.json`. Cấu hình phát triển đọc:

- `dependencies.runtime_root` = `.local/runtime`: giải nén bản llama.cpp **b11681** dành cho
  Windows CPU x64 (`llama-b11681-bin-win-cpu-x64.zip`) vào đây, để `llama-server.exe` và các
  file `.dll` nằm ngay trong thư mục này. Manifest băm `llama-server.exe` và mọi `.dll` mà máy
  chủ nạp (`ggml*.dll`, `llama*.dll`, `mtmd.dll`, `libomp.dll`); thiếu hoặc khác một file là
  runtime không hợp lệ. Một `ggml*.dll` không có trong manifest (ví dụ bản CUDA hay Vulkan giải
  nén chồng lên) cũng làm runtime không hợp lệ, vì ggml tự nạp mọi thư viện như vậy.
- `dependencies.model_root` = `.local/models`: đặt hai file GGUF đúng tên trong manifest.

`scripts.dev_stack` ghi hai đường dẫn này thành đường dẫn tuyệt đối vào `.local/dev/api.json`;
script không sao chép gì. `GET /ready` báo `capabilities.local_ai`: `LOCAL_AI_READY`,
`AI_DISABLED` (`local_ai.enabled` là `false`), `LOCAL_AI_RUNTIME_MISSING`,
`LOCAL_AI_MODEL_MISSING`, `LOCAL_AI_MODEL_CORRUPT`, `LOCAL_AI_PROMPT_MISMATCH` (prompt, lược
đồ hay tham số giải mã trong code khác digest `prompts` của manifest, tức cấu hình chưa được
kiểm định) hoặc `LOCAL_AI_CHECKING`. API băm hai mô hình trên một luồng nền ngay khi khởi động
(vài giây); trong lúc đó `/ready` trả `LOCAL_AI_CHECKING` mà không chờ. Các lần sau dùng lại
kết quả khi kích thước và thời điểm sửa file không đổi. `local_ai` không ảnh hưởng tới cờ
`ready` chung.

Khi API đang chạy, nạp một bộ dữ liệu mẫu (công ty, vị trí có bộ tiêu chí đã duyệt, hai ứng
viên và hồ sơ ứng tuyển) qua chính API:

```bash
uv run python -m scripts.dev_seed
```

Terminal 2, ứng dụng desktop ở chế độ phát triển:

```bash
npm run dev:desktop -- --config infra/config/development.json --profile development
```

Mở địa chỉ desktop trong `infra/config/development.json` (mặc định `http://127.0.0.1:1427`),
chọn "Cục bộ" và đăng nhập bằng tài khoản trong `.local/dev/admin.json`.

## Test giao diện M1 (Playwright)

Chạy trên môi trường phát triển vừa dựng lại, để dữ liệu ở trạng thái ban đầu:

```bash
uv run python -m scripts.dev_stack --reset
```

```bash
uv run python -m scripts.dev_seed
```

```bash
node node_modules/@playwright/test/cli.js test -c tests/ui/playwright.m1.config.ts
```

Test đăng nhập bằng `.local/dev/admin.json`, duyệt dữ kiện CV, chấm điểm có trích dẫn, sửa phiên
bản có lý do rồi so sánh. Ảnh từng bước được lưu vào `docs/demo/m1/`.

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
uv run python -m pytest tests/auth --database-config .local/phase03/database-test.json -q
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
cụ đó. CI không chạy các phần này. Các test trong `tests/auth` chỉ ghi
bằng chứng khi có `CV_EVIDENCE_CONTEXT`; không có thì chạy như test thường. Workflow
`quality.yml` (chạy tay) được giữ nguyên cho hồ sơ cũ.
