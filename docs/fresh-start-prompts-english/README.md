> Bổ sung 05/11/2026: Phase12 đã được làm rõ theo quyền tài khoản hiện hành và giao diện tham chiếu đã duyệt. Hash của riêng prompt này được cập nhật trong manifest. Các mô tả tiến độ và báo cáo soạn thảo ngày 24/10 bên dưới là hồ sơ có ngày; đọc con trỏ nghiệm thu hiện hành trước khi chạy. Lượt sửa UI này không chạy Phase12 và không thay đổi AI STOP.

# Bộ prompt hiện hành — 38 lượt độc lập

Cập nhật 2026-10-24 cho dự án mới do an cn. Có **38 template đang chờ thực hiện**:35 phase11–45, hai prompt AI và verification B. Roadmap giữ nguyên45 số phase; danh mục không phải kết quả thực thi.

## Bắt đầu từ B

[Bước kế tiếp: verification B — nâng cấp an toàn database phát triển](../fixes/VERIFY_DEVELOPMENT_DATABASE_UPGRADE.md), sau [verification A đã PASS](../verification/supplemental-clean-checkout-a/STATUS.md). Đầu ra tương lai của B: `docs/verification/supplemental-development-database-b/STATUS.md` (chưa tạo), phải có bằng chứng vận hành thật; hiện B là NOT_STARTED/UNVERIFIED. Không suy PASS từ việc đã soạn prompt hoặc tạo con trỏ.

[Repair sáu phát hiện](../phases/PROJECT_AUDIT_REPAIR_STATUS.md) và [Phase10](../phases/PHASE_10_STATUS.md) đã PASS trong phạm vi ghi nhận. Sau B PASS mới chạy riêng [Phase11 — Ứng viên, nguồn hồ sơ và quyền sử dụng](PHASE_11_CANDIDATE_SOURCE_AND_CONSENT.md), sau khi đọc các gate thực tế Phase10, A và B. Phase11–45 vẫn NOT_STARTED/UNVERIFIED; lượt soạn này không chạy B hoặc phase nào.

Mỗi lượt copy toàn bộ một prompt tiếng Anh, không ghép master hoặc nhiều phase và không tự chạy tiếp. [Mục lục](INDEX.md) tách việc đang chờ khỏi hồ sơ lịch sử. [Manifest hiện hành](PROMPT_MANIFEST.json) là danh mục; các con trỏ thực thi quyết định trạng thái thật.

## Nhóm thực hiện và giao Git

Main giao việc hữu ích cho đúng hai helper triển khai, với quyền ghi tệp/database/port/bằng chứng tách biệt. Helper thực sự viết mã, test hoặc sửa lỗi thuộc phạm vi lượt chạy; main tích hợp, kiểm tra, self-review và giữ quyền Git/index, cấu hình cuối, bằng chứng và niêm phong. Với lượt chỉ tài liệu hoặc vận hành B, helper làm việc phù hợp phạm vi đó, không tự mở rộng sang sản phẩm.

Sau khi main và cả hai helper hoàn thành kiểm tra, source đã ổn định và main đã self-review, đúng một tester-reviewer riêng chạy các ca độc lập, gồm ca lỗi phù hợp, trong fixture dùng riêng. Reviewer không sửa source sản phẩm. Tổng cộng đúng ba danh tính ngoài main; giữ nguyên hai helper và reviewer khi sửa/retest. Thiếu năng lực hoặc bằng chứng bắt buộc thì STOP; không tự thay hay thêm agent.

Reviewer chỉ ghi PASS NO BUG khi không còn lỗi đã biết chưa giải quyết trong phạm vi/source/ma trận đã kiểm chứng, kèm giới hạn còn lại. Không coi đây là bảo đảm hết mọi lỗi hoặc thay gate AI. [Chính sách đầy đủ](TEAM_EXECUTION_POLICY.md) là nguồn soạn block; từng prompt phải tự chứa đủ quy tắc. [Addendum cho agent đang chạy](APPLY_TEAM_PROTOCOL_TO_RUNNING_AGENT.md) chỉ áp dụng việc còn lại, giữ kiểm tra hợp lệ và không bịa lịch sử nhân sự.

Main phải commit/push đúng artifact đã review vào repository PRIVATE sau nghiệm thu và kiểm tra bằng chứng, kể cả B với báo cáo đã loại dữ liệu nhạy cảm. Phase34/40 có thể cần candidate commit/push sau local checks, self-review và cùng reviewer duyệt candidate để chạy checkpoint hosted đã được cấp quyền; reviewer đó đóng kết quả remote trước PASS cuối. Ghi branch và remote SHA chính xác; phiếu giao Git nằm ngoài hồ sơ đã niêm phong. Giữ nguyên câu kết gate từng prompt; PASS cuối cần cả nghiệm thu của lượt và Git delivery đã xác minh.

## Hai prompt AI trước Phase16

[AI A — Cập nhật hợp đồng và phát triển candidate](PREP_AI_CANDIDATE_DEVELOPMENT.md) và [AI B — Nghiệm thu candidate](PREP_AI_CANDIDATE_QUALIFICATION.md) là hai lượt riêng, có thể thực hiện trước16 theo điều kiện riêng; không đồng thời sửa chung source/database. AI B cần A PASS và FROZEN_CANDIDATE. Phase16 cần15 PASS và qualification hiện hành đúng định nghĩa cho cả ba vai trò. AI qualification vẫn STOP; diagnostic, documentary hoặc reviewer PASS không thay thế. AI B khác verification B của database.

## 35 phase đang chờ

Tên dưới đây lấy đầy đủ từ title_vi trong manifest. Mỗi dòng mở đúng một prompt; không đổi số, tên tệp hoặc nội dung triển khai/chấm điểm.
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

