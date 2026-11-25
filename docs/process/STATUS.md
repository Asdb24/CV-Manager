# Trạng thái lộ trình 6 tuần

Cập nhật 25/11/2026. Kế hoạch gốc: 30 phase còn lại (16–45) gộp thành 6 mốc M0–M5, hai AI
local, quy trình gọn (xem [DEVELOPMENT.md](DEVELOPMENT.md)). Đọc file này trước khi làm tiếp.

## Đã xong

### M0 – Ổn định (PR #10, đã merge vào `main` ngày 19/11/2026)

- Phân loại mã HTTP tập trung ở `apps/api/src/cv_api/errors.py`. Phiên chết trả 401; thiếu
  quyền trả 403 và giữ phiên; mã chưa phân loại trả 500, không còn 503 "thử lại".
- Pool kết nối `psycopg-pool`; kiểm tra chính sách auth không còn chạy mỗi request; Argon2
  chạy ngoài transaction; migration 0046 (index tìm kiếm) và 0047 (khóa phiên dùng chung).
- Worker không chết sau một exception. Sửa các lỗi frontend P1/P2 trong audit.
- CI thật trên mọi PR (`.github/workflows/ci.yml`, Windows, PostgreSQL 18.6).
- Thẻ kiểm định AI gọn: [AI_QUALIFICATION.md](AI_QUALIFICATION.md).
- Chạy ứng dụng ở máy bằng hai lệnh: `scripts/dev_stack.py` và `scripts/dev_seed.py`.
- Đăng nhập khi đã đủ số phiên trả 409 `AUTH_SESSION_LIMIT` kèm hướng dẫn, thay cho 401 sai
  nghĩa.

### M1 – Lõi đánh giá không cần AI (PR #11, đã merge vào `main` ngày 19/11/2026)

- Công cụ tính điểm chính xác `packages/foundation/src/cv_foundation/scoring.py`: thang 1–5,
  "Chưa rõ" không bao giờ thành 0, làm tròn một lần, thứ tự ưu tiên của chính sách.
- Migration 0048: bảng `cv.assessment` và `cv.assessment_rating`, chỉ thêm không sửa, mỗi lần
  sửa là một phiên bản mới có lý do. SQL tự kiểm lại tổng điểm do Python tính.
- API `GET/POST /staff/v1/applications/{id}/assessments`. `POST .../ai-assessments` trả 503
  `AI_UNAVAILABLE` cho tới khi có M2.
- Màn hình chấm điểm trong hồ sơ ứng tuyển: chọn mức theo từng tiêu chí, xác nhận căn cứ,
  tổng và khuyến nghị do máy chủ tính, lịch sử, so sánh hai phiên bản.
- Nhãn khuyến nghị thống nhất: Tuyển / Xem xét / Loại / Chờ bổ sung.
- Đã qua một lượt review độc lập. Sau review: số học hoàn toàn bằng số nguyên (đúng với trọng
  số dài hơn 28 chữ số), SQL tự kiểm cả trạng thái bắt buộc và khuyến nghị, hai người lưu cùng
  lúc không còn deadlock, gửi lại sau khi hồ sơ bị lưu trữ vẫn nhận kết quả đã ghi.
- Luật căn cứ: chỉ chấm mức 1–5 khi đã xác nhận "Có trong CV"; thiếu căn cứ là "Chưa rõ".
  Chặn ở API, SQL và ràng buộc bảng. Lịch sử đánh giá ghi tên người chấm.
- Phase 16, duyệt dữ kiện CV (migration 0050): mỗi dữ kiện trích xuất được nhân viên xác
  nhận, sửa hoặc loại, có trích dẫn trang; bấm "Trang N" để mở đúng trang PDF. Lịch sử chỉ
  thêm, đổi quyết định phải có ghi chú. Thông tin liên hệ và riêng tư không hiện, không duyệt.
- Đăng nhập: F5 không thoát (phiên lưu theo cửa sổ, máy chủ xác nhận lại); khi đủ phiên có
  nút "Đóng phiên cũ nhất và đăng nhập" (migration 0049, có nhật ký kiểm toán).
