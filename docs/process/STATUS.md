# Trạng thái dự án

Cập nhật 13/12/2026. Kế hoạch gốc: 30 phase còn lại (16–45) gộp thành 6 mốc M0–M5, hai AI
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

## Đang làm

Phần này được cập nhật sau mỗi bước, để phiên làm việc sau (hoặc người khác) biết việc đang dở ở
đâu. Cập nhật lần cuối: 15/12/2026.

- **Đang làm (15/12/2026) – PR A1: hộp thư nội bộ và thông báo chung, phần cơ sở dữ liệu và API.**
  Chủ dự án duyệt 15/12 (một máy, offline). Nhánh `claude/staff-chat`, chưa commit; chỉ có
  migration `0061_staff_chat`, API, hợp đồng, test và tài liệu, chưa có giao diện desktop:
  - mỗi nhân viên có một hộp thư với quản trị viên (tạo khi gửi tin đầu tiên); nhân viên chỉ thấy
    hộp thư của mình, quản trị viên thấy và trả lời mọi hộp thư; tin nhắn 1–2000 ký tự, không
    sửa; có thể gắn một hồ sơ ứng tuyển người gửi đang mở được; người đọc không còn quyền chỉ
    thấy mã `unavailable` (giao diện sẽ ghi "Hồ sơ không còn trong phạm vi của bạn");
  - tin gắn hồ sơ nằm trong phạm vi riêng tư của hồ sơ đó nên mọi đường xóa ứng viên đều xóa nó;
    quản trị viên xóa tay tin nhắn hoặc thông báo thì để lại dòng `audit_event` không có nội dung
    và giữ khóa gửi của người viết (`cv.support_deleted_key`), nên gửi lại không đưa tin đã xóa về;
  - thông báo chung do quản trị viên đăng, lưu trữ, xóa; mọi người đánh dấu đã đọc; đếm chưa
    đọc (tin nhắn và thông báo) để desktop hỏi định kỳ;
  - test đã dùng tên mới của `main` sau PR #65 (`network_fixture`, `test_applications`,
    `test_application_migration`): phải rebase lên `origin/main` trước khi chạy `tests/auth`;
  - còn lại: rebase, chạy `tests/auth/test_staff_chat.py` và các test `tests/auth` đổi HEAD trên
    PostgreSQL, rà soát, mở PR; sau đó PR A2 (giao diện).
- **Vừa merge vào `main` (12/12/2026):** mục 3 "Sao lưu và khôi phục" xong phần mã.
  - PR #56: lệnh `backup`, `backup-inspect`, `restore` (cả `--pre-upgrade` và cụm hỏng) và
    `recover-secrets`; bản thiết kế `docs/design/BACKUP_RESTORE.md`; mục 6, 8, 9, 10 của hướng dẫn
    vận hành viết theo lệnh thật.
  - PR #57: màn **Sao lưu và khôi phục** trong Cài đặt (sao lưu nền, kiểm tra bản sao lưu, khôi
    phục ở lần mở sau, nhắc xóa bản cũ hơn 30 ngày). Codex không còn góp ý, CI trên GitHub xanh.
  - PR #58: quy tắc CI trong mục "Cách làm tiếp" (PR nhỏ kiểm ở máy, PR lớn chạy trên GitHub).
- **Chờ chủ dự án:** thử sao lưu, xóa, khôi phục, mở lại và đăng nhập lại trên bản cài thật (cần
  chủ dự án đăng nhập).
