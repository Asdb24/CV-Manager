# Trạng thái dự án

Cập nhật 27/12/2026 (đối chiếu với `main` tại commit `49e275e0`, bản 1.1.4; head schema: `0074_settled_work`, 74 migration `0001`–`0074`). Kế hoạch gốc: 30 phase còn lại (16–45) gộp thành 6 mốc M0–M5, hai AI
local, quy trình gọn (xem [DEVELOPMENT.md](DEVELOPMENT.md)). Sau buổi demo giữa kỳ (03/12/2026)
dự án thêm kế hoạch nâng cấp 9 đợt theo góp ý của giáo viên; cả 9 đợt đã vào `main`. Đọc file
này trước khi làm tiếp.

Quyết định của chủ dự án còn hiệu lực:

- Chỉ làm bản offline trên Windows (01/12/2026). Website công khai, chế độ kết nối HTTPS và
  máy chủ trung tâm (phase 26–29, 37 phần kết nối, 42) đã bỏ khỏi phạm vi.
- Làm đủ bộ cài (08/12/2026): ứng dụng tự chạy PostgreSQL, API và AI; có màn hình thiết lập lần
  đầu; bộ cài NSIS cho từng người dùng và bản portable, build trên GitHub-hosted Windows Actions.
- Không làm kiểm định AI độc lập (08/12/2026): chủ dự án không gán nhãn 24 CV phát triển và không
  viết 12 CV holdout. AI vẫn bật; ứng dụng và README ghi rõ AI chỉ đề xuất và chưa qua kiểm định.
- Dữ liệu hết hạn đồng ý (08/12/2026): quản trị viên xem danh sách rồi chọn xóa vĩnh viễn, có
  xác nhận; ứng dụng không tự xóa.
- Giấy phép mã nguồn: MIT (08/12/2026).
- Mô hình AI giao bằng gói riêng, không nằm trong bộ cài (08/12/2026); xem mục 6 phần "Còn lại".
- Sao lưu và khôi phục (09/12/2026):
  - bản sao lưu của quản trị viên chưa mã hóa trong đợt này, và ứng dụng cùng tài liệu phải ghi rõ
    điều đó; mã hóa kèm khóa khôi phục in ra giấy để PR sau;
  - Cài đặt nhắc xóa bản sao lưu cũ hơn 30 ngày, ứng dụng không tự xóa;
  - khôi phục khi cụm cơ sở dữ liệu hỏng là một lệnh trong hướng dẫn vận hành, không phải nút trên
    hộp báo lỗi;
  - chỉ khôi phục tại chỗ, không khôi phục sang máy hay tài khoản Windows khác.
- Ngưỡng AI 2 (13/12/2026): xác suất tối thiểu 0,40 (đặc tả ghi 0,5), giữ chênh lệch 0,10;
  chọn sau sweep trên 100 CV tổng hợp (lượt GPU `full100-cuda-v2`), xem
  [AI_QUALIFICATION.md](AI_QUALIFICATION.md). Kết quả ghi trước 13/12/2026 dùng 0,5.
- Cách làm sau to-do hiện tại (13/12/2026): khi xong các việc đang làm (PR lô 100 CV, lượt CPU 20
  CV, ba nhánh mục 8), Gemini làm mọi việc lập trình, tự chia worktree theo một file yêu cầu md do
  Claude viết; Claude làm trưởng nhóm: rà soát và audit việc của Gemini, chạy CI theo quy tắc PR
  nhỏ/lớn, mở PR và merge. Merge vẫn cần Codex không còn góp ý trên commit cuối và chủ dự án đồng
  ý.
- Giao diện Gemini thiết kế lại (13/12/2026): khi xong, chủ dự án gửi thẳng vào phiên Claude chính
  (không qua phiên đánh giá Gemini như ghi chú 12/12); phiên chính kiểm tra, migrate, chạy CI và mở
  PR; merge vẫn theo quy tắc trên.
