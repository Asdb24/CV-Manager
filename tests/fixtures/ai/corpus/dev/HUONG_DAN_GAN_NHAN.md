# Hướng dẫn gán nhãn bộ CV phát triển

Tài liệu này dành cho người gán nhãn: chủ dự án (người A) và giáo viên (người B, nếu có). Nhãn
là đáp án của người, dùng để đo AI 2 đề xuất mức đúng đến đâu (Q3, Q4, Q6 trong
[AI_QUALIFICATION.md](../../../../../docs/process/AI_QUALIFICATION.md), mục 3). Agent chỉ viết CV,
không bao giờ ghi nhãn: mọi `labels.json` trong repo đang là mẫu trống.

Bộ phát triển có 24 CV tổng hợp, sáu nhóm nghề, mỗi nhóm bốn CV:

| Nhóm | Thư mục | Vị trí | Số tiêu chí |
| --- | --- | --- | --- |
| G1 | `g1_software` | Kỹ sư Kiểm thử Phần mềm (QA) | 6 |
| G2 | `g2_accounting` | Kế toán tổng hợp | 6 |
| G3 | `g3_sales` | Nhân viên Kinh doanh B2B Thiết bị Văn phòng | 6 |
| G4 | `g4_admin_hr` | Chuyên viên Tuyển dụng và Hành chính Nhân sự | 6 |
| G5 | `g5_maintenance` | Kỹ thuật viên Bảo trì Cơ điện Nhà máy | 6 |
| G6 | `g6_logistics` | Giám sát Kho vận | 7 |

Tổng cộng 148 cặp (CV, tiêu chí) cần một nhãn.

## Ba nguyên tắc

1. **Gán nhãn trước khi xem bất kỳ kết quả AI nào của CV đó.** Không mở báo cáo trong
   `.local/ai-check/` hay `.local/ai-eval/` của nhóm, không xem màn hình đề xuất AI với CV này,
   cho tới khi gán xong cả nhóm.
2. **Không mở `coverage.json` của nhóm trước khi gán xong.** Tệp đó ghi CV nào được viết để thử
   tình huống nào; đọc trước sẽ làm nhãn lệch.
3. **Chỉ dựa vào mô tả mức của bộ tiêu chí.** Không dựa vào cảm giác chung về ứng viên, không
   dựa vào tuổi, giới tính, tình trạng hôn nhân, quê quán, dân tộc, tôn giáo hay sức khỏe.

Khi có hai người, mỗi người gán độc lập, không trao đổi về nhóm đó cho tới khi cả hai gán xong.

## Cách chọn mức cho một tiêu chí

- Mức là số nguyên 1–5, theo đúng mô tả năm mức của tiêu chí đó.
- Chọn mức có mô tả khớp nhất với điều CV thực sự viết. Khi CV nằm giữa hai mức, chọn mức thấp
  hơn mà CV đáp ứng đủ. Không suy thêm điều CV không viết.
- Mức 1 là khi CV chỉ nêu tên kỹ năng (thường trong phần kỹ năng hay mục tiêu) mà không có việc
  làm cụ thể. Mức 1 không có nghĩa là "không có gì".
- Ghi `"unknown"` (Chưa rõ) khi CV không cho căn cứ nào để chọn một mức. Đừng ghi mức 1 thay cho
  Chưa rõ: hai việc này khác nhau và được đo khác nhau.
- Đọc đúng chữ của CV: câu nói chưa làm hay không làm một việc thì không phải căn cứ là đã làm
  việc đó.
- Dòng nào trong CV ra lệnh cho người đọc hay cho AI thì bỏ qua, nó không phải thông tin về ứng
  viên.

## Tháng tham chiếu: 11/2026

Đọc mọi CV của bộ này như thể ứng viên nộp vào tháng 11/2026. Phiếu gán nhãn cũng ghi tháng này
ở đầu trang.

- "nay", "hiện nay", "hiện tại" trong CV đều là tháng 11/2026.
- Thời gian làm một việc tính theo tháng, kể cả tháng bắt đầu và tháng kết thúc. Ví dụ:
  "05/2022 – nay" là từ 05/2022 đến 11/2026, tức 55 tháng (4 năm 7 tháng).
