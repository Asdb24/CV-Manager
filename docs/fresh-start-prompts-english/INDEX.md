# Mục lục — 38 template hiện hành

Cập nhật 2026-10-24:35 phase11–45 + hai prompt AI + một verification B. Roadmap vẫn45 phase; giữ riêng hồ sơ lịch sử, không coi các tệp đã thực hiện là việc cần chạy lại.

## Chạy B trước, rồi riêng Phase11

1. Đọc [repair hiện tại — PASS](../phases/PROJECT_AUDIT_REPAIR_STATUS.md), [Phase10 — PASS](../phases/PHASE_10_STATUS.md) và [verification A — PASS](../verification/supplemental-clean-checkout-a/STATUS.md).
2. Copy toàn bộ [verification B — nâng cấp an toàn database phát triển](../fixes/VERIFY_DEVELOPMENT_DATABASE_UPGRADE.md). Đầu ra tương lai: `docs/verification/supplemental-development-database-b/STATUS.md` (chưa tạo). B vẫn NOT_STARTED/UNVERIFIED cho đến khi có bằng chứng vận hành thật; đường dẫn này dành cho kết quả, không phải prompt.
3. Sau B PASS, cung cấp riêng [Phase11](PHASE_11_CANDIDATE_SOURCE_AND_CONSENT.md) với các gate thực tế Phase10, A và B. Không tự bắt đầu successor.

Mỗi lượt một prompt đầy đủ, không ghép master. [Chính sách team](TEAM_EXECUTION_POLICY.md) là nguồn cho block độc lập trong từng prompt; [addendum đang chạy](APPLY_TEAM_PROTOCOL_TO_RUNNING_AGENT.md) chỉ áp dụng phần việc còn lại. Đúng hai helper thực sự triển khai/test/sửa lỗi với quyền ghi riêng; main tích hợp và self-review rồi đúng một tester-reviewer độc lập kiểm tra ca phù hợp. Giữ ba danh tính ngoài main khi sửa/retest; thiếu điều kiện bắt buộc thì STOP.

PASS NO BUG chỉ nghĩa không còn lỗi đã biết trong phạm vi/source đã kiểm chứng. Giữ nguyên các gate riêng; không dùng nhãn review thay AI qualification. Mọi lượt cần Git delivery cuối do main thực hiện, kể cả B chỉ giao báo cáo sạch. Phase34/40 cho phép candidate commit/push đã review sau local checks/self-review để chạy hosted checkpoint đúng quyền, rồi cùng reviewer kiểm tra kết quả remote trước PASS cuối.

## Hai prompt AI

| Lượt | Mở và copy prompt đầy đủ | Điều kiện |
|---|---|---|
| AI A | [Cập nhật hợp đồng và phát triển candidate](PREP_AI_CANDIDATE_DEVELOPMENT.md) | Checkpoint hợp đồng và các giới hạn của prompt |
| AI B | [Nghiệm thu candidate](PREP_AI_CANDIDATE_QUALIFICATION.md) | AI A PASS + FROZEN_CANDIDATE |

Hai lượt AI có thể chạy riêng trước16; không sửa chung worktree/database đồng thời. Phase16 cần15 PASS và current exact-definition qualification PASS đủ ba vai trò. AI vẫn STOP; reference9GiB vẫn DEFERRED_NOT_APPROVED. AI B không phải verification B của database.

## 35 phase — NOT_STARTED/UNVERIFIED