- Chốt tính năng để ổn định (20/12/2026): không thêm tính năng mới sau PR #76, #78 và #80; tạm
  dừng giao lô CV cho nhân viên (`FEAT-004`) và thư mục `apps/web`.
  Ngoại lệ duyệt ngày 22/12/2026: màn thêm AI ở lần mở đầu và giao diện mới cho mọi màn hình (xem
  [DEFERRED_SCOPE.md](../product/DEFERRED_SCOPE.md#feature-freeze-2026-12-20)).
- Bản 0.1.2 (24/12/2026): sửa mọi chỗ bất tiện đã rà soát, thêm gia hạn đồng ý, dùng lại bộ tiêu chí,
  xóa hàng loạt, và AI trên card đồ họa cho mọi máy. Mỗi lần gia hạn tối đa 7 ngày, không gia hạn cả
  lô; đồng ý đã rút thì không gia hạn được. Quản trị viên xóa được mọi công ty; ứng viên còn ứng tuyển
  công ty khác thì không bị xóa theo.

## Đang làm

Phần này được cập nhật sau mỗi bước, để phiên làm việc sau (hoặc người khác) biết việc đang dở ở
đâu. Cập nhật lần cuối: 27/12/2026 (`main` tại commit `49e275e0`, v1.1.4 đã đăng).

- **Bản 1.1.4 (27/12/2026), bản sửa nhanh, đã đăng:**
  [v1.1.4](https://github.com/Asdb24/CV-Manager/releases/tag/v1.1.4) (PR #91), bộ cài do
  [lượt chạy tay của `release.yml`](https://github.com/Asdb24/CV-Manager/actions/runs/51988356250)
  dựng từ `49e275e0`. Ô xác nhận xóa nhận cả `XÓA`,
  `XOÁ` và `XOA`; nút mở hồ sơ ghi **Xem đề xuất** khi AI đọc xong; chữ giải thích trên giao diện
  được rút gọn; nút cỡ nhỏ (`size="sm"`) cao 36px, vùng bấm vẫn 44px; tiêu đề cột của bảng bằng cỡ
  chữ trong bảng và không xuống dòng; bảng lượt sàng lọc chọn được nhiều hồ sơ rồi **Áp dụng đề xuất
  AI** một lần (nhân viên đánh dấu một ô xác nhận; tiêu chí "Chưa rõ" giữ nguyên; hồ sơ đã chấm không
  bị ghi đè; CV "Nên đọc kỹ" phải mở riêng); cột **Trạng thái** ở bảng tài khoản nhân viên hiện đúng tình trạng đăng nhập
  (đang đăng nhập, đã đăng xuất, chưa đăng nhập trong 7 ngày qua, hoặc đã vô hiệu hóa) và ô bật/tắt
  đổi nhãn thành **Cho phép đăng nhập**; không đổi cơ sở dữ liệu (vẫn `0074_settled_work`). Số phiên bản
  do chủ dự án chọn, nên bản sau phải lớn hơn 1.1.4.

- **Bản 0.1.2 (26/12/2026), đã đăng:** [v0.1.2](https://github.com/Asdb24/CV-Manager/releases/tag/v0.1.2)
  (PR #89), bộ cài do [lượt chạy tay của `release.yml`](https://github.com/Asdb24/CV-Manager/actions/runs/51956592597)
  dựng từ `5bab16b7`. Bỏ các chỗ bất tiện tìm thấy khi dùng 0.1.0 và 0.1.1. Head schema `0074_settled_work`.
  - Tạo vị trí: một hộp với tên và mô tả công việc; AI soạn bộ tiêu chí ngay sau đó; nhân viên đọc,
    đánh dấu một ô rồi duyệt. Mã cấu hình, mã tiêu chí và ngưỡng do ứng dụng điền. Trọng số chọn bằng
    mức quan trọng (3:2:1, hoặc chỉ để tham khảo).
  - Nạp CV: không giới hạn số CV mỗi lần (migration `0068_screening_no_cap`); dòng đã đủ thông tin tự
    gập; tiến độ chỉ mở CV đang chạy và CV lỗi.
  - Chấm điểm: một màn cho cả chấm, thông tin trong CV và chuyển giai đoạn; sang hồ sơ tiếp theo.
  - Gia hạn đồng ý theo từng người (migration `0067_consent_renewal`); dùng lại bộ tiêu chí của vị trí
    khác thành bản nháp.
  - Xóa vĩnh viễn công ty đã có vị trí và dữ liệu (migration `0069_company_purge`), xóa ứng viên, chọn
    nhiều và xóa hàng loạt, không giới hạn số mục chọn.
  - Thời gian còn lại trên bảng sàng lọc tính theo tốc độ thật của AI khi đọc nhiều CV cùng lúc
    (migration `0070_ai_pace`).
  - Vòng thử khắc nghiệt trước khi đăng: một nhóm Gemini tìm lỗi, nhóm khác cố bác bỏ, chỉ sửa lỗi đứng
    vững và mỗi lỗi có bài thử. Vòng 1: 94 lỗi có thật, 6 bị bác bỏ. Migration `0071_visible_work` gom
    phần cơ sở dữ liệu: AI dừng khi hồ sơ không còn được mở, chỉ duyệt tiêu chí trên JD hiện hành, xóa
    công ty lớn không còn quét cả bảng. Vòng 2 rà lại bản sửa và cả hành trình sử dụng: phần sửa giao
    diện, máy chủ và cơ sở dữ liệu đã gộp; một lỗi khóa chéo do Codex tìm thấy (nạp CV cùng lúc xóa công
    ty) đã sửa ở `0068` và `0071`.
  - Lần rà cuối (26/12/2026): ba phiên Gemini rà độc lập, các phiên khác sửa cả lỗi hiếm. Migration
    `0072_contact_match`: số điện thoại chỉ so theo chữ số, dù viết kiểu nào. `0073_final_checks`: AI
    không ghi đề xuất khi ứng viên vừa rút đồng ý; danh sách không báo từ chối nhầm; xóa công ty chỉ xóa
    kèm ứng viên đã xem trước; phiên hết hạn báo đúng là hết phiên. `0074_settled_work`: đọc CV hỏng thì
    trả chỗ ngay; chấm lại bỏ qua người vừa mất quyền xem thay vì hỏng cả lượt; giới hạn danh sách theo
    chính sách đang có hiệu lực. Thư mục dữ liệu dùng được với đường dẫn quá 260 ký tự.
  - Để bản sau: PDF giấu chữ bằng màu trùng nền. Trước khi đổi bộ đọc PDF lần tới phải xử lý xác nhận
    thông tin của bộ đọc cũ (`fact_review_usable_v1`).
  - AI chạy trên card đồ họa NVIDIA, AMD hoặc Intel bằng bản Vulkan có sẵn trong bộ cài; không chạy
    được thì tự về bộ xử lý.
  - `release.yml` thử nâng cấp từ cả 0.1.0 và 0.1.1.
  - Số đo AI trên card đồ họa: `docs/design/GPU_DEVICE.md`.
  - Chưa thử trên máy Windows 11 sạch (REL-006) và trên card AMD, Intel rời.

- **Bản 0.1.1 (24/12/2026), đã đăng:** [v0.1.1](https://github.com/Asdb24/CV-Manager/releases/tag/v0.1.1)
  (PR #87). Từ chối sớm và nói rõ lý do; xóa công ty chưa từng có vị trí (migration
  `0066_company_delete`); cập nhật ngay trong ứng dụng với bộ cài ký bằng khóa của chủ dự án (khóa công
  khai ở `tauri.release.conf.json`, khóa riêng và mật khẩu ở secret của GitHub, bản gốc do chủ dự án
  giữ). PR #88 (25/12/2026) là ba nâng cấp nhỏ do Gemini làm.

- **Bản phát hành đầu tiên (24/12/2026):** [v0.1.0](https://github.com/Asdb24/CV-Manager/releases/tag/v0.1.0),
  bộ cài khoảng 70 MB do [lượt chạy tay của `release.yml`](https://github.com/Asdb24/CV-Manager/actions/runs/51477971377)
  dựng từ `a1c97e98`, kèm `SHA256SUMS.txt`. Chưa thử trên máy Windows 11 sạch (REL-006).

- **Vòng thử khắc nghiệt (22–23/12/2026), xong ở PR #85:** Gemini và Claude dò lỗi toàn
  phần mềm qua bảy vòng; mỗi lỗi được xác nhận trong mã, sửa tận gốc và có bài thử. Không thêm tính
  năng. Các nhóm đã sửa:
  - đọc CV: tiêu đề mục, ngày tháng, công việc, và che tên, địa chỉ, số điện thoại;
  - migration 0065: đếm căn cứ khác nhau, đồng hồ máy bị chỉnh lùi, hạn mức đăng nhập, tin nhắn tới
    tài khoản đã ngừng;
  - sao lưu, khôi phục và nâng cấp: báo đúng việc đã xảy ra, mở lại được bản cài ở ổ đĩa khác;
  - giao diện: hỏi trước khi rời bản nháp chưa lưu, giữ biểu mẫu khi mất kết nối tạm thời, mỗi thông
    báo lỗi nói việc làm được.

  Sau khi nâng cấp, CV đã đọc bằng bộ đọc cũ cần đọc lại; bảng sàng lọc có nút "Đọc lại CV" ở từng
  dòng.

- **Đã chốt tính năng (quyết định 20/12/2026).** Ba PR tính năng cuối là #76 (tiến độ AI trên bảng
  sàng lọc), #78 (sức khỏe bộ tiêu chí) và #80 (đổi mật khẩu). Giai đoạn này chỉ ổn định, kiểm thử,
  đóng gói và chốt tài liệu sản phẩm.
- **Ngoại lệ 1, đã merge (PR #82, 22/12/2026):** màn thêm AI ở lần mở đầu và quét các ổ đĩa tìm hai
  mô hình đã có trên máy; bộ cài hiện tiếng Việt. Đã thử giao diện với vỏ giả ở 1280×800 và
  1024×768; chưa thử trên bản cài thật với mô hình thật.
- **Ngoại lệ 2, đã merge (PR #83, 22/12/2026):** mọi màn hình dùng giao diện mới. Không đổi API,
  quyền hay cơ sở dữ liệu. Đã rà soát từng màn, chụp ở 1280×800 (sáng, tối) và 1024×768, và chạy
  lại các kịch bản trình duyệt không cần máy chủ (tạo vị trí nhanh, trợ lý tiêu chí, đối chiếu).
- **Kịch bản `tests/ui` cần máy chủ thật:** đã cập nhật theo giao diện mới và chạy ngày 22/12/2026
  trên máy chủ dùng một lần với dữ liệu tổng hợp. Đạt: m2 (đề xuất AI, đánh giá, báo cáo, sàng lọc),
  m1 (chấm điểm đầu cuối), công ty, bộ tiêu chí, ứng viên, tài khoản nhân viên và phase 12 (hai bài
  website công khai của phase 12 bị bỏ qua vì ngoài phạm vi). Lượt chạy tìm ra và sửa hai lỗi ứng
  dụng: mở trích dẫn trong CV cuộn quá dòng cần xem; nút tài khoản ở thanh bên có tên đọc máy khác
  chữ hiển thị. `shell.spec.ts` đạt phần kiểm giao diện nhưng bước lưu ảnh cần khung kiểm định riêng.
  `design.spec.ts` lạc hậu từ trước PR #83: nó kiểm trang mẫu thiết kế không còn trong ứng dụng.
- **Ảnh trong `docs/demo`:** `m1/01`–`03`, `m2/01`–`06`, `review/01`–`06` và hai ảnh `reports` đã chụp lại
  trên giao diện mới bằng dữ liệu giả; các ảnh còn lại là ảnh giao diện cũ, giữ làm lịch sử.
- **Hai phần tạm dừng** (chi tiết ở
  [DEFERRED_SCOPE.md](../product/DEFERRED_SCOPE.md#feature-freeze-2026-12-20)):
  - giao lô CV cho nhân viên (`FEAT-004`): chưa có gì trên `main`;
  - thư mục `apps/web`: mã Next.js cũ nằm lại trong repo, không dùng và nằm ngoài bộ cài desktop.
- **Chờ chủ dự án:** xem mục "Việc của chủ dự án" cuối tệp.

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
- AI 2 LiquidAI d1-3B: mức 1–5 hoặc "Chưa rõ" theo luật `p ≥ 0,40` (0,5 tới 13/12/2026) và
  `margin ≥ 0,10` (tiêu chí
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

### M2 phần còn lại và chuẩn bị demo giữa kỳ (PR #15–#23, 28/11–02/12/2026)

- Bộ 24 CV phát triển tổng hợp, công cụ `scripts/ai_dev_eval.py`, chặn AI ở realm server (#15,
  #16).
- Bộ đọc PDF đọc được CV xuất từ Word và Chromium (#17), sửa thêm mốc "– nay" và tiêu đề mục
  (#28, 05/12).
- Màn hình đánh giá chia đôi, điểm theo tiêu chí (#18); ứng dụng sẵn sàng cho giáo viên tự dùng
  thử, cảnh báo trước thao tác phá dữ liệu (#22); tải lại cửa sổ không mất phiên (#23).
- Script dữ liệu mẫu, sao lưu/khôi phục dữ liệu demo và mở ứng dụng bằng một cú bấm (#19).
- M3 báo cáo: báo cáo theo vị trí, số liệu tổng hợp và xuất CSV (#20).
- README tiếng Việt: đề tài, công nghệ, chức năng, cài đặt và chạy (#21).

### Kế hoạch nâng cấp 9 đợt sau demo (PR #24–#35, 04/12–07/12/2026)

1. Màn hình chấm điểm gọn: 4 tab và thanh tổng điểm dính (#24).
2. So sánh 2–4 hồ sơ cùng vị trí theo từng tiêu chí (#26).
3. Sàng lọc lô: kéo thả nhiều CV, bảng xếp hạng cập nhật dần, ước tính AI có nhãn riêng và không
   bao giờ là điểm (#27, migration 0054).
4. Gợi ý "Cần xem lại CV": chữ ẩn, dòng chèn lệnh, nhồi từ khóa (#29, migration 0055).
5. Trợ lý AI soạn bản nháp bộ tiêu chí bằng trò chuyện; bản nháp phải được duyệt như cũ (#25).
6. Chấm lại cả lô theo bộ tiêu chí mới, hồ sơ vẫn gắn bộ tiêu chí cũ (#32, #33, migration 0056).
7. Dòng thời gian CV ở tab Dữ kiện: khoảng trống, trùng thời gian, số năm kinh nghiệm (#30).
8. Chấm ẩn danh: bí danh thay tên ở mọi màn chấm, ô CV hiện đúng bản chữ AI đọc, tên được ẩn cả
   trong trích dẫn và dữ kiện (#34).
9. Kiểm tra công bằng: bản sinh đôi của CV đổi tên, giới tính, tuổi, quê quán; so sánh đầu vào
   AI và chạy AI cho cả hai bản; chỉ lưu số lượng và mức (#35, migration 0057).

Ngoài kế hoạch: AI tự chọn GPU mạnh nhất (CUDA, rồi Vulkan), lỗi thì lùi về CPU; CUDA trên RTX
4060 nhanh hơn CPU khoảng 4–7 lần (#31, [GPU_DEVICE.md](../design/GPU_DEVICE.md)). Runtime GPU
cài riêng từng máy bằng `uv run python -m scripts.gpu_backend install`.

Mỗi PR có test, một lượt rà soát độc lập và kiểm tra đầy đủ ở máy (format, lint, tsc, mypy,
migration, `tests/python`, test client, `tests/database`, `tests/auth`); CI thật chạy trên
`main` sau mỗi đợt và đều xanh. Head schema cuối đợt này: `0057_fairness_check`.

### Các PR đã merge sau 13/12/2026 (PR #60–#78 và #80–#85; 14/12–24/12/2026)

PR #63 và PR #79 đã đóng, không merge. Head schema cuối đợt này: `0066_company_delete`
(xóa vĩnh viễn công ty chưa từng có vị trí tuyển dụng, không thêm bảng); head schema hiện tại là
`0074_settled_work` (74 migration `0001`–`0074`).

- PR #60 (`f53ca037`, 14/12): log không chứa chữ CV hay bí mật (`cv_foundation/safe_logging.py`,
  `standalone/tool_log.py`); `pg_dump`/`pg_restore` chạy bằng tiếng Anh và chỉ giữ dòng của chính
  chương trình.
- PR #61 (`7feea123`, 14/12): sửa 16 lỗi trợ năng ở các màn hình thêm sau demo giữa kỳ
  (`apps/desktop/src/focus.ts`, vùng thông báo trực tiếp).
- PR #62 (`8666fa67`, 14/12): bảng truy vết yêu cầu `docs/product/TRUY_VET_YEU_CAU.md`, biên bản
  quét phụ thuộc và cập nhật `STATUS.md`.
- PR #64 (`3b66b5c9`, 14/12): nâng trần lô sàng lọc lên 100 CV, công cụ đo `scripts/batch100.py`,
  ước tính AI một phần trên bảng sàng lọc, hạ ngưỡng AI 2 xuống 0,40/0,10 và ghi số đo thực tế vào
  `README.md` (CUDA 100/100 CV đạt, CPU 40/40 CV đạt; migration `0060_screening_board_v3`).
- PR #65 (`b87f21d2`, 15/12): dọn công cụ, báo cáo và cấu hình các giai đoạn đã xong cùng ghi chép
  demo giữa kỳ; đổi tên test `tests/auth` theo chức năng.
- PR #66 (`131261d0`, 16/12): hộp thư nội bộ nhân viên – quản trị viên và thông báo chung của trung
  tâm kèm hàng rào xóa (migration `0061_staff_chat`).
- PR #67 (`fb685e04`, 16/12): token thiết kế v2 và tùy chọn hiển thị, bật thử dưới `data-ui="v2"`.
- PR #68 (`720c7bf8`, 16/12): âm báo offline và ngăn thông báo nổi có hỗ trợ trợ năng
  (`apps/desktop/src/notifications/`, chưa nối vào màn hình chính).
- PR #69 (`4ce1d5e7`, 18/12): hộp thoại tạo vị trí nhanh theo từng bước, mỗi bước có khóa riêng.
- PR #70 (`d624e732`, 17/12): bộ component nguyên thủy shadcn cho đợt thiết kế lại, tách biệt khỏi
  các màn hình hiện tại.
- PR #71 (`df88e6a4`, 18/12): sửa tương phản mục đang chọn ở thanh bên và dòng thay đổi khi so sánh
  trong chế độ tối.
- PR #72 (`19086a5b`, 18/12): quản trị viên đặt lại mật khẩu tài khoản khác, xem và thu hồi phiên
  đăng nhập, đặt tên hiển thị (migration `0062_staff_sessions`).
- PR #73 (`b8c1e366`, 18/12): màn hình hộp thư nội bộ và thông báo chung kèm tự hỏi định kỳ số chưa
  đọc.
- PR #74 (`ac0ad996`, 18/12): thứ tự hàng đợi AI theo từ khóa cho lượt sàng lọc (G5; không lưu,
  không hiện điểm và không đổi thứ tự bảng xếp hạng).
- PR #75 (`e6de7c90`, 18/12): khoanh vùng quy tắc thẻ CSS cũ để các màn thiết kế lại bắt đầu từ bộ
  chữ sạch.
- PR #76 (`d9cea9b7`, 21/12): tiến độ AI trên bảng sàng lọc gồm số lượng theo đợt và bước đang chạy
  của từng CV (`AiJobRunner.steps`, không migration).
- PR #77 (`3d910629`, 21/12): khoanh vùng nốt quy tắc thẻ CSS cũ trong `workspace.css` và
  `details.css`, sửa các điểm nhỏ sau PR #75. `screens.css`, `reference-live.css` và CSS riêng từng
  màn chưa khoanh vùng (xem ghi chú trong `packages/ui/src/index.tsx`).
- PR #78 (`50ba2f3d`, 21/12): mục Sức khỏe bộ tiêu chí trong Báo cáo với số đếm thô theo từng tiêu
  chí (migration `0063_rubric_health`).
- PR #80 (`c1ad91a6`, 21/12): bắt buộc đổi mật khẩu ở lần đăng nhập kế tiếp sau khi quản trị viên
  đặt lại và tự đổi mật khẩu trong Cài đặt (migration `0064_password_change`).
- PR #81 (`5599552c`, 22/12): chốt tài liệu sản phẩm sau khi dừng thêm tính năng.
- PR #82 (`6cceb490`, 22/12): màn thêm AI ở lần mở đầu, quét ổ đĩa tìm mô hình, bộ cài tiếng Việt.
- PR #83 (`b018dbe9`, 22/12): giao diện mới trên mọi màn hình.
- PR #84 (`d0952452`, 22/12): kịch bản trình duyệt theo giao diện mới và hai lỗi chúng tìm ra.
- PR #85 (`a1c97e98`, 24/12): sửa lỗi toàn phần mềm trước khi phát hành (migration
  `0065_audit_repairs`).

## Còn lại

Rà soát toàn bộ phạm vi ngày 08/12/2026, đối chiếu với mã trên `main`; cập nhật 22/12/2026. Mục 1–5
đã xong, còn phần thiếu của mục 6–8.

### 1. Tài liệu và giấy phép (xong, PR #36)

- Cập nhật README (tính năng mới, GPU, bỏ web công khai, ghi "AI chưa kiểm định"), thêm file
  `LICENSE` (MIT), ghi rõ phần đã bỏ trong [ACCEPTANCE_LEDGER.md](../product/ACCEPTANCE_LEDGER.md),
  [PHASE_ROADMAP.md](../architecture/PHASE_ROADMAP.md) và RELEASE_CONTRACT.
- `DEVELOPMENT.md`: mặc định thiết bị AI (schema `cpu`, cấu hình phát triển `auto`, test `cpu`).

### 2. Quyền riêng tư: xóa dữ liệu và lưu giữ (xong, PR #37, migration 0058)

- Đã có ở SQL: `cv.erase_scope` xóa dây chuyền mọi dữ liệu của một phạm vi riêng tư.
- Còn thiếu: route API chỉ cho quản trị viên, hộp thoại xóa vĩnh viễn có xác nhận và biên nhận
  trong desktop; dọn tệp PDF trên đĩa sau khi xóa (gọi `reconcile` lúc khởi động và sau mỗi lần
  xóa); danh sách hồ sơ hết hạn đồng ý để quản trị viên chọn xóa; test chứng minh xóa xong không
  còn dấu vết trong bảng và thư mục tài liệu.

### 3. Sao lưu và khôi phục (phase 38) (xong, PR #54, #56, #57)

- PR #54, migration `0059`: nhật ký xóa ngoài cơ sở dữ liệu, để bản sao lưu cũ hơn một lần xóa
  không làm sống lại dữ liệu đã xóa (DAT-007).
- PR #56: lệnh sao lưu cho quản trị viên ra thư mục tự chọn, lệnh khôi phục tại chỗ (cả lên cụm
  hỏng), `recover-secrets`, test sao lưu, xóa, khôi phục trên PostgreSQL thật. Thủ tục ở hướng dẫn
  vận hành mục 8.
- PR #57: màn **Sao lưu và khôi phục** trong Cài đặt cho quản trị viên; khôi phục chạy ở lần mở
  sau; nhắc xóa bản sao lưu cũ hơn 30 ngày. Cụm hỏng và `recover-secrets` vẫn bằng lệnh.
- Theo quyết định ngày 09/12/2026, không khôi phục sang máy hay tài khoản Windows khác.
- Còn lại: chủ dự án thử trên bản cài thật; mã hóa bản sao lưu để PR sau.

### 4. Xuất PDF (REP-002) (xong, PR #38)

- CSV đã có. Báo cáo đánh giá cho từng hồ sơ: nút "In hoặc lưu PDF" ở màn chấm mở hộp thoại in
  của hệ thống (chọn "Save as PDF" để lưu). Báo cáo gồm tiêu chí, trọng số, mức, căn cứ kèm
  trang, tiêu chí bắt buộc, tổng và khuyến nghị do máy chủ tính, phiên bản bộ tiêu chí, người
  chấm và thời điểm in. Ứng dụng không ghi tệp nào, nên không để lại bản xuất trên máy.

### 5. Lô 100 CV và đo tài nguyên (phase 32, 44) (xong, PR #64)

- Trần một lượt sàng lọc đã nâng từ 50 lên 100 CV trong `infra/config/standalone.json`;
  `scripts/batch100_cvs.py` sinh 100 CV PDF tổng hợp có nhãn, `scripts/batch100.py` và
  `scripts/batch100_probe.py` chạy cả lô qua API thật và đo thời gian, trích dẫn, đỉnh RAM (chống
  đếm trùng trang dùng chung) và VRAM.
- Kết quả ghi trong `README.md` (mục "Hiệu năng đo thực tế"): CUDA 100/100 CV đạt (0 lỗi, 92,5
  phút, trung vị 54,5 s/CV, RAM đỉnh 3.893,8 MiB, VRAM đỉnh 3.383 MiB); CPU 40/40 CV đạt (0 lỗi,
  127,9 phút, trung vị 192,3 s/CV, RAM đỉnh 4.054,5 MiB). Lưu ý `batch100.py` đo PostgreSQL, API
  và `llama-server`, chưa mở cửa sổ desktop.
- Đã hạ ngưỡng xác suất AI 2 xuống 0,40 (giữ margin 0,10) và thêm ước tính AI một phần trên bảng
  sàng lọc.
- Bằng chứng đo (báo cáo lô, 100 CV tổng hợp, sweep ngưỡng) nằm ngoài git, ở `.local/batch100-keep`
  của worktree `project-audit-codex-review-535c72`; đừng xóa worktree này khi chưa chép ra chỗ khác.

### 6. Đóng gói và bộ cài (phase 34–36, 40) (phần mã đã xong; còn việc chờ chủ dự án)

- Bản thiết kế đã rà soát: [PACKAGING.md](../architecture/PACKAGING.md); câu hỏi cho chủ dự án ở
  mục 15 của tài liệu đó.
- Đã xong (PR #39–#43, 08/12/2026):
  - #39 runtime standalone: `python -m cv_api.standalone run` tự dựng PostgreSQL riêng trong
    LocalAppData, migrate, chạy và theo dõi API, cấp bằng chứng tạo quản trị viên đầu tiên, tắt
    theo thứ tự. Kiểm thử thật trong `tests/standalone`.
  - #40 payload: CPython 3.13.15, PostgreSQL 18.6, llama.cpp b11681 ghim SHA-256
    (`contracts/release-payload.json`, `scripts/release_payload.py`); bài khói chạy trên chính
    Python và PostgreSQL của payload.
  - #41 màn hình "Thiết lập lần đầu", năm chính sách riêng tư mặc định, build giao diện phát hành
    đọc cấu hình do vỏ chèn.
  - #42 vỏ Rust: một bản duy nhất, Job Object, cửa sổ chờ, CSP đúng cổng API, hộp thoại lỗi gốc,
    kiểm WebView2.
  - #43 bộ cài NSIS cho từng người dùng: `release.yml` build bộ cài, cài im lặng vào thư mục tên
    tiếng Việt, chạy thiết lập lần đầu qua UI Automation, đóng ứng dụng, gỡ cài đặt.
- Gói mô hình AI (PR #45): tải trong ứng dụng hoặc nhập từ USB (mục "Mô hình AI" trong Cài đặt).
  Runtime Vulkan nằm sẵn trong bộ cài từ bản 0.1.2; bản CUDA vẫn cài tay bằng `scripts.gpu_backend`.
- Danh mục văn bản giấy phép (xong, PR #44): `scripts/release_licenses.py` gom giấy phép của mọi
  thành phần vào `payload\licenses` kèm `README.txt`, thiếu văn bản thì dừng build; `release.yml`
  kiểm các file đó sau khi cài.
- Sao lưu và khôi phục (kèm lệnh `recover-secrets`) đã xong ở mục 3.
- Còn lại:
  - Các bộ cài đã đăng ở [Releases](https://github.com/Asdb24/CV-Manager/releases).
    `release.yml` không tự đăng: chạy tay để lấy artifact (giữ 14 ngày), đối chiếu mã băm rồi đăng
    bằng `gh release create`. Mỗi lần đăng là phân phối công khai; hỏi chủ dự án trước.
  - Bản portable và các câu hỏi ở mục 15 của PACKAGING.md chờ chủ dự án. `release.yml` hiện chỉ
    build bộ cài NSIS, chưa có job portable.
  - Tài liệu đang mâu thuẫn về portable, cần chủ dự án chốt: phần quyết định ở đầu file này ghi
    ngày 08/12 làm cả bộ cài và bản portable, còn mục này và PACKAGING.md (mục 1 và mục 15) ghi
    "nếu chủ dự án giữ". Chốt xong thì sửa cả hai nơi.
  - Kiểm định trên máy Windows sạch: chờ có bộ cài và máy của chủ dự án (xem mục 8).
- Không dùng Docker. Không ký số; hướng dẫn cài ghi rõ cảnh báo SmartScreen.

### 7. Nâng cấp bản đã cài (phase 39, phần offline)

- Đã làm: trước khi bản mới đổi schema, `prepare` sao lưu cơ sở dữ liệu bằng `pg_dump` vào
  `backups\before-upgrade.dump` (kèm revision trước và sau), kiểm dung lượng trống và kiểm bản sao
  đọc được; không sao lưu được thì không nâng cấp. Chỉ giữ một bản, tự xóa sau 7 ngày hoặc khi có
  ứng viên bị xóa sau lúc sao lưu (kiểm lúc khởi động, mỗi phút khi đang mở, và lúc đóng). Chi tiết
  ở `docs/architecture/PACKAGING.md` mục 11.
- Lệnh lùi về bản sao lưu này: `restore --pre-upgrade` (PR #56, hướng dẫn vận hành mục 8).
- Nâng cấp giữa các bộ cài thật: `release.yml` chạy `tests/installer-upgrade.ps1` từ từng bản đã đăng
  (0.1.0, 0.1.1 và 0.1.2), so lại dữ liệu và tệp CV, rồi thử cập nhật ngay trong ứng dụng.
  `tests/standalone/test_upgrade_backup.py` thử thêm phần bản sao trước nâng cấp.
- Còn lại: thử nâng cấp trên máy của người dùng thật.

### 8. Bảo mật, kiểm thử và bàn giao (phase 33, 41, 43, 45)

- Test đầu-cuối trên dev stack thật (không giả lập API): làm một phần. `tests/ui/m1-evaluation.spec.ts`
  chạy trên dev stack thật cho luồng xem dữ kiện, chấm có trích dẫn, sửa và so sánh hai phiên bản;
  spec đọc tài khoản quản trị dev do `scripts.dev_stack` tạo (`.local/dev/admin.json`), nên chủ dự
  án chạy trên máy mình; không có trong CI. Còn lại: mở rộng cho các luồng sau
  04/12 (tạo vị trí và bộ tiêu chí, nạp CV, lô sàng lọc và ước tính AI, chấm ẩn danh, kiểm công
  bằng, in PDF, xóa dữ liệu), chạy và ghi bằng chứng.
- Quét lỗ hổng phụ thuộc: xong ở PR #49 (OSV cho `uv.lock` và `Cargo.lock`, `npm audit`), quét
  lại ngày 13/12/2026; kết quả, từng thông báo và ngoại lệ (glib 0.18 chỉ Linux, hai crate không
  còn bảo trì) ghi ở [DEPENDENCY_SCAN.md](DEPENDENCY_SCAN.md). Chưa có bước quét tự động trong CI.
- Rà log không chứa chữ CV hay bí mật: phần chính đã xong ở PR #60 (`f53ca037`; `safe_logging.py`,
  `tool_log.py` lọc log API, AI runner, `standalone-error.log` và `pg_dump`/`pg_restore`, kiểm
  bằng `tests/python/test_safe_logging.py`). Còn lại: bài khói chạy một lượt AI với runtime thật
  rồi quét nhật ký riêng của `llama-server` trong `tmp\`.
- Rà trợ năng các màn hình mới (bàn phím, focus, 1280×800 và 1024×768): đã sửa 16 lỗi trong mã ở
  PR #61 (`7feea123`) và tương phản chế độ tối ở PR #71. Còn lại: chủ dự án thử trực tiếp trên
  trình duyệt hoặc cửa sổ Windows thật ở 1280×800 và 1024×768 cho các màn sau 04/12 và các màn mới
  (PR #69, #72, #73, #78, #80).
- Đã có: hướng dẫn sử dụng (`docs/guide/HUONG_DAN_SU_DUNG.md`) và hướng dẫn vận hành
  (`docs/guide/HUONG_DAN_VAN_HANH.md`: cài, dữ liệu nằm đâu, mô hình AI, GPU, nâng cấp, xóa dữ
  liệu, sao lưu và khôi phục, sự cố).
- Bảng truy vết yêu cầu → mã/test/bằng chứng (cập nhật 22/12/2026 theo `main` tại `c1ad91a6`):
  [TRUY_VET_YEU_CAU.md](../product/TRUY_VET_YEU_CAU.md), một dòng cho mỗi ID trong ACCEPTANCE_LEDGER
  (93 ID: 48 XONG, 17 MỘT PHẦN, 2 CHỜ CHỦ DỰ ÁN, 15 BỎ, 1 KHÔNG CHẠY, 10 QUY TRÌNH) và bảng phụ
  24 dòng (23 XONG, 1 CHỜ CHỦ DỰ ÁN) cho các yêu cầu không có ID gốc. `scripts/traceability_check.py`
  kiểm bảng và các liên kết trong `docs/product`, `docs/process`; CI chạy nó qua
  `tests/python/test_traceability.py`.
- Kiểm định trên máy Windows sạch, ngắt mạng (bộ cài, và bản portable nếu giữ): chờ chủ dự án, cần
  bộ cài tải về được (mục 6) và máy hoặc VM sạch.

## Cách làm tiếp

Từ 20/12/2026 đã chốt tính năng: sau bản 0.1.2 chỉ sửa lỗi, kiểm thử, đóng gói và tài liệu. Làm tiếp phần còn
thiếu của mục 6–8 ở "Còn lại"; mã hóa bản sao lưu (mục 3) để sau đợt chốt này. Mỗi việc là một
nhánh và một PR:

1. Tạo nhánh mới từ `origin/main`, ví dụ `claude/<tên-việc>`.
2. Viết mã kèm test. Migration mới đánh số tiếp sau migration mới nhất (hiện là `0074`,
   `0074_settled_work`, gồm 74 migration `0001`–`0074`); mỗi migration cần file `contracts/migration-state-NN-*.json` (mã băm các file migration), một bước
   trong `contracts/migration-chain.json` và `SCHEMA_REVISION` trong
   `packages/foundation/src/cv_foundation/database.py` (file này xuống dòng kiểu CRLF). Không
   sửa migration đã merge, kể cả `0052_ai_proposal_down.sql`: migration lùi luôn chạy qua
   `apps/api/migrations/env.py`, nơi tự cấp lại quyền tạo cho `cv_guard` trước mỗi bước, nên
   file đó không phải lỗi.
3. Kiểm tra ở máy trước khi mở PR. Dừng dev stack trước, vì bước cuối tắt cụm PostgreSQL dùng
   chung (cổng 48891):
   - `node scripts/tasks.mjs format:check`, `node scripts/tasks.mjs lint`, tsc cho
     `packages/api-client`, `packages/ui`, `apps/desktop`;
   - `uv run python -m mypy`, `uv run python scripts/migration_check.py`;
   - `uv run python -m pytest tests/python`;
   - các test client `node tests/<tên>.mjs` (danh sách trong `.github/workflows/ci.yml`);
   - `uv run python scripts/test_postgres.py start`, `... prepare`, rồi
     `pytest tests/database` và `pytest tests/auth` với
     `--database-config .local/phase03/database-test.json` (khoảng 45 phút), rồi `... stop`.
4. Mở PR, một lượt rà soát độc lập (và Codex nếu còn lượt), sửa hết góp ý, ghi kết quả kiểm tra
   vào mô tả PR. CI chạy ở đâu (quyết định của chủ dự án ngày 08/12/2026, xác nhận 12/12/2026):
   - PR lớn chạy CI trên GitHub. PR lớn là PR có migration, SQL hay hàm bảo mật, route API, vỏ
     desktop, nhiều file, đụng `tests/auth`, hoặc là PR tổng cuối một đợt. Đẩy lên không kèm
     `[skip ci]`; chờ CI của PR xanh rồi hỏi chủ dự án trước khi merge vào `main`.
   - PR nhỏ (tài liệu, câu chữ, một thay đổi giao diện hay script gọn) chỉ kiểm ở máy: chạy các
     kiểm tra liên quan ở bước 3, ghi kết quả vào mô tả PR, và đưa `[skip ci]` vào mọi commit
     cũng như tiêu đề commit merge để không tốn phút GitHub Actions.
   - Đừng viết cụm `[skip ci]` trong nội dung commit của PR lớn, kể cả khi chỉ nhắc tới quy tắc:
     GitHub bỏ qua CI với mọi commit có cụm đó.
5. Sau khi merge PR lớn, xem CI của lần đẩy lên `main`; đỏ thì sửa ngay.
6. Cập nhật file này: chuyển mục đã xong sang phần "Đã xong".

Chạy ứng dụng để thử tay: `uv run python -m scripts.dev_stack` (API và cơ sở dữ liệu), rồi mở
desktop ở `http://127.0.0.1:1427` (dùng 127.0.0.1, không dùng localhost). Không chạy
`dev_stack --reset` trên dữ liệu đang dùng. AI dùng GPU nếu worktree có `.local/runtime-cuda`
hoặc `.local/runtime-vulkan`; cài bằng `uv run python -m scripts.gpu_backend install`.

Giữ nguyên các nguyên tắc nền: nhân viên quyết định, AI chỉ đề xuất; "Chưa rõ" không bao giờ là
0; hồ sơ gắn cố định với bộ tiêu chí đã duyệt; ước tính AI không bao giờ thành điểm hay vào báo
cáo; dữ liệu mẫu chỉ là dữ liệu tổng hợp.

## Việc của chủ dự án

- Đổi mật khẩu tài khoản demo đã lộ trong chat trước đây (chưa có xác nhận đã đổi).
- Thử sao lưu, xóa, khôi phục trên bản cài thật (mục 3 phần "Còn lại").
- Thử trợ năng trực tiếp ở 1280×800 và 1024×768 cho các màn sau 04/12 và các màn của PR #69, #72,
  #73, #78, #80 (mục 8 phần "Còn lại").
- Chốt giữ hay bỏ bản portable và trả lời các câu ở mục 15 của
  [PACKAGING.md](../architecture/PACKAGING.md) (portable, quên mật khẩu quản trị viên, giấy phép, máy
  sạch); tài liệu đang mâu thuẫn về portable (xem mục 6 phần "Còn lại").
- Chuẩn bị một máy hoặc máy ảo Windows 11 sạch để thử bộ cài mới nhất, gồm cả màn thêm AI và
  quét máy.
- Giấy phép: bộ cài hiện chỉ kèm runtime CPU, còn mô hình được tải hoặc nhập riêng, nên câu hỏi
  phân phối lại mô hình LiquidAI d1-3B và DLL CUDA không còn chặn bộ cài. Còn cần chủ dự án đọc và
  chấp nhận điều khoản LFM Open License v1.0 và của NVIDIA, và xác nhận căn cứ phân phối các DLL
  VC++ lấy từ Visual Studio trên runner GitHub.
- Chạy test đầu-cuối `tests/ui/m1-evaluation.spec.ts` trên dev stack thật trên máy mình: spec đọc tài
  khoản quản trị dev do `scripts.dev_stack` tạo (`.local/dev/admin.json`); không có trong CI.