- **Đang làm – mục 5: lô 100 CV.** Nhánh `claude/batch-100` (chưa đẩy, worktree trong thư mục
  scratchpad của phiên):
  - trần một lượt sàng lọc đã đổi từ 50 lên 100 ở ba tệp `infra/config/*.json`, README và hướng
    dẫn sử dụng; không cần migration (SQL nhận trần 1–1000);
  - đang viết `scripts/batch100_cvs.py` (sinh 100 CV tổng hợp chi tiết như CV thật, chất lượng
    từ rất tốt đến tệ, ghi hạng dự kiến trong fixture nhưng không in vào PDF),
    `scripts/demo_pdfs.mjs --fixture`, và `scripts/batch100.py` (dựng bản standalone tạm, tạo
    quản trị viên bằng mật khẩu ngẫu nhiên chỉ nằm trong bộ nhớ, chạy cả lô qua API thật như
    desktop, đo thời gian, lỗi, trích dẫn, đỉnh RAM theo tiến trình và VRAM);
  - rủi ro cần đo: bảng xếp hạng đọc đủ 100 dòng hai lần cho mỗi CV (giới hạn 10 giây), chấm lại
    100 hồ sơ trong một giao dịch, đóng ứng dụng giữa chừng làm mất các job AI đang chờ;
  - 100 CV tổng hợp đã sinh và kết xuất (`.local/batch100-real/`, hạng: 10 rất tốt, 20 tốt, 30
    trung bình, 20 yếu, 15 tệ, cộng 5 CV gian lận); cả 100 qua bộ đọc PDF thật;
  - chạy thử 6 CV với CUDA (12/12) đạt: 6/6 xong, AI khoảng 35 giây mỗi CV, bảng xếp hạng p95
    208 ms, RAM ứng dụng đỉnh khoảng 3,8 GB, VRAM 3,4 GB, dọn sạch tiến trình;
  - đủ 100 CV với CUDA (13/12) đạt: 100/100 xong, không lỗi; 65 phút cả lô (nạp 8,8 phút), AI
    khoảng 38 giây mỗi CV; bảng xếp hạng p95 1,77 giây, chậm nhất 4,96 giây ở 100 dòng (giới hạn
    10 giây); RAM ứng dụng đỉnh 3,9 GB, VRAM 4,0 GB; chấm lại 100 hồ sơ 366 ms; 5/5 CV gian lận
    bị gắn cờ, 0/95 CV sạch bị gắn nhầm; tương quan hạng CV với mức AI trên tiêu chí đã rõ 0,75;
  - lượt CPU 100 CV (13/12) dừng giữa chừng khi chủ dự án tắt máy: 63 xong, 3 lỗi AI_TIMEOUT,
    khoảng 5–6 phút mỗi CV; dữ liệu một phần ở `.local/batch100/full100-cpu.json` của worktree;
  - chủ dự án duyệt (13/12) "ước tính trên các tiêu chí đã rõ (k/n tiêu chí) — chưa đủ" trên bảng
    sàng lọc, giữ thứ tự mặc định (một danh sách, cần ít nhất 2 tiêu chí và 1/2 trọng số); ngưỡng
    "AI chưa đủ chắc chắn" chỉ đổi sau khi đo và hỏi chủ dự án;
  - bản thiết kế: `board-final-spec.json` trong thư mục scratchpad của phiên (bảng làm theo tập
    `cv.screening_board_v3` trong migration 0060, đọc một dòng cho màn nạp CV, poll thích ứng,
    ước tính một phần tính bằng phân số chính xác ở API);
  - 13/12: đã viết xong (commit WIP trên nhánh): ước tính một phần (API, client, bảng ba nhóm,
    nhãn, hướng dẫn sử dụng), migration `0060` với `cv.screening_board_v3` làm theo tập và đọc
    một dòng cho màn nạp CV, poll 5 giây khi còn việc và 30 giây khi rảnh, script ghi xác suất
    từng mức và lệnh `--sweep`; ở máy: `tests/python` 2219, `tests/database` 94, `tests/auth` 744
    đều đạt;
  - chạy lại 100 CV bằng GPU với bảng mới (`full100-cuda-v2`, 13/12): 100/100 xong, không lỗi;
    máy bận hơn lượt trước (AI 54 giây mỗi CV thay vì 38) nên bảng đọc lúc AI chạy p50 1,7 giây;
    đo riêng trên máy rảnh ở 100 dòng: `screening_board_v3` p50 141 ms, bản cũ (v2 + gợi ý)
    284 ms; phần lớn còn lại là kiểm quyền từng hồ sơ (`application_visible_v1`, khoảng 0,8 ms
    mỗi hồ sơ, có ghi nghĩa vụ kiểm toán) nên giữ nguyên, không làm phương án B2;
    tương quan hạng CV với thứ tự bảng 0,76;
  - sweep ngưỡng AI 2 (`b100-sweep.md` trong `.local/batch100-keep` của worktree audit): ở
    0,50/0,10 có 200/400 tiêu chí có mức, tương quan 0,75; 0,40/0,10 cho 257/400, tương quan
    0,86, 1 mức mới trông lạ; 0,35/0,05 cho 295/400, tương quan 0,89, 2 mức lạ. **Chủ dự án
    chọn 0,40/0,10 (13/12/2026)**; đã đổi ba tệp `infra/config/*.json`, `APP_THRESHOLDS` trong
    `scripts/batch100.py`, test và tài liệu; `tests/python` 2252 đạt;
  - lượt CPU 100 CV mới (`full100-cpu-v2`) đã dừng tối 13/12 theo yêu cầu chủ dự án (máy cần
    nghỉ, lượt này cần 8–10 giờ): xong nạp 100 CV, AI mới xong 1 CV; báo cáo ghi `aborted`;
    trình chạy không nhận Ctrl+C gửi từ ngoài nên đã tắt bằng lệnh dừng tiến trình, không còn
    tiến trình nào, thư mục tạm đã xóa;
  - **còn lại:** một ngày máy rảnh, chạy CPU khoảng 20 CV (khoảng 2 giờ, chạy sao cho dừng sạch
    được); tài liệu kết quả báo CPU từ lượt 20 CV đó cùng lượt 63 CV cũ (mã cũ, dừng giữa
    chừng); bằng chứng cả lô là hai lượt 100 CV bằng CUDA; sau đó mở PR (PR lớn, CI trên
    GitHub).
