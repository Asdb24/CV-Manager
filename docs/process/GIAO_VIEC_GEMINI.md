# Giao việc cho Gemini

Ngày lập: 14/12/2026. Người lập: Claude (trưởng nhóm). Người duyệt: chủ dự án.

Từ ngày 14/12/2026, theo quyết định của chủ dự án ngày 13/12/2026, Gemini làm các việc còn lại của
dự án. Claude rà soát, chạy CI, mở PR và merge. Chủ dự án duyệt mọi lần merge vào `main`.

Đọc hết file này trước khi bắt đầu. Đọc thêm:

- [STATUS.md](STATUS.md): tình trạng dự án, mục "Còn lại", mục "Cách làm tiếp";
- [DEVELOPMENT.md](DEVELOPMENT.md): cài đặt và chạy ở máy;
- [TRUY_VET_YEU_CAU.md](../product/TRUY_VET_YEU_CAU.md): từng yêu cầu, trạng thái và phần còn thiếu;
- [ACCEPTANCE_LEDGER.md](../product/ACCEPTANCE_LEDGER.md) và [DEFERRED_SCOPE.md](../product/DEFERRED_SCOPE.md):
  phạm vi đã chốt và phần đã bỏ.

## 1. Nguyên tắc nền (không được đổi)

- Nhân viên quyết định, AI chỉ đề xuất. Ước tính AI không bao giờ thành điểm, không vào báo cáo,
  CSV hay PDF.
- "Chưa rõ" không bao giờ là 0. Tiêu chí có trọng số mà chưa rõ thì không có tổng điểm.
- Hồ sơ gắn cố định với bộ tiêu chí đã duyệt.
- AI chạy cục bộ (llama.cpp), không gọi dịch vụ AI bên ngoài. Prompt chấm `m2-v14` và
  `contracts/model-manifest.json` không đổi nếu chủ dự án chưa đồng ý. Ngưỡng AI 2 là 0,40/0,10
  (quyết định 13/12/2026); đổi nữa phải đo trước và hỏi chủ dự án.
- Chỉ dùng dữ liệu tổng hợp. Không đưa CV thật, tên thật hay liên hệ thật vào repo, test hay log.
- Giao diện viết bằng tiếng Việt. Dùng thành phần và token chung trong `packages/ui`; có điều hướng
  bàn phím, focus rõ; kiểm ở 1280×800 và 1024×768.
- Migration chỉ thêm mới, đánh số tiếp theo số lớn nhất trên `main`. Không sửa migration đã merge.
  Mỗi migration cần `contracts/migration-state-NN-*.json`, một bước trong
  `contracts/migration-chain.json` và `SCHEMA_REVISION` trong
  `packages/foundation/src/cv_foundation/database.py`.
- Một số file xuống dòng kiểu CRLF (`database.py`, `docs/architecture/ARCHITECTURE.md`,
  `CONFIGURATION.md`, `DATA_FLOW.md`). Giữ nguyên kiểu xuống dòng khi sửa.
- Log không được chứa chữ trong CV, giá trị dữ liệu hay bí mật (xem `cv_foundation.safe_logging`).

## 2. Giới hạn khi làm việc

- Mỗi việc một worktree và một nhánh riêng, tạo từ `origin/main`:
  `git worktree add ..\cv-gemini-<việc> -b gemini/<việc> origin/main`. Không làm trong thư mục gốc
  của dự án, trong worktree của Claude (`.claude/worktrees/...`) hay trong worktree Gemini cũ
  (`cv-gemini-g1` đến `cv-gemini-g8`).
- Không merge vào `main`, không mở PR, không push lên `main`, không force-push. Chỉ push nhánh
  `gemini/<việc>` của mình.
- Không commit `.local/`, `.claude/`, mật khẩu, khóa, token hay tệp tài khoản (`admin.json`,
  `demo-accounts.json`). Không in mật khẩu ra màn hình hay log.
- Không chạy `python -m scripts.dev_stack --reset` trên dữ liệu đang dùng.
- Không tải tệp hay cài gói mới từ mạng nếu chủ dự án chưa đồng ý. Dùng `uv sync --offline` và
  `npm ci --offline`.
- Không đọc, liệt kê hay ghi `.local/ai-corpus/`.
- Việc nào cần chủ dự án quyết thì dừng và hỏi; không tự quyết thay.

## 3. Danh sách việc

Thứ tự là thứ tự nên làm. "Lớn" hay "nhỏ" theo quy tắc CI ở mục 4. Mỗi việc ghi mã yêu cầu trong
bảng truy vết; làm xong thì sửa dòng đó.

### G-1. Hủy việc AI và lượt sàng lọc từ máy chủ (UX-005) — lớn

- Hiện desktop chỉ ngừng hỏi trạng thái; việc AI vẫn chạy tiếp trên máy chủ.
- Làm: hàm SQL (migration mới) và route API cho nhân viên hủy một việc AI đang chờ hoặc đang chạy,
  và hủy các việc còn lại của một lượt sàng lọc. Worker dừng việc đang chạy ở điểm an toàn kế tiếp
  (giữa hai lần gọi mô hình), ghi trạng thái `cancelled` với mã lỗi an toàn. Nút "Dừng" trên màn
  chấm và bảng sàng lọc gọi route đó.