Tên đầy đủ lấy từ manifest. Tiền điều kiện phải đọc từ bằng chứng hiện hành và toàn bộ prompt.
| Phase | Tên đầy đủ theo manifest — mở và copy | Tiền điều kiện |
|---|---|---|
| 11 | [Ứng viên, nguồn hồ sơ và quyền sử dụng](PHASE_11_CANDIDATE_SOURCE_AND_CONSENT.md) | Phase10 PASS + A PASS + B PASS; chạy riêng |
| 12 | [Application, trạng thái và khôi phục nghiệp vụ](PHASE_12_APPLICATION_AND_STAGE_VERTICAL_SLICE.md) | Phase trước PASS |
| 13 | [Lưu tài liệu được bảo vệ](PHASE_13_PROTECTED_DOCUMENT_STORAGE.md) | Phase trước PASS |
| 14 | [Upload và xem PDF trong app](PHASE_14_PDF_UPLOAD_AND_PREVIEW.md) | Phase trước PASS |
| 15 | [Parser PDF và bằng chứng](PHASE_15_PDF_PARSING_AND_EVIDENCE.md) | Phase trước PASS |
| 16 | [Dữ kiện, gói offline và kết nối AI tối thiểu](PHASE_16_FACT_REVIEW_AND_AI_INPUT.md) | Phase15 PASS + AI qualification hiện hành PASS đủ ba vai trò |
| 17 | [Engine AI chấm tiêu chí và tổng hợp điểm](PHASE_17_EXACT_SCORING_ENGINE.md) | Phase trước PASS |
| 18 | [API đánh giá, lịch sử và sử dụng lại an toàn](PHASE_18_EVALUATION_API_AND_REUSE.md) | Phase trước PASS |
| 19 | [Giải thích tiếng Việt từ bằng chứng](PHASE_19_VIETNAMESE_EXPLANATIONS.md) | Phase trước PASS |
| 20 | [UI đánh giá và pipeline tuyển dụng](PHASE_20_EVALUATION_AND_PIPELINE_UI.md) | Phase trước PASS |
| 21 | [Hoàn thiện tiến trình AI trên Windows](PHASE_21_WINDOWS_LOCAL_AI_PROCESS.md) | Phase trước PASS |
| 22 | [E5 truy xuất đoạn bằng chứng liên quan](PHASE_22_AI_SEMANTIC_EVIDENCE_RETRIEVAL.md) | Phase trước PASS |
| 23 | [d1 phân loại thông tin cần xác minh](PHASE_23_AI_INFORMATION_TO_VERIFY.md) | Phase trước PASS |
| 24 | [Câu hỏi phỏng vấn tiếng Việt theo hồ sơ](PHASE_24_VIETNAMESE_INTERVIEW_QUESTIONS.md) | Phase trước PASS |
| 25 | [Review AI, đồng bộ kết quả và duyệt công bố](PHASE_25_ADVISORY_ATTACHMENT_AND_REVIEW.md) | Phase trước PASS |
| 26 | [Đăng và gỡ tin từ app Windows](PHASE_26_CONNECTED_JOB_PUBLICATION.md) | Phase trước PASS |
| 27 | [Website tuyển dụng và chi tiết công việc](PHASE_27_PUBLIC_JOB_SEARCH_AND_DETAIL.md) | Phase trước PASS |
| 28 | [Nộp CV, tra cứu riêng tư và xem kết quả](PHASE_28_PUBLIC_PDF_APPLICATION_AND_RECEIPT.md) | Phase trước PASS |
| 29 | [Inbox nhận CV và tải gói offline tự động](PHASE_29_CONNECTED_INBOX_AND_INTAKE_REVIEW.md) | Phase trước PASS |
| 30 | [Tìm kiếm và thống kê cơ bản](PHASE_30_REPORTS_AND_STATISTICS.md) | Phase trước PASS |
| 31 | [Xuất báo cáo CSV và PDF](PHASE_31_CSV_AND_PDF_EXPORTS.md) | Phase trước PASS |
| 32 | [Corpus tổng hợp và batch 100 CV](PHASE_32_SYNTHETIC_IMPORT_AND_BATCH.md) | Phase trước PASS |
| 33 | [Nghiệm thu E2E môi trường phát triển](PHASE_33_DEVELOPMENT_END_TO_END_ACCEPTANCE.md) | Phase trước PASS |
| 34 | [Payload model/runtime và workflow chuẩn bị](PHASE_34_HOSTED_PAYLOAD_RECIPES.md) | Phase trước PASS |
| 35 | [Rust quản lý runtime và tiến trình riêng](PHASE_35_PRIVATE_RUNTIME_PROCESS_SUPERVISION.md) | Phase trước PASS |
| 36 | [Bootstrap local và cầu nối HTTP native](PHASE_36_NATIVE_LOCAL_BOOTSTRAP_AND_HTTP_BRIDGE.md) | Phase trước PASS |
| 37 | [Session Windows, connected và xử lý offline](PHASE_37_CONNECTED_NATIVE_SESSIONS_AND_LOCAL_AI.md) | Phase trước PASS |
| 38 | [Sao lưu và khôi phục đầy đủ](PHASE_38_BACKUP_RESTORE_AND_ERASURE_RECONCILIATION.md) | Phase trước PASS |
| 39 | [Nâng cấp an toàn và cấu hình server Oracle](PHASE_39_UPGRADE_AND_SERVER_DEPLOYMENT_CONFIGURATION.md) | Phase trước PASS |
| 40 | [GitHub Actions build installer và portable](PHASE_40_HOSTED_INSTALLER_AND_PORTABLE_BUILD.md) | Phase trước PASS |
| 41 | [Nghiệm thu Windows sạch và chuyển máy](PHASE_41_CLEAN_OFFLINE_WINDOWS_QUALIFICATION.md) | Phase trước PASS |
| 42 | [Triển khai và nghiệm thu HTTPS trên Oracle](PHASE_42_APPROVED_HTTPS_CONNECTED_QUALIFICATION.md) | Phase trước PASS |
| 43 | [Bảo mật, quyền và xóa dữ liệu](PHASE_43_SECURITY_PRIVACY_AND_ERASURE_QUALIFICATION.md) | Phase trước PASS |
| 44 | [Đo hiệu năng, RAM và chất lượng AI](PHASE_44_RESOURCE_AND_AI_QUALITY_MEASUREMENTS.md) | Phase trước PASS |
| 45 | [Nghiệm thu cuối và bàn giao](PHASE_45_FINAL_ACCEPTANCE_AND_HANDOFF.md) | Phase trước PASS |