- **Mục 8 (13–14/12):** PR #59 đã merge (`cb7f99f2`). Rà mục 8 (20 phát hiện đã kiểm chứng), làm
  ba nhánh, mỗi nhánh có một lượt rà soát độc lập và đã sửa theo góp ý; đã mở PR, chờ Codex và CI:
  - PR #60 `claude/log-safety`: log chỉ ghi loại lỗi, mã và vị trí mã, không ghi nội dung lỗi;
    `pg_dump`/`pg_restore` chỉ giữ dòng của chính chương trình; PR lớn, CI trên GitHub;
  - PR #61 `claude/a11y-new-screens`: 16 lỗi trợ năng ở các màn mới; PR lớn, CI trên GitHub; còn
    cần thử trong trình duyệt ở 1280×800 và 1024×768;
  - PR #62 `claude/traceability`: bảng truy vết `docs/product/TRUY_VET_YEU_CAU.md` (93 yêu cầu)
    kèm script kiểm, ghi kết quả quét phụ thuộc 13/12 (không có lỗ hổng mới), sửa các mục "Còn lại"
    đã cũ; PR nhỏ (`[skip ci]`).
  Sau khi merge: cập nhật các dòng MỘT PHẦN trong bảng truy vết trỏ tới các nhánh này.
- **14/12:** chủ dự án đổi lượt CPU thành 40 CV. Đang chạy `cpu40-v2` (`--device cpu --cvs 40
  --rescore`); dừng sạch được bằng cách tạo `.local/batch100/cpu40-v2.stop` (commit `24d6af2b`).
  PR #61 CI xanh, Codex không góp ý; PR #62 Codex không góp ý: cả hai chờ chủ dự án đồng ý merge.
  PR #60: bản sửa góp ý Codex đã sửa thêm (dấu nháy trong chữ như "can't" không còn bị coi là dấu
  ngoặc; `ebed28f0`, sao lưu ở `wip/log-safety-codex-fix`); chờ lượt CPU xong mới chạy lại toàn
  bộ `tests/python` để khỏi làm sai số đo. File giao việc cho Gemini đã soạn ở nhánh
  `claude/gemini-brief` (`docs/process/GIAO_VIEC_GEMINI.md`), mở PR sau khi #62 merge.
