# Sơ đồ kiến trúc tiến trình ứng dụng desktop

Sơ đồ mô tả cây tiến trình cục bộ trên Windows 11 của bản cài đặt độc lập (offline): cơ sở dữ liệu, API và mô hình AI chỉ nghe trên địa chỉ nội bộ `127.0.0.1` và dừng theo khi đóng cửa sổ.

```mermaid
flowchart TD
    subgraph host["Vỏ desktop Windows 11"]
        Shell["agency-cv-shell.exe (Rust / Tauri 2, Windows Job Object)"]
        UI["Giao diện React (WebView2 Evergreen)"]
        Shell --- UI
    end

    Run["python -m cv_api.standalone run (trình giám sát vòng đời)"]
    PG[("postgres.exe (PostgreSQL 18, nghe 127.0.0.1)")]
    API["python -m cv_api.standalone serve (FastAPI, nghe 127.0.0.1)"]
    LLM["llama-server.exe (loopback, 1 mô hình mỗi lúc)"]

    Shell -->|"stdin: PROOF / STOP; stdout: JSON"| Run
    Run -->|"pg_ctl start / stop"| PG
    Run -->|"khởi động và giám sát"| API
    UI <-->|"HTTP 127.0.0.1 (origin http://tauri.localhost)"| API
    API -->|"SCRAM-SHA-256 qua 127.0.0.1 (cv_runtime)"| PG
    API -->|"AiJobRunner và Supervisor (bearer token 32 byte, trần 5 GiB)"| LLM
```

Nguồn:

- `README.md` (mục "Cách hệ thống hoạt động")
- `docs/architecture/PACKAGING.md` (mục 2, 4, 5, 6, 9)
- `docs/architecture/ARCHITECTURE.md` (mục "Current modules" và "Local AI runtime (M2)")
- `docs/product/LOCAL_AI_CONTRACT.md` (mục 3)