- Lỗi SQL chưa phân loại (cột mơ hồ, sai cú pháp) giờ trả 500, không còn 503 "thử lại".
- `scripts/dev_seed.py` tải sẵn CV PDF tổng hợp đã trích xuất cho mỗi ứng viên.
- Căn cứ là dữ kiện thật (migration 0051): mỗi tiêu chí chọn dữ kiện đã duyệt làm căn cứ.
  Ứng viên đã có dữ kiện được duyệt thì mức 1–5 bắt buộc phải trích dẫn; dữ kiện bị loại hoặc
  đã được duyệt lại thì không dùng được. CV không trích được chữ (ảnh chụp) vẫn cho nhân viên
  tự xác nhận. Hàm ghi cũ bị thu quyền để không có đường vòng.
- Trần mức theo căn cứ (cấu hình `assessment_skill_only_max_level`,
  `assessment_levels_by_citations`): chỉ có dòng kỹ năng hoặc học vấn thì tối đa mức 2; có dữ kiện
  kinh nghiệm thì 1/2/3+ dữ kiện cho tối đa mức 3/4/5. Mức vượt trần bị khóa trên giao diện và bị
  API từ chối. CV ảnh chụp (nhân viên tự xác nhận) không bị áp trần.
- Nút quyết định đang chọn trong danh sách dữ kiện được tô màu và đánh dấu đang chọn.
- Test giao diện đầu-cuối `tests/ui/m1-evaluation.spec.ts` và ảnh demo trong `docs/demo/m1/`.

### Gộp style giao diện (PR #12, đã merge vào `main` ngày 20/11/2026)

- Các lớp CSS tham chiếu gộp thành một bộ style có thứ tự và dùng token; bộ kiểm tra
  ai-design-check từ 345 cảnh báo còn 0.

### M2 – Hai AI cục bộ (PR #14, đã merge vào `main` ngày 24/11/2026)

Bản thiết kế và các quyết định của chủ dự án: [docs/design/M2_LOCAL_AI.md](../design/M2_LOCAL_AI.md).

- Hai mô hình chạy ngay trên máy, CPU Windows x64, không cần mạng: AI 1 Qwen3.5-4B (Q4_K_M)
  viết trích dẫn và giải thích tiếng Việt, AI 2 LiquidAI d1-3B (Q8_0) đề xuất mức. Cả hai chạy
  trên llama.cpp b11681, nạp lần lượt, không bao giờ hai mô hình cùng lúc; trần RAM 5 GiB
  (`peak_working_set_bytes` ≤ 5 368 709 120).
- AI 1 Qwen3.5-4B: trích dẫn nguyên văn theo tiêu chí (tối đa 3 đoạn, kèm loại căn cứ
  `DECLARED`/`CONTEXTUAL`/`SUPPORTED` và trạng thái `MATCH`/`PARTIAL`/`NOT_SHOWN`), keyword
  khớp JD, tóm tắt, giải thích, điều còn thiếu, thông tin cần xác minh, câu hỏi phỏng vấn,
  tất cả tiếng Việt. Trích dẫn không khớp nguyên văn trang CV (sau chuẩn hóa `NFC+ws-collapse`),
  bị lặp, cắt giữa từ hoặc chạm vùng `[đã ẩn]` bị loại; không còn trích dẫn hợp lệ thì worker
  đặt `UNKNOWN`.
- AI 2 LiquidAI d1-3B: mức 1–5 hoặc "Chưa rõ" theo luật `p ≥ 0,5` và `margin ≥ 0,10` (tiêu chí
  chỉ có trích dẫn `DECLARED` giữ tối đa mức 2 `declared_only`).
- Việc AI chạy nền trong API cục bộ (`AiJobRunner`, bảng `cv.ai_assessment_job`), theo lô
  (`batch_max_jobs`), mỗi CV có ngân sách thời gian riêng (`task_budget_ms`, tăng theo số tiêu
  chí). AI chỉ đọc bản CV mới nhất, đã ẩn thông tin liên hệ và riêng tư. Đề xuất lưu riêng ở
  `cv.ai_assessment_proposal`; AI không bao giờ tự ghi vào `cv.assessment`.
- Khối đề xuất AI trong màn hình chấm điểm: mức đề xuất, trích dẫn mở đúng trang của bản CV
  mà AI đã đọc, giải thích, điều còn thiếu, câu hỏi phỏng vấn; xử lý khi AI đang bận, lỗi lưu
  và đề xuất đã cũ. Test giao diện `tests/ui/m2-ai-proposal.spec.ts` và ảnh demo trong
  `docs/demo/m2/`.