- **14/12, lượt CPU 40 CV dừng sớm vì phát hiện lỗi:** CV đầu (chạy một mình) xong sau 255 s,
  nhưng ba mẻ 5 CV sau đó đều hỏng hết: hai mẻ `AI_TIMEOUT` sau 1023 s và 1141 s (khoảng 205 s mỗi
  CV), một mẻ `AI_START_TIMEOUT` (nạp lại mô hình mất 77 s, hạn 60 s). Lượt CPU ngày 12/12 cũng sát
  hạn: mẻ 5 CV mất 853–1101 s, có 3 việc `AI_TIMEOUT`. Mã AI không đổi giữa hai lượt. Giả thuyết:
  một request AI 1 trên CPU này chạm hạn `request_timeout_ms` 180 s, tiến trình bị khởi động lại,
  mất bộ nhớ đệm prompt, nên các CV sau cũng quá hạn. Đã kiểm: máy rảnh thì mỗi request AI 1
  20–81 s, mẻ 5 CV qua ứng dụng (`cpu6-diag`) xong cả 6 CV, 918 s; khi 12 lõi bị chiếm thì
  llama-server không khởi động nổi trong 60 s (`AI_START_TIMEOUT`, lúc rảnh 2,8 s). Nguyên nhân:
  AI trên CPU sụp tốc độ khi máy bận việc khác (`threads_batch` 16 = mọi lõi logic). Lúc lượt 40
  CV chạy, máy đang chạy test và xóa worktree. Đo thêm (1 CV, `scripts.ai_check`): 4 lõi bận thì
  chậm khoảng 25% (request AI 1 dài nhất 76 s), vẫn xa hạn 180 s; 12 lõi bận thì sập. Không thử
  được `threads_batch` 8: số luồng nằm trong cấu hình đã kiểm định (`LOCAL_AI_PROMPT_MISMATCH`),
  đổi phải kiểm định lại. Kết luận: giới hạn ghi vào tài liệu kết quả (AI trên CPU cần máy không
  chạy việc nặng khác); báo cáo lượt hỏng giữ ở `cpu40-v2-contended.json`. Đã chạy lại lượt 40 CV
  (`cpu40-v3`) trên máy rảnh, không chạy gì nặng song song. PR #60: bản sửa góp ý Codex đã đẩy
  (`ebed28f0`), `tests/python` 2119 đạt (34 lỗi tối 13/12 cũng do máy bận), đã trả lời và đóng
  luồng góp ý. Codex rà lại thì thấy thêm một góp ý P2: giá trị có dấu ngoặc kép bên trong
  (`"a "x" b"`) lọt phần giữa. Đã sửa ở `58532031`: dòng bị cắt tại dấu ngoặc đầu tiên mở một
  giá trị, sau đó chỉ giữ dòng có chữ cố định; một lượt rà soát độc lập còn tìm ra Windows tiếng
  Đức hay tiếng Pháp làm `pg_restore` dịch thông báo (ngoặc `» «`, dòng `Detail:`), nên chương trình
  giờ chạy với `LANGUAGE`/`LC_MESSAGES`/`LANG` = `C` (đã đo trên PostgreSQL 18). Đã trả lời và đóng
  luồng góp ý; chờ CI và hỏi chủ dự án trước khi gọi Codex rà lại. Lượt 40 CV: 11 xong sau 45 phút,
  chưa lỗi.
  Dừng bằng tệp `.stop`: dọn sạch, không còn tiến trình. PR #61 (`7feea123`) và #62
  (`8666fa67`) đã merge; PR #63 (file giao việc Gemini) đang chờ Codex.