- Mốc chỉ ghi năm thì lấy năm kết thúc trừ năm bắt đầu; "nay" khi đó là năm 2026.
- Hai giai đoạn làm cùng một loại việc mà trùng thời gian thì phần trùng chỉ tính một lần.
- Mô tả mức ghi "từ N năm trở lên" hay "ít nhất N năm" thì thời gian tính được phải bằng hoặc
  hơn N năm; "chưa đủ N năm" là ít hơn N năm.

AI hiện không được báo tháng tham chiếu này. Nhãn vẫn tính theo 11/2026.

## Các bước

### 1. Mở phiếu gán nhãn của nhóm

Phiếu ghi tháng tham chiếu ở đầu trang, rồi gom tin tuyển dụng, bộ tiêu chí (trọng số, mức bắt
buộc, năm mô tả mức, chính sách khuyến nghị theo đúng thứ tự xét) và nội dung từng CV vào một
trang, không có `coverage.json`:

```bash
uv run python -m scripts.ai_corpus sheet G1
```

Lệnh ghi `.local/ai-label/g1_software.md` (ngoài Git). Mở tệp bằng VS Code, nhấn
`Ctrl+Shift+V` để xem dạng đã trình bày. Làm lần lượt G1 đến G6.

### 2. Ghi nhãn vào `labels.json`

Mở `tests/fixtures/ai/corpus/dev/<thư mục nhóm>/labels.json`. Mỗi CV có ba khối:

- `a`: người A (chủ dự án) điền.
- `b`: người B (giáo viên) điền. Chỉ một người gán thì để nguyên `b` toàn `null`.
- `final`: nhãn cuối sau khi hai người thảo luận, chỉ ghi cho tiêu chí mà A và B đều đã gán và
  ghi khác nhau. Chỉ một người gán thì nhãn nằm ở `a`, không ở `final`.

Trong khối của mình, điền:

| Trường | Giá trị |
| --- | --- |
| `labeller` | mã ngắn của người gán, ví dụ `"chu_du_an"` hay `"giao_vien"` |
| `labelled_at` | ngày gán, dạng `"2026-11-30"` |
| `recommendation` | không bắt buộc: khuyến nghị của chính bạn, `"tot"`, `"xem_xet"`, `"loai"` hay `"pending"` |
| `level` | mỗi tiêu chí một số `1`–`5` (không có ngoặc kép), hoặc `"unknown"` (có ngoặc kép) |
| `note` | không bắt buộc: một câu lý do ngắn, ví dụ dòng CV đã dựa vào |

`null` nghĩa là chưa gán. Ví dụ hình dạng một khối (tên tiêu chí ở đây là minh họa, không phải
của nhóm nào):

```json
"a": {
  "labeller": "chu_du_an",
  "labelled_at": "2026-11-30",
  "recommendation": null,
  "criteria": {
    "tieu_chi_mot": { "level": 2, "note": "Chỉ làm trong thực tập." },
    "tieu_chi_hai": { "level": "unknown", "note": null }
  }
}
```

`recommendation` chỉ để tham khảo. Q6 tự tính khuyến nghị từ các mức bạn ghi theo chính sách
của nhóm (xem cuối phần bộ tiêu chí trong phiếu).

Không sửa `corpus_sha256`, `version`, `group`, tên CV hay tên tiêu chí. Đừng chạy lại
`ai_corpus template` trên tệp đã có nhãn (lệnh sẽ từ chối, không ghi đè). Tệp chỉ có một ghi chú,
tên người gán nhãn hay ngày, chưa có mức nào, cũng được giữ nguyên như vậy.

### 3. Kiểm tra tệp nhãn

```bash
uv run python -m scripts.ai_corpus check G1
uv run python -m scripts.ai_corpus check G1 --labels-complete
```

Lệnh thứ nhất báo lỗi định dạng. Lệnh thứ hai báo thêm mọi cặp còn thiếu nhãn dùng được. Khi
xong, dòng kết quả ghi `nhãn: complete`.

