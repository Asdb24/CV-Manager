# Sơ đồ luồng xử lý một CV qua hai mô hình AI cục bộ

Sơ đồ mô tả luồng xử lý một CV PDF từ lúc nạp tới khi nhân viên xác nhận hoặc sửa điểm chính thức. Hai mô hình AI chạy tuần tự trên máy cục bộ và chỉ tạo đề xuất tham khảo, không tự ghi điểm.

```mermaid
flowchart TD
    PDF["Nạp CV PDF"] --> Extract["pypdf lấy lớp chữ (không OCR) và bỏ trang nghi giấu chữ"]
    Extract --> Redact["Che liên hệ, tên đầu CV và dòng thuộc tính cá nhân thành [đã ẩn]"]
    Redact --> Queue["cv.ai_assessment_job (AiJobRunner, hàng đợi arrival hoặc keyword kr-v2)"]
    Queue --> AI1["AI 1: Qwen3.5-4B (JSON GBNF, tối đa 3 trích dẫn/tiêu chí, không chấm điểm)"]
    AI1 --> Verify["Kiểm nguyên văn NFC+ws-collapse và định vị số trang"]
    Verify -->|"Không còn trích dẫn hợp lệ"| Unknown["Đặt 'Chưa rõ' (không gọi AI 2)"]
    Verify -->|"Có trích dẫn hợp lệ"| AI2["AI 2: LiquidAI d1-3B (/v1/systemone, p >= 0,40, margin >= 0,10, chỉ DECLARED trần mức 2)"]
    AI2 -->|"p < 0,40 hoặc margin < 0,10"| Unknown
    AI2 -->|"Đạt ngưỡng"| Proposal[("Lưu riêng cv.ai_assessment_proposal (chỉ thêm)")]
    Unknown --> Proposal
    Proposal --> Staff["Nhân viên xác nhận hoặc sửa mức (SQL/API bắt buộc override_reason; giao diện cho bỏ trống và tự điền lý do sửa hoặc câu mặc định)"]
    Staff --> Official[("cv.assessment qua assessment_write_v3 (API tính tổng bằng phân số chính xác)")]
```

Lưu ý bắt buộc:

- **AI chưa qua kiểm định độc lập (quyết định 08/12/2026)**; đề xuất của AI chỉ để tham khảo và không có số liệu độ chính xác công bố.
- Toàn bộ **dữ liệu CV là dữ liệu tổng hợp**; repository không chứa CV của người thật.

Nguồn:

- `README.md` (mục "Bài toán và cách làm", "Đường đi của một CV qua AI", "Giới hạn")
- `docs/architecture/DATA_FLOW.md` (mục "Windows-local advice contract")
- `docs/product/LOCAL_AI_CONTRACT.md` (mục 1, 2, 3)
- `docs/design/M2_LOCAL_AI.md` (quyết định 8, 10; mục "Database (migration 0052_ai_proposal)"; mục 22, 24)
- `docs/product/DEFERRED_SCOPE.md` (mục "Owner scope decisions (2026-12-01 and 2026-12-08)" và "Keyword queue order (2026-12-17)")
- `apps/api/migrations/versions/0052_ai_proposal.sql` (`assessment_write_v3`)
- `apps/desktop/src/applications/review/criterion-row.tsx` và `apps/desktop/src/applications/review/draft.ts` (`DEFAULT_OVERRIDE_REASON`)