- **14/12 chiều:** PR #60 đã merge (`f53ca037`). Lượt `cpu40-v3` xong: 40/40 đạt, 0 lỗi, 127,9 phút,
  mỗi CV p50 192 s, p95 227 s, llama-server tối đa 3,8 GB (báo cáo chép vào `.local/batch100-keep`).
  Đang làm: viết lại README theo yêu cầu chủ dự án (giọng người viết thật, thêm mục "Hiệu năng đo
  thực tế" với số CUDA 100 CV và CPU 40 CV). Bản nháp do workflow viết ở scratchpad
  `README.draft.md` (có thể mất); worktree đọc `scratchpad/readme-main` (origin/main). Việc tiếp:
  merge origin/main vào `claude/batch-100`, đặt README mới, viết tài liệu kết quả lô, mở PR lớn.
- **Tạm dừng đêm 13→14/12 theo yêu cầu chủ dự án. Việc còn lại, theo thứ tự:**
  1. PR #60 (log): Codex có một góp ý P2 (giá trị trong ngoặc kép kéo dài nhiều dòng có thể lọt nửa
     đầu vào `pg_restore.log`). Đã sửa và commit ở máy (`21f32d23`, chưa đẩy): che ngoặc kép trên
     cả đoạn trước khi tách dòng, cắt dòng tại dấu ngoặc còn mở; `test_safe_logging.py` 17 đạt.
     Bản sao lưu: nhánh `wip/log-safety-codex-fix` trên GitHub (đẩy nhánh riêng không chạy CI).
     Nhưng `pytest tests/python` toàn bộ báo 34 lỗi chưa rõ nguyên nhân (lượt trước khi sửa: 2116
     đạt): tìm nguyên nhân, sửa, chạy lại, rồi đẩy lên, trả lời và đóng luồng góp ý của Codex.
  2. PR #61 (trợ năng) và PR #62 (truy vết): chờ Codex rà xong; sửa góp ý nếu có; xem CI của #61.
  3. Merge #60, #61, #62 khi Codex sạch trên commit cuối và chủ dự án đồng ý; sau đó cập nhật các
     dòng MỘT PHẦN trong `TRUY_VET_YEU_CAU.md`.
  4. Lượt CPU khoảng 20 CV (khoảng 2 giờ, chạy sao cho dừng sạch được), rồi viết tài liệu kết quả
     lô 100 CV và mở PR nhánh `claude/batch-100` (PR lớn, CI trên GitHub; gộp cả đổi ngưỡng AI 2
     0,40/0,10 và các ghi chép STATUS này).
  5. Viết file md yêu cầu cho Gemini (mục còn lại của STATUS, nguyên tắc, cách kiểm tra từng việc,
     cách giao lại để Claude rà soát), rồi báo chủ dự án đường dẫn.
  Lưu ở đâu (thư mục scratchpad của phiên có thể bị xóa khi khởi động lại máy): mọi nhánh đã đẩy
  lên GitHub (`claude/batch-100`, `claude/log-safety`, `claude/a11y-new-screens`,
  `claude/traceability`, `wip/log-safety-codex-fix`); worktree mất thì tạo lại từ các nhánh đó.
  Báo cáo đo, 100 CV tổng hợp (`batch100-real`), kết quả rà mục 8 (`s8-audit.json`,
  `s8-build.json`) ở `.local/batch100-keep` của worktree `project-audit-codex-review-535c72`.
  6. Việc cần chủ dự án: chạy `release.yml` bằng tay để có bộ cài (phân phối công khai, phải hỏi
     trước); thử trên máy Windows sạch; quyết giữ hay bỏ bản portable và các câu ở `PACKAGING.md`
     mục 15; test đầu-cuối `tests/ui/m1-evaluation.spec.ts` chạy trên máy chủ dự án; thử trợ năng
     trong trình duyệt ở 1280×800 và 1024×768.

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
`main` sau mỗi đợt và đều xanh. Head schema hiện tại: `0057_fairness_check`.

## Còn lại

Rà soát toàn bộ phạm vi ngày 08/12/2026, đối chiếu với mã trên `main`. Thứ tự dưới đây là thứ tự
sẽ làm; mỗi mục một PR.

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

### 5. Lô 100 CV và đo tài nguyên (phase 32, 44)

- Trần một lượt sàng lọc hiện là 50 CV; nâng lên 100.
- Sinh 100 CV PDF tổng hợp; script chạy cả lô qua API thật, ghi thời gian, lỗi, trích dẫn và đỉnh
  bộ nhớ của cả cây tiến trình (PostgreSQL, API, llama-server, desktop); ghi thêm VRAM khi chạy
  GPU.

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
  Runtime GPU chưa cài được trong ứng dụng; vẫn cài tay bằng `scripts.gpu_backend`.