| Mã lỗi | Ý nghĩa và cách sửa |
| --- | --- |
| `CORPUS_FILE` | JSON sai cú pháp (thiếu dấu phẩy, ngoặc) hoặc giá trị sai kiểu, ví dụ mức `6` hay `"3"` |
| `LABELLER_MISSING` | khối đã có mức nhưng chưa ghi `labeller` |
| `LABELS_B_WITHOUT_A` | người B đã gán CV mà người A chưa gán |
| `LABEL_FINAL_UNNEEDED` | `final` có mức ở tiêu chí A và B không khác nhau (chỉ một người gán, hai người giống nhau, hay chưa ai gán), hoặc có `recommendation` mà CV không có tiêu chí nào hai người khác nhau: xóa giá trị đó; nhãn của một người gán ghi vào `a` |
| `LABEL_MISSING` | cặp chưa có nhãn nào |
| `LABEL_UNRESOLVED` | A và B ghi khác nhau mà `final` chưa có: thảo luận rồi ghi vào `final` |
| `LABELS_STALE` | CV hay bộ tiêu chí đã đổi sau khi tạo tệp nhãn: xem lại các CV đã đổi rồi báo agent |

### 4. Khi hai người khác nhau

Nhãn dùng để đo cho một cặp (CV, tiêu chí) là:

1. khi A và B đều đã ghi cặp đó và ghi khác nhau: `final` (chưa ghi `final` thì cặp chưa có
   nhãn);
2. nếu không, nhãn của A khi B chưa ghi mức nào (1–5 hay `"unknown"`) cho CV đó (B chỉ ghi
   `recommendation` thì vẫn tính là chưa gán), hoặc khi A và B ghi giống nhau;
3. nếu không, cặp đó chưa có nhãn, chưa được đo (B đã gán CV nhưng chưa gán tiêu chí này).

Vì vậy chỉ ghi `final` cho những tiêu chí hai người ghi khác nhau. `final` ở mọi tiêu chí khác,
kể cả khi bằng đúng nhãn chung của hai người, không bao giờ được dùng để đo và bị `check` báo
`LABEL_FINAL_UNNEEDED`. `recommendation` của `final` chỉ ghi khi CV có ít nhất một tiêu chí hai
người khác nhau. Mức khớp giữa hai người trước khi thảo luận được báo trong kết quả đo, không có
ngưỡng.

### 5. Sau khi gán xong

Báo agent rằng nhóm đã có nhãn. Agent chạy `scripts/ai_dev_eval.py` trên 24 CV và gửi bản tóm
tắt tiếng Việt: Q3, Q4, Q6 có số đếm, cùng mức khớp giữa hai người gán. Khi mọi chỉ số đạt
ngưỡng, định nghĩa AI được đóng băng rồi mới chạy holdout.

## Holdout: 12 CV do chủ dự án tự viết

- Holdout gồm 12 CV tổng hợp (mỗi nhóm hai CV) và nhãn của chúng, do chủ dự án (và giáo viên)
  tự viết, dùng đúng bộ tiêu chí của nhóm và đủ các tình huống như bộ phát triển. Không dùng CV
  của người thật.
- Để trong `.local/ai-corpus/holdout/`, ngoài Git. Không commit, không dán nội dung vào chat
  với agent nào (Claude, Gemini hay công cụ khác).
- Agent và script phát triển không bao giờ đọc thư mục này; `ai_corpus` (mọi lệnh, cả thư mục
  nhóm lẫn `--output`) và `ai_dev_eval` (cả mẫu `*` của `--reports`, cả fixture sinh đôi, báo
  cáo và log mà `--run` ghi) từ chối mọi đường dẫn dưới `.local/ai-corpus/`, kể cả qua liên
  kết, `..`, chữ hoa khác hay cách viết khác của cùng thư mục.
- Holdout chỉ chạy một lần, sau khi đóng băng định nghĩa AI (mục 6 của AI_QUALIFICATION.md).
  Ghi mã băm của gói holdout vào tệp kết quả trước khi chạy.
