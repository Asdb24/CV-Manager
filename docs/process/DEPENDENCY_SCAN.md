# Quét lỗ hổng phụ thuộc

Lần quét này: **13/12/2026**, trên `main` tại commit `cb7f99f2` (sau PR #59). Không đổi phụ thuộc
nào trong lần quét này.

Lần trước: PR #49 (commit `7c40b9e9`, 09/12/2026) đã nâng mọi gói có bản vá: serde_json, tokio,
url, cookie, opentelemetry-api, certifi, eslint, typescript-eslint và các gói npm dưới eslint và
lighthouse. Khi đó còn lại glib 0.18 (chỉ Linux) và hai crate bị đánh dấu không còn bảo trì; lần
quét này thấy đúng những thông báo đó, không có thông báo mới.

## Công cụ và kết quả

| Hệ | File khóa | Công cụ | Số gói | Thông báo |
| --- | --- | --- | --- | --- |
| Python | `uv.lock` | OSV (`https://api.osv.dev/v1/querybatch`) | 52 gói từ PyPI | 0 |
| Rust | `apps/desktop/src-tauri/Cargo.lock` | OSV | 406 crate từ crates.io | 4 thông báo cho 3 crate (bảng dưới) |
| npm, gói chạy cùng ứng dụng | `package-lock.json` | `npm audit --omit=dev` (npm 12.0.2, Node 26.8.2) | 197 gói | 0 |
| npm, đầy đủ | `package-lock.json` | `npm audit` | 520 gói (197 gói chạy, 315 gói dev, 8 gói devOptional) | 0 |

Cách quét Python và Rust: một đoạn Python ngắn đọc `uv.lock` và `Cargo.lock`, gửi danh sách (hệ,
tên gói, phiên bản) tới OSV trong một yêu cầu `querybatch`, rồi đọc chi tiết từng mã thông báo trả
về. Chỉ tên và phiên bản gói được gửi đi. OSV gộp cả cơ sở dữ liệu PyPA (nguồn của pip-audit) và
RustSec (nguồn của cargo audit); pip-audit và cargo audit không được cài trong dự án, và lần quét
này không cài thêm công cụ nào.

## Thông báo tìm thấy và cách xử lý

| Crate | Phiên bản | Mã | Mức | Bản sửa | Xử lý |
| --- | --- | --- | --- | --- | --- |
| glib | 0.18.5 | GHSA-wrw7-89jp-8q8g, RUSTSEC-2024-0429 | MODERATE | 0.20.0 | Ngoại lệ. Lỗi không an toàn bộ nhớ ở `VariantStrIter`. glib chỉ nằm trong cây phụ thuộc Linux của tauri (gtk, webkit2gtk); `cargo tree --target x86_64-pc-windows-msvc -i glib` không in gì, nên glib không được build vào bản Windows. Phiên bản glib do tauri chọn; nâng lên 0.20 phải đợi bản tauri dùng gtk-rs mới hơn. |
| proc-macro-error | 1.0.4 | RUSTSEC-2024-0370 | không còn bảo trì | không có | Ngoại lệ. Không phải lỗ hổng trong mã, chỉ là thông báo không còn bảo trì. Đây là macro lúc build của glib-macros và gtk3-macros, cũng chỉ thuộc cây Linux (`cargo tree --target x86_64-pc-windows-msvc -i proc-macro-error` không in gì). |
| chrono | 0.4.45 | RUSTSEC-2026-0543 | không còn bảo trì | không có | Ngoại lệ. Không phải lỗ hổng trong mã. chrono có trong `Cargo.lock` qua tính năng tùy chọn của serde_with, nhưng `cargo tree --target all -i chrono` không in gì: không crate nào được build dùng tới nó. |

Python và npm không có thông báo nào.

## Khi nào quét lại

- Trước khi chạy `release.yml` bằng tay để có bộ cài tải về.
- Sau mỗi lần đổi `uv.lock`, `apps/desktop/src-tauri/Cargo.lock` hoặc `package-lock.json`.

Chưa có bước quét tự động trong CI; nếu thêm sau này thì ghi kết quả vào file này.