- Danh mục văn bản giấy phép (xong, PR #44): `scripts/release_licenses.py` gom giấy phép của mọi
  thành phần vào `payload\licenses` kèm `README.txt`, thiếu văn bản thì dừng build; `release.yml`
  kiểm các file đó sau khi cài.
- Sao lưu và khôi phục (kèm lệnh `recover-secrets`) đã xong ở mục 3.
- Còn lại:
  - Chưa có bộ cài để tải về: `release.yml` chưa từng được chạy bằng tay, mà chỉ lượt chạy tay mới
    tải bộ cài lên làm artifact (kèm `SHA256SUMS.txt`, giữ 14 ngày). Repo công khai nên artifact là
    bản phân phối công khai; hỏi chủ dự án trước khi chạy.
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
- Còn lại: thử nâng cấp giữa hai bộ cài thật. Việc này chờ có bản phát hành thứ hai: hiện chỉ có
  phiên bản 0.1.0 và chưa có bộ cài nào được tải lên (mục 6). Test hiện tại giả lập "bản cũ" bằng
  payload bỏ migration cuối (`tests/standalone/test_upgrade_backup.py`), không cài đè bộ cài thật.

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
- Rà log không chứa chữ CV hay bí mật: đang làm ở nhánh `claude/log-safety`, chưa merge.
- Rà trợ năng các màn hình mới (bàn phím, focus, 1280×800 và 1024×768): đang làm ở nhánh
  `claude/a11y-new-screens`, chưa merge.
- Đã có: hướng dẫn sử dụng (`docs/guide/HUONG_DAN_SU_DUNG.md`) và hướng dẫn vận hành
  (`docs/guide/HUONG_DAN_VAN_HANH.md`: cài, dữ liệu nằm đâu, mô hình AI, GPU, nâng cấp, xóa dữ
  liệu, sao lưu và khôi phục, sự cố).
- Bảng truy vết yêu cầu → mã/test/bằng chứng (xong, 13/12/2026):
  [TRUY_VET_YEU_CAU.md](../product/TRUY_VET_YEU_CAU.md), một dòng cho mỗi ID trong ACCEPTANCE_LEDGER
  (93 ID: 47 XONG, 18 MỘT PHẦN, 2 CHỜ CHỦ DỰ ÁN, 15 BỎ, 1 KHÔNG CHẠY, 10 QUY TRÌNH) và một bảng
  phụ cho các yêu cầu không có ID gốc. `scripts/traceability_check.py` kiểm bảng và các liên kết
  trong `docs/product`, `docs/process`; CI chạy nó qua `tests/python/test_traceability.py`.
- Kiểm định trên máy Windows sạch, ngắt mạng (bộ cài, và bản portable nếu giữ): chờ chủ dự án, cần
  bộ cài tải về được (mục 6) và máy hoặc VM sạch.

## Cách làm tiếp

Làm lần lượt các mục ở phần "Còn lại", từ mục 1. Mỗi mục là một nhánh và một PR:

1. Tạo nhánh mới từ `origin/main`, ví dụ `claude/<tên-việc>`.
2. Viết mã kèm test. Migration mới đánh số tiếp sau migration mới nhất (hiện là `0061`); mỗi
   migration cần file `contracts/migration-state-NN-*.json` (mã băm các file migration), một bước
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
- Quyết định có chạy `release.yml` bằng tay để có bộ cài tải về không (artifact công khai, giữ 14
  ngày).
- Chốt giữ hay bỏ bản portable và trả lời các câu ở mục 15 của
  [PACKAGING.md](../architecture/PACKAGING.md) (portable, quên mật khẩu quản trị viên, giấy phép, máy
  sạch); tài liệu đang mâu thuẫn về portable (xem mục 6 phần "Còn lại").
- Chuẩn bị một máy hoặc máy ảo Windows 11 sạch để thử bộ cài khi có artifact.
- Giấy phép: bộ cài hiện chỉ kèm runtime CPU, còn mô hình được tải hoặc nhập riêng, nên câu hỏi
  phân phối lại mô hình LiquidAI d1-3B và DLL CUDA không còn chặn bộ cài. Còn cần chủ dự án đọc và
  chấp nhận điều khoản LFM Open License v1.0 và của NVIDIA, và xác nhận căn cứ phân phối các DLL
  VC++ lấy từ Visual Studio trên runner GitHub.
- Chạy test đầu-cuối `tests/ui/m1-evaluation.spec.ts` trên dev stack thật trên máy mình: spec đọc tài
  khoản quản trị dev do `scripts.dev_stack` tạo (`.local/dev/admin.json`); không có trong CI.