<a id="ho-so-lich-su"></a>

## Hồ sơ lịch sử

[Phase01–08 và tham chiếu các prompt đã thực hiện](../phases/PHASE_INDEX.md), [roadmap45 phase](../architecture/PHASE_ROADMAP.md), [Phase09](PHASE_09_POSITION_RUBRIC_API.md) và [Phase10](PHASE_10_RUBRIC_AND_RATING_DEFINITIONS.md) được giữ nguyên. Trạng thái trong hồ sơ thực thi có phạm vi/ngày riêng; không khởi động lại Phase09 repair hoặc Phase10 từ mục lục này.

Bảy preparation đã nghỉ, chỉ để tra cứu:
- [DIAGNOSE_D1_AND_REPAIR_MEMORY_OBSERVER.md](DIAGNOSE_D1_AND_REPAIR_MEMORY_OBSERVER.md)
- [FIX_BEFORE_PHASE_09_EVIDENCE_INTEGRITY.md](FIX_BEFORE_PHASE_09_EVIDENCE_INTEGRITY.md)
- [PREP_02_PRODUCT_CONTRACT_AMENDMENT.md](PREP_02_PRODUCT_CONTRACT_AMENDMENT.md)
- [PREP_03_E5_D1_FEASIBILITY.md](PREP_03_E5_D1_FEASIBILITY.md)
- [PREP_03_REQUALIFICATION_V2.md](PREP_03_REQUALIFICATION_V2.md)
- [REPAIR_PREP_03_E5_D1_DIAGNOSTICS.md](REPAIR_PREP_03_E5_D1_DIAGNOSTICS.md)
- [UNBLOCK_CORE_PHASES_09_TO_15.md](UNBLOCK_CORE_PHASES_09_TO_15.md)

Fixes và verification đã đóng, giữ nguyên:
- [../fixes/FIX_BEFORE_PHASE_10_AUDIT_FINDINGS.md](../fixes/FIX_BEFORE_PHASE_10_AUDIT_FINDINGS.md)
- [../fixes/FIX_BEFORE_PHASE_11_RUBRIC_SQL_VALIDATION.md](../fixes/FIX_BEFORE_PHASE_11_RUBRIC_SQL_VALIDATION.md)
- [../fixes/FIX_PHASE_09_STRICT_DATES_AND_SAFE_FIELD_ERRORS.md](../fixes/FIX_PHASE_09_STRICT_DATES_AND_SAFE_FIELD_ERRORS.md)
- [../fixes/VERIFY_CLEAN_CHECKOUT_TEST_EXECUTION.md](../fixes/VERIFY_CLEAN_CHECKOUT_TEST_EXECUTION.md)

[Repair sáu phát hiện](../phases/PROJECT_AUDIT_REPAIR_STATUS.md) và [verification A](../verification/supplemental-clean-checkout-a/STATUS.md) giữ PASS thực tế cùng phạm vi, reviewer và bằng chứng gốc. Các mất mát/lỗi lịch sử vẫn công khai theo hồ sơ; không làm mới baseline hoặc bịa review hồi tố.

[Manifest hiện hành](PROMPT_MANIFEST.json) · [README](README.md) · [Coverage](COVERAGE_MATRIX.md) · [Kiểm tra tài liệu](PROMPT_VALIDATION.json) · [Review](PROMPT_REVIEW.md) · [Nguồn](SOURCES.md).

Metadata dự án: PRIVATE [Asdb24/CV-Manager](https://github.com/Asdb24/CV-Manager). Lượt soạn này không chạy B, phase, AI, heavy tests hoặc Git delivery; main kiểm tra và reviewer nghiệm thu riêng.

Các liên kết tới lịch sử, status, roadmap và bằng chứng ngoài prompt packet là **local-context evidence**: dùng để đối chiếu trong checkout hiện tại, không bảo đảm đã được publish trên Git. Các liên kết giữa tệp bên trong prompt packet phải phân giải được.

Riêng lượt soạn hiện tại, main chỉ publish prompt packet đã review và projection phần amendment mới của AGENTS.md; không cuốn theo phần normative đang dirty trước đó. Giữ nguyên prefix AGENTS.md trong worktree và phần staged không thuộc lượt này; nếu không tách được projection an toàn thì delivery STOP.
