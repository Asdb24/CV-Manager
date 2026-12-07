# CV Manager: quản lý và đánh giá hồ sơ tuyển dụng có AI chạy trên máy

Ứng dụng desktop trên Windows cho nhân viên tuyển dụng của một đơn vị tuyển dụng (agency).
Nhân viên quản lý doanh nghiệp khách hàng, vị trí tuyển dụng, mô tả công việc (JD), ứng viên
và CV PDF, rồi chấm hồ sơ theo một bộ tiêu chí có trọng số. Hai mô hình AI chạy ngay trên máy,
không cần Internet, đề xuất mức điểm kèm trích dẫn nguyên văn từ CV. Nhân viên luôn là người
quyết định.

## Giới thiệu đề tài

Khi một vị trí nhận hàng chục CV, nhân viên tuyển dụng phải đọc từng CV, so với JD và ghi lại
nhận xét. Việc này tốn thời gian, dễ chấm không đều tay, và khó giải thích vì sao một hồ sơ được
chọn hay bị loại.

CV Manager giải quyết bài toán này theo ba nguyên tắc:

- **Chấm theo tiêu chí rõ ràng.** Mỗi vị trí có một bộ tiêu chí với trọng số (tổng 100), mô tả
  từng mức 1–5 và tiêu chí bắt buộc. Tổng điểm và khuyến nghị (Tuyển / Xem xét / Loại / Chờ bổ
  sung) do máy chủ tính chính xác, không làm tròn sai.
- **Mọi mức điểm phải có căn cứ trong CV.** Mức điểm phải dựa trên dữ kiện đã được nhân viên
  duyệt trong CV, có số trang. Thiếu căn cứ thì để "Chưa rõ"; "Chưa rõ" không bao giờ được tính
  là 0.
- **AI chỉ đề xuất, chạy hoàn toàn trên máy.** Dữ liệu CV không rời khỏi máy tính. Thông tin
  liên hệ và thông tin riêng tư được ẩn trước khi đưa cho AI. Khi nhân viên chọn mức khác mức AI
  đề xuất, họ phải ghi lý do, và lịch sử đánh giá được giữ lại.

Dữ liệu trong repository là dữ liệu tổng hợp (giả định), không có CV của người thật.

## Công nghệ sử dụng

| Thành phần                    | Công nghệ                                                                                                                                     |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Ứng dụng desktop              | Tauri 2 (Rust 1.98.1), React 19, TypeScript 5.9, Vite 8, pdf.js                                                                               |
| API                           | Python 3.13, FastAPI 0.143, Pydantic 2                                                                                                        |
| Cơ sở dữ liệu                 | PostgreSQL 18: hàm `SECURITY DEFINER`, Row-Level Security bắt buộc (FORCE RLS), migration bằng Alembic và SQL thuần                           |
| Đọc PDF                       | pypdf 7: trích xuất lớp chữ và kiểm tra chữ ẩn                                                                                                |
| AI chạy trên máy              | llama.cpp b11681 (CPU, tự dùng GPU CUDA/Vulkan nếu có): AI 1 Qwen3.5-4B Q4_K_M viết trích dẫn và giải thích tiếng Việt; AI 2 LiquidAI d1-3B Q8_0 đề xuất mức 1–5 kèm xác suất |
| Kiểm thử                      | pytest, Playwright, ruff, mypy, ESLint, Prettier, clippy                                                                                      |
| Quản lý phụ thuộc             | uv (Python), npm (Node 26.8.2), Cargo                                                                                                         |

## Chức năng chính

Hệ thống có hai vai trò nhân viên: **quản trị** (`admin`) và **tuyển dụng** (`recruiter`).
Tài khoản quản trị đầu tiên được tạo lúc cài đặt.

- **Đăng nhập và phân quyền:** phiên làm việc có hạn và có thể thu hồi. Quản trị viên tạo và
  khóa tài khoản nhân viên. Mỗi đơn vị tuyển dụng chỉ thấy dữ liệu của mình (cách ly bằng RLS).