- Xong khi: hủy được cả việc đang chờ và đang chạy; việc đã hủy không ghi đề xuất; có test trong
  `tests/auth` (quyền, RLS, trạng thái) và test client `.mjs` cho nút.

### G-2. Lời giải thích tiếng Việt từ dữ liệu đã lưu (SCR-006) — nhỏ hoặc lớn tùy cách làm

- Hiện màn chấm và báo cáo in liệt kê tiêu chí, mức, căn cứ, bắt buộc, tổng và khuyến nghị, nhưng
  không có đoạn văn giải thích. Lời văn chỉ có trong đề xuất của AI 1.
- Làm: một hàm thuần (TypeScript, trong `apps/desktop/src/applications/review/`) viết vài câu tiếng
  Việt từ dữ liệu đã lưu: tiêu chí nào đạt mức nào, tiêu chí nào chưa rõ và vì sao không có tổng,
  tiêu chí bắt buộc nào chưa đạt. Không dùng AI. Hiện ở màn chấm và trong báo cáo in.
- Xong khi: có test `.mjs` cho các trường hợp đủ điểm, thiếu tiêu chí, bắt buộc chưa đạt; câu chữ
  qua kiểm tra của skill `better-writing`.

### G-3. Quét phụ thuộc tự động trong CI (SEC-008, DEPENDENCY_SCAN) — lớn

- Làm: một job trong `.github/workflows/ci.yml` chạy OSV cho `uv.lock`, `Cargo.lock` và
  `npm audit` cho `package-lock.json`. Danh sách ngoại lệ nằm trong một file của repo, mỗi ngoại lệ
  có lý do và ngày (bắt đầu từ ngoại lệ ghi ở `DEPENDENCY_SCAN.md`).
- Xong khi: job đỏ khi có thông báo mới ngoài danh sách ngoại lệ; `DEPENDENCY_SCAN.md` ghi cách đọc
  kết quả.

### G-4. Tài liệu mức bảo vệ thật của ứng dụng (SEC-008) — nhỏ

- Làm: `docs/architecture/MUC_BAO_VE.md` mô tả thật những gì ứng dụng bảo vệ và không bảo vệ: dữ liệu
  trên đĩa không mã hóa, bản sao lưu không mã hóa (quyết định 09/12/2026), ai có quyền Windows trên
  máy thì đọc được, log giữ gì và bỏ gì, mạng chỉ loopback. Mỗi câu dẫn tới mã hoặc test chứng
  minh. Không viết điều chưa có.

### G-5. Biên bản rà mã cứng (CFG-005) — nhỏ

- Biên bản gần nhất là `docs/phases/PHASE_15_HARDCODE_REVIEW.md`. Chưa có biên bản cho M0–M3, 9 đợt
  nâng cấp và PR #36 trở về sau.
- Làm: rà các giá trị cứng (URL, đường dẫn, giới hạn, thời gian chờ, cỡ trang) trên đường chạy của
  các thay đổi đó, phân loại từng chỗ (đúng là hằng số, phải đưa vào cấu hình, lỗi), ghi biên bản
  `docs/audits/HARDCODE_REVIEW_2026_12.md`. Chỗ nào là lỗi thì làm một việc riêng để sửa.

### G-6. Bảng truy vết ghi lệnh, kết quả và môi trường (QAL-002) — nhỏ

- Làm: thêm cho mỗi dòng XONG lệnh chạy bằng chứng, kết quả và phiên bản môi trường (Python,
  Node, PostgreSQL, Windows), hoặc một bảng phụ theo nhóm. Cập nhật `scripts/traceability_check.py`
  và test của nó.

### G-7. Test đầu-cuối cho các luồng sau 04/12 (DOM-007, QAL-001) — lớn

- `tests/ui/m1-evaluation.spec.ts` chạy trên dev stack thật nhưng đọc tài khoản quản trị dev
  (`.local/dev/admin.json`). Hỏi chủ dự án trước khi chạy spec nào đọc tệp đó.
- Làm: spec mới cho tạo vị trí và bộ tiêu chí, nạp CV, lượt sàng lọc và ước tính AI, chấm ẩn danh,
  kiểm tra công bằng, in PDF, xóa dữ liệu. Chỉ dùng CV tổng hợp.
- Xong khi: chạy được trên máy chủ dự án; ghi lệnh và kết quả vào bảng truy vết.

### G-8. Bảng sàng lọc đọc nhanh hơn với 100 dòng — lớn

- Đo ngày 13/12 trên máy rảnh: đọc bảng 100 dòng mất khoảng 141 ms, phần lớn ở
  `application_visible_v1` gọi cho từng dòng (khoảng 0,8 ms mỗi dòng, có ghi nghĩa vụ kiểm toán).