- Luật sửa đề xuất (chủ dự án quyết ngày 23/11/2026): nhân viên xác nhận hoặc sửa từng mức.
  Khi phiếu đã gắn đề xuất AI, mọi tiêu chí có mức khác mức đề xuất đều phải ghi lý do, kể cả
  tiêu chí AI để "Chưa rõ". Giao diện có hai nút "Dùng tất cả đề xuất" và "Bỏ gắn đề xuất AI".
  Kết quả đi qua đúng API đánh giá của M1 (`assessment_write_v3` suy ra `source` là
  `ai_confirmed` hoặc `ai_overridden`).
- Chất lượng trước tốc độ (chủ dự án quyết ngày 24/11/2026): giữ bản prompt m2-v14 vì đạt mọi
  điều kiện chất lượng, bỏ ngưỡng tốc độ batch 26,33 CV/giờ. Về thời gian chỉ còn R3 (mỗi CV
  xong trong ngân sách của nó) và R2 (bộ nhớ); `scripts/ai_check.py` vẫn báo CV/giờ để theo dõi.
- Đã gỡ E5 khỏi `contracts/model-manifest.json` (`local-ai-v2`), `settings.py`
  (`LocalAISettings`) và mã nguồn. Người dùng đặt tay runtime và mô hình; `GET /ready` kiểm tra
  kích thước, SHA-256 và digest prompt mà không tải từ mạng hay dùng nhà cung cấp bên ngoài.
- Đọc kỹ giấy phép LFM Open License v1.0 của d1 trước khi thương mại hoá (xem mục 8 của
  [AI_QUALIFICATION.md](AI_QUALIFICATION.md)).

## Còn lại

### Kiểm định AI của M2

- Bộ 24 CV phát triển tổng hợp nằm trong `tests/fixtures/ai/corpus/dev/`, kèm mẫu nhãn trống.
  Nhãn do chủ dự án (và giáo viên) ghi, không phải agent.
- Chạy kiểm định một lần trên 12 CV holdout (Q1–Q6, R1–R3, xem
  [AI_QUALIFICATION.md](AI_QUALIFICATION.md)). Chưa đạt thì phát hành với AI tắt ("AI chưa đạt
  kiểm định"); chấm điểm thủ công vẫn dùng được.

### M3–M5 (tuần 3–6)

- M3: báo cáo, xuất CSV/PDF, nhập lô 100 CV, Rust giám sát PostgreSQL nhúng + API + AI,
  cấu hình nạp lúc chạy, thiết lập lần đầu.
- M4: sao lưu/khôi phục, nâng cấp, bộ cài NSIS và bản portable; phần kết nối/công khai.
- M5: cài trên máy Windows sạch, HTTPS, rà bảo mật và quyền riêng tư, đo 100 CV, hướng dẫn
  sử dụng, kịch bản demo bảo vệ.
- Đường cắt: nếu hết tuần 4 còn chậm, phần kết nối/công khai để "sau bảo vệ". Bản cài offline
  có AI là bắt buộc.

## Việc của chủ dự án

- Đổi mật khẩu tài khoản demo đã lộ trong chat trước đây.
- Merge M2: đã xong (PR #14, 24/11/2026).
- Gán nhãn 24 CV phát triển, nếu được thì cùng giáo viên (xem mục 2 của
  [AI_QUALIFICATION.md](AI_QUALIFICATION.md)): mỗi tiêu chí một mức 1–5 hoặc "Chưa rõ", chỉ dựa
  vào mô tả mức trong rubric, ghi vào `tests/fixtures/ai/corpus/dev/<nhóm>/labels.json` (mẫu
  trống; người A là chủ dự án, người B là giáo viên). Ghi nhãn trước khi xem bất kỳ kết quả AI
  nào của CV đó và trước khi đọc `coverage.json` của nhóm. Làm theo
  [hướng dẫn gán nhãn](../../tests/fixtures/ai/corpus/dev/HUONG_DAN_GAN_NHAN.md); phiếu đọc của
  mỗi nhóm tạo bằng `uv run python -m scripts.ai_corpus sheet G1`.
- Tự viết 12 CV holdout tổng hợp cùng nhãn của chúng vào `.local/ai-corpus/holdout/`, ngoài
  Git. Agent không bao giờ đọc thư mục này.
- Sau đó chạy `scripts/ai_dev_eval.py` trên 24 CV phát triển đã gán nhãn. Khi các chỉ số đạt
  ngưỡng thì đóng băng định nghĩa AI và chạy kiểm định một lần trên holdout (mục 6 của
  [AI_QUALIFICATION.md](AI_QUALIFICATION.md)).