- **Doanh nghiệp khách hàng:** tạo, tìm kiếm, sửa, lưu trữ và khôi phục, có kiểm tra xung đột
  khi hai người cùng sửa.
- **Vị trí tuyển dụng và JD:** JD có phiên bản. Bộ tiêu chí đi kèm có trọng số, mô tả mức 1–5,
  tiêu chí bắt buộc và chính sách khuyến nghị. Bộ tiêu chí phải được duyệt trước khi dùng.
- **Ứng viên và CV:** ghi nhận sự đồng ý sử dụng dữ liệu (có hạn), tải CV PDF lên, xem trước
  ngay trong ứng dụng, phát hiện hồ sơ trùng, gỡ và khôi phục tài liệu.
- **Trích xuất CV:** đọc lớp chữ của PDF, kể cả PDF xuất từ Word hay in từ Chrome/Edge. Trang có
  dấu hiệu giấu chữ (chữ ngoài khổ giấy, bị che, trong suốt) bị giữ lại thay vì đọc nhầm, để
  không ai nhồi từ khóa ẩn. Dữ kiện như kinh nghiệm, kỹ năng, học vấn được tách ra kèm số trang
  để nhân viên duyệt.
- **Hồ sơ ứng tuyển:** gắn ứng viên với vị trí, đổi giai đoạn thủ công (Đã nhận, Đang đánh giá,
  Phỏng vấn, Đã tuyển, Không tiếp tục) có lý do và lịch sử.
- **Đánh giá theo tiêu chí:** chọn mức 1–5 hoặc "Chưa rõ" cho từng tiêu chí dựa trên dữ kiện đã
  duyệt. Máy chủ tính tổng điểm và khuyến nghị. Có thanh điểm theo từng tiêu chí, lịch sử các
  phiên bản và so sánh hai phiên bản.
- **Màn hình đánh giá chia đôi:** CV ở bên trái, bảng chấm và đề xuất AI ở bên phải. Bấm vào một
  trích dẫn thì CV nhảy tới đúng trang và đóng khung đoạn trích.
- **Đề xuất AI:** tóm tắt hồ sơ, điều cần xác minh, câu hỏi phỏng vấn; với mỗi tiêu chí có mức
  đề xuất, xác suất, giải thích và trích dẫn nguyên văn. Có các nút "Dùng đề xuất", "Dùng tất cả
  đề xuất" và "Bỏ gắn đề xuất AI"; khi chọn mức khác đề xuất thì phải ghi lý do.
- **Báo cáo:** bảng hồ sơ theo vị trí, sắp theo tổng điểm đã chấm, hồ sơ chưa đủ dữ liệu xếp
  cuối. Thẻ số liệu theo giai đoạn, khuyến nghị và trạng thái AI. Xuất CSV mở được bằng Excel
  với tiếng Việt hiển thị đúng.
- **Sàng lọc lô:** kéo thả nhiều CV vào một vị trí; ứng dụng tạo ứng viên, hồ sơ, đọc CV và gửi
  AI lần lượt. Bảng xếp hạng cập nhật dần: hồ sơ đã chấm theo tổng điểm, hồ sơ chưa chấm theo
  ước tính AI (có nhãn riêng, không bao giờ là điểm, không vào báo cáo).
- **Chấm lại cả lô theo bộ tiêu chí mới:** thêm hay sửa tiêu chí rồi chấm lại cả lô; bảng ghi
  thay đổi thứ hạng. Hồ sơ vẫn gắn bộ tiêu chí lúc tạo.
- **Trợ lý soạn bộ tiêu chí:** trò chuyện với AI để có bản nháp bộ tiêu chí; bản nháp phải được
  duyệt như mọi bộ tiêu chí khác.
- **So sánh hồ sơ:** đặt 2–4 hồ sơ cùng vị trí cạnh nhau theo từng tiêu chí.
- **Gợi ý "Cần xem lại CV":** báo trang có chữ ẩn, dòng giống lệnh gửi cho phần mềm, kỹ năng bị
  nhồi. Chỉ để nhân viên xem lại, không ảnh hưởng điểm.
