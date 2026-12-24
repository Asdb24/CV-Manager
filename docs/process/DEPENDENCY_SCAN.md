# Quét lỗ hổng phụ thuộc

Lần quét này: **24/12/2026**, trên nhánh 0.1.1 (có thêm `tauri-plugin-updater` 2.14.1 và 31 crate đi
kèm). Có bốn thông báo mới so với lần trước (pypdf, tao, vite, semver); lý do chưa nâng nằm ở bảng
dưới.

Lần trước: 13/12/2026, trên `main` tại commit `cb7f99f2` (sau PR #59). Trước nữa, PR #49 (commit
`7c40b9e9`, 09/12/2026) đã nâng mọi gói có bản vá: serde_json, tokio, url, cookie, opentelemetry-api,
certifi, eslint, typescript-eslint và các gói npm dưới eslint và lighthouse.

## Công cụ và kết quả

| Hệ | File khóa | Công cụ | Số gói | Thông báo |
| --- | --- | --- | --- | --- |
| Python | `uv.lock` | OSV (`https://api.osv.dev/v1/querybatch`) | 52 gói từ PyPI | 1 |
| Rust | `apps/desktop/src-tauri/Cargo.lock` | OSV | 437 crate từ crates.io | 5 thông báo cho 4 crate |
| npm, gói chạy cùng ứng dụng | `package-lock.json` | `npm audit --omit=dev` (npm 12.0.2, Node 26.8.2) | 193 gói | 1 |
| npm, đầy đủ | `package-lock.json` | `npm audit` | 516 gói (193 gói chạy, 315 gói dev, 8 gói devOptional) | 2 |

Cách quét Python và Rust: một đoạn Python ngắn đọc `uv.lock` và `Cargo.lock`, gửi danh sách (hệ,
tên gói, phiên bản) tới OSV trong một yêu cầu `querybatch`, rồi đọc chi tiết từng mã thông báo trả
về. Chỉ tên và phiên bản gói được gửi đi. OSV gộp cả cơ sở dữ liệu PyPA (nguồn của pip-audit) và
RustSec (nguồn của cargo audit); pip-audit và cargo audit không được cài trong dự án, và lần quét
này không cài thêm công cụ nào.

## Thông báo tìm thấy và cách xử lý

| Gói | Phiên bản | Mã | Mức | Bản sửa | Xử lý |
| --- | --- | --- | --- | --- | --- |
| pypdf | 7.0.1 | GHSA-vxwm-8m4v-3m2w (CVE-2026-150312) | HIGH | 7.2.0 | Ngoại lệ tạm. PDF có bảng font (CMap) quá lớn làm tốn bộ nhớ. Trước khi pypdf đọc bảng này, `pdf_validation.py` từ chối bảng trên 256 KiB (`_MAX_CMAP_BYTES`). Đo với sáu bảng độc hại đúng 256 KiB: nhiều nhất 14 MiB và 1,6 giây. Nâng pypdf đổi `PARSER_VERSION`, nên cần chạy lại bộ kiểm đọc CV; làm sau bản 0.1.1. |
| tao | 0.37.1 | RUSTSEC-2026-0717 | unsound | 0.37.2 | Ngoại lệ. Chỉ xảy ra trên Linux và BSD khi không mở được màn hình X11; bản Windows không có mã này. |
| vite | 8.3.4 | GHSA-p4f5-76q4-ffq7 | critical | 8.4.6 | Ngoại lệ. Lỗi của máy chủ lập trình khi mở ra mạng. Dự án chỉ mở máy chủ này ở địa chỉ loopback trên máy người lập trình; bộ cài không chứa vite. Không chạy `vite --host`. |
| semver | 7.8.5 | GHSA-rfgr-cjwv-66j6 | moderate | bản sau 7.8.5 | Ngoại lệ. Chỉ có trong công cụ kiểm mã và cây của `apps/web` (tạm dừng), không có trong bộ cài. |
| glib | 0.18.5 | GHSA-wrw7-89jp-8q8g, RUSTSEC-2024-0429 | MODERATE | 0.20.0 | Ngoại lệ. Lỗi không an toàn bộ nhớ ở `VariantStrIter`. glib chỉ nằm trong cây phụ thuộc Linux của tauri (gtk, webkit2gtk); `cargo tree --target x86_64-pc-windows-msvc -i glib` không in gì, nên glib không được build vào bản Windows. Phiên bản glib do tauri chọn; nâng lên 0.20 phải đợi bản tauri dùng gtk-rs mới hơn. |
| proc-macro-error | 1.0.4 | RUSTSEC-2024-0370 | không còn bảo trì | không có | Ngoại lệ. Không phải lỗ hổng trong mã, chỉ là thông báo không còn bảo trì. Đây là macro lúc build của glib-macros và gtk3-macros, cũng chỉ thuộc cây Linux (`cargo tree --target x86_64-pc-windows-msvc -i proc-macro-error` không in gì). |
| chrono | 0.4.45 | RUSTSEC-2026-0543 | không còn bảo trì | không có | Ngoại lệ. Không phải lỗ hổng trong mã. chrono có trong `Cargo.lock` qua tính năng tùy chọn của serde_with, nhưng `cargo tree --target all -i chrono` không in gì: không crate nào được build dùng tới nó. |

## Khi nào quét lại

- Trước khi chạy `release.yml` bằng tay để có bộ cài tải về.
- Sau mỗi lần đổi `uv.lock`, `apps/desktop/src-tauri/Cargo.lock` hoặc `package-lock.json`.

Chưa có bước quét tự động trong CI; nếu thêm sau này thì ghi kết quả vào file này.
