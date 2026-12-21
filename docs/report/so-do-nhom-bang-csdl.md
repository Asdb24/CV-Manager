# Sơ đồ các nhóm bảng chính trong cơ sở dữ liệu PostgreSQL 18

Sơ đồ gom các nhóm bảng tiêu biểu trong 100 bảng của schema `cv` qua 62 migration (59 bảng đầu ghi nhận trong `DATA_DICTIONARY.md` tới `0019` và 41 bảng thêm từ `0020` tới `0062`), nhấn mạnh ranh giới tách biệt giữa điểm chính thức và đề xuất AI cùng lớp bảo vệ RLS bắt buộc.

```mermaid
flowchart TB
    subgraph roles["4 vai trò chính và lớp bảo vệ"]
        R1["cv_migrator (chủ schema, chạy 62 migration)"]
        R2["cv_guard (NOLOGIN, sở hữu các hàm SECURITY DEFINER)"]
        R3["cv_runtime (tài khoản ít quyền của API)"]
        R4["cv_public (NOLOGIN ở bản cài offline, chỉ gọi hàm công khai được cấp phép)"]
        RLS["FORCE ROW LEVEL SECURITY bắt buộc trên mọi bảng"]
    end

    subgraph core["Nhóm tổ chức, tài khoản và tuyển dụng"]
        Org[("Tổ chức & xác thực: cv.agency, cv.staff_user, cv.membership, cv.staff_session, cv.auth_installation, cv.auth_session, cv.auth_audit")]
        Recruit[("Tuyển dụng, bộ tiêu chí & lô sàng lọc: cv.company, cv.position, cv.jd_version, cv.rubric_version, cv.rubric_criterion, cv.rubric_definition, cv.recommendation_policy_version, cv.screening_run")]
        Org --> Recruit
    end

    subgraph cand["Nhóm ứng viên, phạm vi riêng tư và tài liệu CV"]
        Scope[("Ứng viên & riêng tư: cv.candidate, cv.privacy_scope, cv.policy_version, cv.policy_revocation")]
        App[("Hồ sơ, CV & mục sàng lọc: cv.application, cv.stage_event, cv.staff_pdf_upload, cv.staff_pdf_extraction, cv.fact_review, cv.screening_item")]
        Scope -->|"ON DELETE CASCADE theo privacy_scope"| App
    end

    subgraph boundary["Ranh giới tách biệt điểm chính thức và đề xuất AI"]
        Official[("Điểm chính thức (nhân viên lưu): cv.assessment, cv.assessment_rating, cv.assessment_evidence")]
        AI[("Đề xuất AI & công bằng (chỉ tham khảo): cv.ai_assessment_job, cv.ai_assessment_proposal, cv.fairness_check")]
        Official -.->|"ai_proposal_id tùy chọn (AI không tự ghi cv.assessment)"| AI
    end

    subgraph governance["Nhóm xóa dữ liệu, hàng rào riêng tư, kiểm toán và nội bộ"]
        Erase[("Xóa & hàng rào riêng tư: cv.erasure_request, cv.erasure_file, cv.privacy_fence (không khóa ngoại, chống hồi sinh khi khôi phục), cv.audit_event")]
        Internal[("Hộp thư nội bộ & thông báo: cv.support_thread, cv.support_message, cv.center_announcement, cv.support_deleted_key")]
    end

    R3 -->|"gọi hàm SECURITY DEFINER: mọi thao tác ghi và đọc các bảng không cấp SELECT"| R2
    R3 -->|"SELECT trực tiếp trên một số bảng, RLS lọc theo tenant và phạm vi của phiên"| RLS
    R2 -->|"hàm tự kiểm phiên và quyền"| RLS
    RLS --> core
    RLS --> cand
    Recruit --> App
    App --> Official
    App --> AI
    Scope -.->|"xóa vĩnh viễn / rút đồng ý ghi nhận vào hàng rào"| Erase
    App -.->|"tin gắn hồ sơ xóa theo privacy_scope"| Internal
```

Nguồn:

- `README.md` (mục "Cách hệ thống hoạt động" và "Bảo mật và quyền riêng tư")
- `docs/database/DATABASE_DESIGN.md` (mục "Relationships and identity", "Authority and transaction map", "Retention and deletion map", "Privacy fence (0059)")
- `docs/database/DATA_DICTIONARY.md` (59 bảng tới migration `0019`)
- `docs/architecture/PACKAGING.md` (mục 4 và mục 11)
- `packages/foundation/src/cv_foundation/database.py` (`_verify_role`, `database_readiness`)
- `apps/api/migrations/versions/` (62 migration `0001`..`0062`, tiêu biểu `apps/api/migrations/versions/0001_core.sql`, `apps/api/migrations/versions/0022_company_api.sql`, `apps/api/migrations/versions/0025_position_jd.sql`, `apps/api/migrations/versions/0026_rubric_authoring.sql`, `apps/api/migrations/versions/0036_candidate_consent.sql`, `apps/api/migrations/versions/0040_staff_role_business.sql`, `apps/api/migrations/versions/0043_document_storage.sql`, `0048`, `0052`, `0054`, `0057`, `0059`, `0061`, `0062`)