- **Dòng thời gian CV:** các mốc làm việc và học tập trên một dải thời gian, kèm khoảng trống và
  thời gian trùng để hỏi khi phỏng vấn.
- **Chấm ẩn danh:** bật một công tắc thì tên ứng viên được thay bằng bí danh ở mọi màn chấm, ô CV
  hiện đúng phần chữ AI đọc, tên được ẩn cả trong trích dẫn và dữ kiện.
- **Kiểm tra công bằng:** tạo bản sinh đôi của CV (đổi tên, giới tính, tuổi, quê quán thành giá
  trị giả định), so sánh phần chữ AI đọc của hai bản và có thể chạy AI cho cả hai để đặt mức
  từng tiêu chí cạnh nhau. Chỉ lưu số lượng và mức, không lưu nội dung CV.

## Cấu trúc mã nguồn

```text
apps/
  api/        API FastAPI và migration PostgreSQL (apps/api/migrations/versions)
  desktop/    Ứng dụng desktop: React (src/) và vỏ Tauri (src-tauri/)
  web/        Khung trang web công khai Next.js, không dùng (dự án chỉ làm bản offline)
  worker/     Đọc PDF, chuẩn hóa dữ kiện và hai AI chạy trên máy (local_ai/)
packages/
  foundation/ Hợp đồng dữ liệu, cấu hình, tính điểm (Python)
  api-client/ Client TypeScript sinh từ OpenAPI
  ui/         Thành phần giao diện dùng chung
contracts/    Manifest mô hình AI, chuỗi migration, OpenAPI đã sinh
infra/config/ Cấu hình môi trường phát triển và kiểm thử
scripts/      Dựng database, chạy API phát triển, nạp dữ liệu, chuẩn bị demo
tests/        pytest (python, auth, database), Playwright (ui), test client (*.mjs)
docs/         Đặc tả sản phẩm, thiết kế, quy trình, ảnh demo
```

## Cài đặt và chạy

Hiện ứng dụng chạy từ mã nguồn trên một máy Windows, với dữ liệu tổng hợp. Bộ cài Windows
(ứng dụng tự chạy cơ sở dữ liệu, API và AI) đang làm; xem [docs/process/STATUS.md](docs/process/STATUS.md).

### Yêu cầu