## Phân vai và điểm số

E5 tìm bằng chứng; d1 chọn mức1–5/Unknown, phân loại thông tin cần xác minh và đề xuất theo chính sách; Qwen3-1.7B GGUF Q8_0 thử nghiệm viết tóm tắt, giải thích và câu hỏi tiếng Việt. Tất cả local, không API AI ngoài. [Model Qwen chính thức](https://huggingface.co/Qwen/Qwen3-1.7B-GGUF) phải được khóa revision/checksum/tokenizer/chat template/runtime khi thử; tên model không chứng minh chạy tốt trên máy.

Điểm trên thang5 = tổng(trọng số × mức đạt)/tổng trọng số, trọng số tổng100, số học chính xác, half-up một lần đến2 chữ số thập phân. Tiêu chí có trọng số chưa xác định thì chưa có điểm tổng. Ngưỡng “loại / xem xét / tốt” là chính sách có phiên bản do nhân viên duyệt; xét ranh giới trên số chính xác trước làm tròn. Thiếu chính sách hoặc mâu thuẫn thì chờ xem xét. AI không tự tuyển/loại, không đổi pipeline hoặc công bố; nhân viên quyết định. Lý do mức chưa tối đa gắn tiêu chí và bằng chứng; cảnh báo không tự trừ điểm.

Sinh nội dung tự động sau chấm nhưng có trạng thái/tác vụ riêng: lỗi viết giữ nguyên điểm hợp lệ và cho thử lại. Câu chữ có thể khác giữa lần chạy, còn mức đạt/điểm/đề xuất và ý nghĩa có căn cứ phải nhất quán. Nội dung không có nguồn bị giữ lại để kiểm tra. Không dùng mẫu cố định để giả kết quả LLM hoặc hardcode ngành nghề/câu hỏi/ngưỡng trong mã.

## Ngành nghề, tài nguyên và giới hạn

JD, rubric, năng lực, kiến thức và chính sách là dữ liệu có nguồn, phiên bản, giấy phép và người duyệt. Sáu nhóm nghiệm thu: IT; kế toán–tài chính; kinh doanh; nhân sự–hành chính; marketing; kỹ thuật–sản xuất. Ngành chưa kiểm chứng phải nói rõ; không cam kết hiểu mọi ngành.

Trần mới4 GiB cho tổng tiến trình AI và hỗ trợ, kể cả nạp/chuyển/dỡ model. Ưu tiên CPU và nạp lần lượt; không cần GPU ở máy nhận.90 giây cho assessment,120 giây cho tác vụ viết đầy đủ mỗi CV; báo riêng thời gian chờ/nạp/xử lý/dọn dẹp và toàn bộ thời gian thực tế.100 CV dùng hàng đợi có giới hạn, không100 inference cùng lúc. Phải đo lại trên ứng dụng và hai artifact.

AI B giữ ít nhất49 trường hợp với29 regression và20 đánh giá chưa dùng, phủ sáu nhóm; thêm ca nếu cần. Mỗi ca6 quan sát candidate gồm sinh nội dung và2 reference d1 thật, tối thiểu294/98; không tính đó là số CV độc lập. Reference9 GiB vẫn DEFERRED_NOT_APPROVED;4 GiB runtime không duyệt việc vượt trần/chuyển máy. Thiếu tài nguyên, quyền, chất lượng hoặc ma trận trong thời gian được phép thì STOP. Không tune sau khi nhìn tập nghiệm thu.

## Chất lượng, lịch sử và metadata

Giữ bảng yêu cầu–bằng chứng, kiểm tra kiểu dữ liệu, lỗi an toàn theo trường, transaction/retry và kiểm tra tác động trên source thực tế. UI dùng design-taste-frontend và các kiểm tra tiếng Việt/bàn phím/viewport bắt buộc. Không hardcode vận hành, cấu hình chuyển ngầm, kết quả giả hoặc sửa migration đã áp dụng. Không đổi quyền, tenant, audit, lịch sử và erasure.

Giữ restore12, pipeline20, payload34, build40, offline41, HTTPS42 và đo chất lượng44. Website chỉ công bố kết quả sau nhân viên duyệt và server commit; giữ riêng standalone/server và các giới hạn hiện hành.

[Danh mục lịch sử giữ nguyên](INDEX.md#ho-so-lich-su) gồm Phase01–10, bảy preparation đã nghỉ, fixes đã đóng và A. [Coverage](COVERAGE_MATRIX.md), [kiểm tra tài liệu](PROMPT_VALIDATION.json), [review](PROMPT_REVIEW.md) và [nguồn](SOURCES.md) là hồ sơ có phạm vi/ngày riêng; việc sửa hướng dẫn không tạo PASS mới.

Metadata dự án: PRIVATE [Asdb24/CV-Manager](https://github.com/Asdb24/CV-Manager). Link này không phải endpoint ứng dụng hay vị trí nối nội dung. Backup trước lượt sửa: C:/Users/DHTT/.codex/backups/prompt-team-update-20261024T054907280595Z; giữ nguyên backup. Main kiểm tra tích hợp rồi cùng reviewer nghiệm thu; support agent này không chạy heavy tests hoặc giao Git.

Các liên kết tới lịch sử, status, roadmap và bằng chứng ngoài prompt packet là **local-context evidence**: dùng để đối chiếu trong checkout hiện tại, không bảo đảm đã được publish trên Git. Các liên kết giữa tệp bên trong prompt packet phải phân giải được.

Riêng lượt soạn hiện tại, main chỉ publish prompt packet đã review và projection phần amendment mới của AGENTS.md; không cuốn theo phần normative đang dirty trước đó. Giữ nguyên prefix AGENTS.md trong worktree và phần staged không thuộc lượt này; nếu không tách được projection an toàn thì delivery STOP.