- Làm: một hàm kiểm quyền xem theo tập (migration mới), giữ đúng quy tắc quyền và nghĩa vụ kiểm toán
  của hàm cũ; bảng sàng lọc dùng hàm mới.
- Xong khi: `tests/auth` chứng minh kết quả giống hệt hàm cũ (cùng dòng, cùng nghĩa vụ kiểm toán);
  có số đo trước và sau.

### G-9. Cài runtime GPU trong ứng dụng — lớn, hỏi chủ dự án trước

- Hiện runtime CUDA cài tay bằng `uv run python -m scripts.gpu_backend install`.
- Làm: mục trong Cài đặt (cạnh "Mô hình AI") để tải hoặc nhập runtime GPU, kiểm mã băm, rồi bật.
  Việc này tải tệp lớn từ mạng, nên hỏi chủ dự án trước khi bắt đầu.

### G-10. Thử trợ năng trong ứng dụng thật (UX-001, UX-002) — nhỏ, cần chủ dự án đăng nhập

- PR #61 đã sửa trong mã focus, thông báo, nhãn và cỡ của các màn mới, nhưng chưa ai thử trong ứng
  dụng thật.
- Làm: chạy dev stack, nhờ chủ dự án đăng nhập; đi qua Sao lưu, Mô hình AI, thiết lập lần đầu, xóa
  dữ liệu, kiểm tra công bằng, chấm ẩn danh, bảng sàng lọc ở 1280×800 và 1024×768, chỉ bằng bàn
  phím, và với NVDA. Ghi lỗi tìm được và ảnh chụp vào báo cáo; lỗi nào cần sửa thì làm thành việc
  riêng.

### Chờ chủ dự án (không làm khi chưa có quyết định)

- Bản portable (REL-012, CFG-003, CI-004) và các câu ở mục 15 của `docs/architecture/PACKAGING.md`.
- Chạy `release.yml` bằng tay để có bộ cài (bản phân phối công khai).
- WebView2 Fixed Version trong bộ cài (REL-002): tăng kích thước bộ cài.
- Kiểm định trên máy Windows sạch (REL-006), thử nâng cấp giữa hai bộ cài thật.
- Xếp hạng theo từ khóa (nhánh cũ `gemini/keyword-rank`).

## 4. Kiểm tra trước khi giao

Chạy ở worktree của việc, đủ các bước sau (chi tiết ở STATUS.md, mục "Cách làm tiếp"):

1. `node scripts/tasks.mjs format:check` và `node scripts/tasks.mjs lint`.
2. tsc cho `packages/api-client`, `packages/ui`, `apps/desktop`.
3. `uv run python -m mypy`, `uv run ruff check .`, `uv run ruff format --check .`.
4. `uv run python -m pytest tests/python`.
5. Các test client `node tests/<tên>.mjs` có trong `.github/workflows/ci.yml`.
6. Việc có migration, SQL hay route API: `uv run python scripts/migration_check.py`, rồi trên cụm
   test riêng `pytest tests/database` và `pytest tests/auth` với
   `--database-config .local/phase03/database-test.json`.
7. Việc đổi giao diện: chạy dev stack, kiểm ở 1280×800 và 1024×768, bằng bàn phím; chạy skill
   `ai-design-check`; chụp ảnh trước và sau.

Quy tắc CI (quyết định của chủ dự án): việc nhỏ chỉ kiểm ở máy và mọi commit có `[skip ci]`; việc
lớn (có migration, SQL, route API, vỏ desktop, nhiều file, đụng `tests/auth`) không được có cụm
`[skip ci]` trong bất kỳ commit nào, vì CI sẽ chạy trên GitHub khi Claude mở PR.

## 5. Cách giao lại cho Claude

1. Commit trên nhánh `gemini/<việc>` với tên `Asdb24` và email
   `92921533+Asdb24@users.noreply.github.com`; mỗi commit nói rõ thay đổi gì và vì sao.
2. Push nhánh: `git push origin gemini/<việc>`. Không mở PR.
3. Viết báo cáo giao việc `.local/gemini/<việc>_bao_cao.md` trong worktree của việc (không commit),
   gồm: việc nào (mã G-x và mã yêu cầu), file đã đổi, cách làm, lệnh kiểm tra đã chạy và kết quả
   (dán số đạt và lỗi), những gì chưa làm hay chưa kiểm, câu hỏi cho chủ dự án.
4. Chủ dự án báo cho phiên chính của Claude: "Gemini xong G-x, nhánh `gemini/<việc>`, báo cáo ở
   `<đường dẫn>`".
5. Claude rà soát, có thể trả lại kèm danh sách cần sửa. Gemini sửa trên cùng nhánh, push, cập nhật
   báo cáo. Khi đạt, Claude mở PR, chạy CI, xử lý góp ý của Codex, rồi hỏi chủ dự án trước khi
   merge.

Giao diện do Gemini thiết kế lại cũng đi theo cách này: chủ dự án báo cho phiên chính của Claude tên
nhánh hoặc thư mục; Gemini không tự gộp vào dự án.