- Windows 10 hoặc 11, 64 bit; từ 16 GB RAM nếu chạy AI (AI dùng tối đa khoảng 5 GiB).
- [uv](https://docs.astral.sh/uv/) 0.12 (uv tự cài Python 3.13), Node.js 26.8.2 với đúng npm
  12.0.2, PostgreSQL 18 (các lệnh `initdb`, `pg_ctl` nằm trong `PATH`). Dự án bật
  `engine-strict`, nên `npm ci` dừng nếu npm khác phiên bản; cài đúng bản bằng
  `npm install --global npm@12.0.2` (CI cũng làm vậy).
- Rust 1.98.1 cùng Microsoft C++ Build Tools 2022 (workload "Desktop development with C++", có
  MSVC và Windows SDK) cần khi build cửa sổ desktop gốc (`.exe`) và khi chạy
  `node scripts/tasks.mjs lint` hay `node scripts/tasks.mjs format:check` (hai bước này có
  `cargo clippy` và `cargo fmt`). Thiếu Build Tools thì Cargo không liên kết được. Chạy giao diện
  trong trình duyệt thì không cần hai thứ này.

### Các bước

1. Lấy mã nguồn và cài phụ thuộc:

   ```powershell
   git clone https://github.com/Asdb24/CV-Manager.git
   cd CV-Manager
   uv sync
   npm ci
   ```

2. Chạy API cùng database phát triển (để cửa sổ này mở):

   ```powershell
   uv run python -m scripts.dev_stack
   ```

   Lần đầu, script dựng PostgreSQL ở cổng 48891, chạy migration, tạo tài khoản quản trị và ghi
   thông tin đăng nhập vào `.local/dev/admin.json`. File này không nằm trong Git và mật khẩu
   không bị in ra màn hình. Khi thấy dòng `API_READY http://127.0.0.1:8127` là API đã sẵn sàng.

3. Ở cửa sổ thứ hai, nạp dữ liệu mẫu rồi mở giao diện:

   ```powershell
   uv run python -m scripts.dev_seed
   npm run dev:desktop -- --config infra/config/development.json --profile development
   ```

   Mở `http://127.0.0.1:1427` trong trình duyệt và đăng nhập bằng tài khoản trong
   `.local/dev/admin.json`. Muốn chạy trong cửa sổ desktop gốc thì build một lần:
   `npm run build:desktop -- --config infra/config/development.json --profile development`.

4. AI chạy trên máy (tùy chọn). Đặt runtime llama.cpp b11681 vào `.local/runtime` và hai file
   mô hình GGUF vào `.local/models`, đúng tên và SHA-256 trong
   `contracts/model-manifest.json`. Cách làm chi tiết ở mục "AI local" của
   [docs/process/DEVELOPMENT.md](docs/process/DEVELOPMENT.md). Thiếu AI thì chấm tay vẫn chạy;
   khối đề xuất AI hiện "AI chưa khả dụng" kèm lý do. Máy có card NVIDIA hoặc GPU hỗ trợ Vulkan
   thì cài thêm runtime GPU để AI chạy nhanh hơn nhiều lần (ứng dụng tự chọn GPU, lỗi thì lùi về
   CPU): `uv run python -m scripts.gpu_backend install cuda --zip <file zip llama.cpp CUDA> --zip <file zip cudart>`;
   chi tiết ở [docs/design/GPU_DEVICE.md](docs/design/GPU_DEVICE.md).

### Dữ liệu mẫu và tài khoản thử theo vai trò

Bộ dữ liệu mẫu gồm CV PDF tiếng Việt, một vị trí với bộ tiêu chí đã duyệt, các hồ sơ đã chạy AI
sẵn, cùng mỗi vai trò một tài khoản thử:

```powershell
node scripts/demo_pdfs.mjs
uv run python -m scripts.demo_seed --label demo1
uv run python -m scripts.demo_seed --label demo1 --run-ai
uv run python -m scripts.demo_seed --label demo1 --accounts
```

Lệnh cuối tạo `demo.quantri` (quản trị) và `demo.tuyendung` (tuyển dụng). Mật khẩu được sinh
ngẫu nhiên và chỉ ghi vào `.local/dev/demo-accounts.json` (không nằm trong Git). Sự đồng ý của
ứng viên có hạn tối đa 7 ngày theo hợp đồng dữ liệu, nên khi hết hạn thì nạp lại dữ liệu mẫu
(thêm `--renew-candidates` hoặc dùng nhãn mới). Các bước đầy đủ, cách sao lưu và khôi phục dữ liệu, và lối tắt mở ứng
dụng bằng một cú bấm nằm ở
[docs/demo/midterm/CHUAN_BI_DEMO.md](docs/demo/midterm/CHUAN_BI_DEMO.md). Hướng dẫn dùng tính
năng đề xuất AI cho nhân viên: [docs/demo/m2/HUONG_DAN_DE_XUAT_AI.md](docs/demo/m2/HUONG_DAN_DE_XUAT_AI.md).

### Kiểm thử

```powershell
uv run ruff check .
uv run python -m mypy
uv run python -m pytest tests/python -q
uv run python scripts/test_postgres.py start
uv run python scripts/test_postgres.py prepare
uv run python -m pytest tests/database --database-config .local/phase03/database-test.json -q
uv run python -m pytest tests/auth --database-config .local/phase03/database-test.json -q
$env:APP_CONFIG_FILE = (Resolve-Path infra/config/test.json).Path; $env:APP_PROFILE = 'test'
Push-Location apps/desktop; node ../../node_modules/vite/bin/vite.js build; Pop-Location
node scripts/tasks.mjs lint
node scripts/tasks.mjs format:check
node node_modules/@playwright/test/cli.js install chromium
npx playwright test -c tests/ui/playwright.m2.config.ts
```

`prepare` tạo cơ sở dữ liệu mẫu mà `tests/database` dùng. Lint cần frontend desktop đã build
(Tauri đọc `apps/desktop/dist`), nên hai dòng trước `lint` đặt cấu hình bằng đường dẫn tuyệt
đối rồi build Vite; chi tiết ở [docs/process/DEVELOPMENT.md](docs/process/DEVELOPMENT.md).
Lệnh `install chromium` chỉ cần chạy một lần trên mỗi máy, để Playwright có trình duyệt chạy test
giao diện.

Thứ tự đầy đủ các bước mà CI chạy nằm trong [.github/workflows/ci.yml](.github/workflows/ci.yml).

## Tiến độ

Chi tiết từng mốc, việc còn lại và cách làm tiếp ở [docs/process/STATUS.md](docs/process/STATUS.md).

| Mốc                 | Nội dung                                                                                                                                                                         | Pull request    |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| Phase 01–15         | Phạm vi sản phẩm, khung ứng dụng, database và cách ly dữ liệu, đăng nhập và phân quyền, doanh nghiệp, vị trí và JD, bộ tiêu chí, ứng viên, hồ sơ ứng tuyển, lưu tệp, tải và xem PDF, trích xuất CV | #1, #2, #4, #7  |
| M0                  | Ổn định sau audit: mã lỗi đúng nghĩa, pool kết nối, CI trên mọi PR                                                                                                               | #10             |
| M1                  | Chấm tay theo tiêu chí, tổng điểm và khuyến nghị chính xác, duyệt dữ kiện có số trang, lịch sử đánh giá                                                                          | #11             |
| M2                  | Hai AI chạy trên máy, khối đề xuất AI, bộ 24 CV phát triển                                                                                                                       | #14, #15, #16   |
| M3 (một phần)       | Màn hình đánh giá chia đôi, đọc PDF Word/Chromium, báo cáo và xuất CSV, dữ liệu mẫu                                                                                              | #17–#23         |
| Nâng cấp sau demo   | Màn chấm gọn, so sánh hồ sơ, sàng lọc lô, gợi ý cần xem lại CV, trợ lý soạn tiêu chí, chấm lại cả lô, dòng thời gian, chấm ẩn danh, kiểm tra công bằng, AI chạy trên GPU           | #24–#35         |
| Còn lại             | Xóa dữ liệu theo yêu cầu, sao lưu và khôi phục, xuất PDF, lô 100 CV và đo tài nguyên, bộ cài Windows và bản portable, hướng dẫn sử dụng                                           | —               |

AI chỉ đề xuất và chưa qua kiểm định độc lập trên tập dữ liệu giữ riêng (chủ dự án quyết định
không làm phần kiểm định này), nên dự án không công bố độ chính xác của AI. Nhân viên luôn là
người quyết định mức điểm.

## Tài liệu

- Đặc tả sản phẩm: [docs/product/PRODUCT_SPEC.md](docs/product/PRODUCT_SPEC.md)
- Thiết kế AI chạy trên máy: [docs/design/M2_LOCAL_AI.md](docs/design/M2_LOCAL_AI.md)
- Đọc PDF và căn cứ: [docs/intelligence/PDF_PARSER_AND_EVIDENCE.md](docs/intelligence/PDF_PARSER_AND_EVIDENCE.md)
- Quy trình phát triển: [docs/process/DEVELOPMENT.md](docs/process/DEVELOPMENT.md)
- Trạng thái và việc còn lại: [docs/process/STATUS.md](docs/process/STATUS.md)
- Ảnh demo: [docs/demo/](docs/demo/)

## Giấy phép

Mã nguồn phát hành theo giấy phép [MIT](LICENSE). Hai mô hình AI có giấy phép riêng: Qwen3.5-4B
(Apache-2.0) và LiquidAI d1-3B (LFM Open License v1.0); xem `contracts/model-manifest.json`.
