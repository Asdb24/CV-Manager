# Chạy AI cục bộ trên GPU: chọn thiết bị và lùi về CPU

Ngày 05/12/2026. Chủ dự án yêu cầu ngày 04/12: AI tự dò GPU, dùng thiết bị mạnh nhất, thiết bị
lỗi thì lùi về thiết bị kế tiếp, cuối cùng là CPU. Số đo làm căn cứ: báo cáo G8
(`cv-gemini-g8/.local/gemini/G8_bao_cao.md`, tóm tắt trong
`.local/gemini/KE_HOACH_GEMINI_NANG_CAP.md`, mục "Đợt GPU").

## Căn cứ từ G8

- **CUDA trên RTX 4060:** Qwen nhanh hơn CPU khoảng 7 lần, d1 khoảng 41 lần. Một CV 5 tiêu chí
  mất khoảng 25 giây thay vì khoảng 139 giây. Chạy liền 30 phút không lỗi; cùng request cho
  cùng đáp án.
- **Vulkan trên RTX 4060:** nhanh hơn CPU 3,6–5 lần. Lần chạy đầu mất 6,8–26 giây biên dịch
  shader.
- **Radeon 780M (đồ họa tích hợp):** nhanh hơn CPU chút ít:
  - sinh chữ 1,2 lần, đọc 1,7–2,5 lần;
  - một CV khoảng 1 phút 55 giây thay vì khoảng 2 phút 20 giây.

  G8 thấy kết quả trên nó đổi giữa các vòng.

- **Kết quả GPU khác CPU.** d1 lệch xác suất tối đa 0,016–0,022; 2/20 ca sát ngưỡng 0,5 đổi
  giữa có mức và "Chưa rõ". Qwen khác chữ 5/5 lượt, một lượt mất hết trích dẫn của một tiêu chí.
- **Các bẫy:**
  - bản CUDA thiếu `-dev` thì âm thầm chạy CPU;
  - thứ tự thiết bị Vulkan không cố định, và `--list-devices` không cho biết card rời hay tích
    hợp;
  - thiếu VRAM thì Windows tràn sang RAM dùng chung mà không báo lỗi.

## Quyết định

1. **Mỗi thiết bị là một định nghĩa AI riêng.**
   - Manifest riêng cho mỗi thiết bị: `contracts/model-manifest-cuda.json`,
     `contracts/model-manifest-vulkan.json`. Mỗi manifest có:
     - runtime của bản build đó, ghim SHA-256;
     - cùng hai mô hình;
     - `prompts` là `qualification.prompt_digests(settings, backend)` của thiết bị đó;
     - `probe`: đáp án đã biết của phép thử d1.
   - `contracts/model-manifest.json` (CPU) không đổi.
   - `server_options` của CPU giữ nguyên từng ký tự, nên mã băm CPU không đổi.
   - GPU khác CPU ở `-ngl 99`. Tên thiết bị (`-dev CUDA0`) thuộc từng máy nên không nằm trong
     mã băm; supervisor thêm cờ này khi khởi động.
2. **`local_ai.device`** nhận một trong bốn giá trị:
   - `cpu`: mặc định, như trước;
   - `cuda`, `vulkan`: chỉ chạy thiết bị đó, không lùi về. Dùng để đo và kiểm định. Thiết bị
     không dùng được thì việc lỗi `AI_DEVICE_UNAVAILABLE`;
   - `auto`: thử lần lượt CUDA → Vulkan → CPU. Chỉ thử backend có `auto_select: true` trong
     manifest, tức chủ dự án cho phép tự dùng. CUDA bật sau khi đo trên 24 CV phát triển. Vulkan
     bật theo quyết định 05/12 bên dưới, phép đo phải xong trước khi phát hành 0.1.2.

   Chủ dự án quyết định ngày 05/12: **có GPU nào nhanh hơn CPU thì dùng GPU, kể cả đồ họa tích
   hợp chỉ nhanh hơn một chút.** Đánh đổi đã chấp nhận: trên đồ họa tích hợp, kết quả có thể
   khác chút ít giữa các lần chạy. Phép thử chỉ nhận thiết bị trả lời lặp lại y hệt, nên một
   card tích hợp dao động lúc dò sẽ bị loại và máy dùng CPU.

3. **Chọn thiết bị** (lần đầu một lô cần, rồi nhớ cho các lô sau). Với mỗi backend, theo thứ tự:
   1. kiểm SHA-256 runtime và d1;
   2. `llama-server --list-devices`, giữ thiết bị có VRAM trống ≥ cỡ d1 + `vram_headroom_bytes`;
   3. chạy d1 trên **từng** thiết bị đó, gửi phép thử ba lần:
      - lần 1 để làm ấm shader Vulkan;
      - lần 2 và lần 3 phải **giống hệt nhau** đến chữ số cuối. Một thiết bị trả lời cùng một
        câu hỏi hai cách sẽ chấm một CV hai lần ra hai kết quả (chủ dự án yêu cầu ngày 05/12);
      - lần 3 phải ra cùng `choice` với `probe`, lệch xác suất ≤ `probe_tolerance` (0,01), và
        xong trong `probe_max_ms` (2 giây).
   4. Trong các thiết bị qua phép thử, chọn **thiết bị trả lời nhanh nhất**. Bản Vulkan liệt kê
      đồ họa tích hợp trước, nên lấy thiết bị đầu tiên là chọn nhầm.

   Số đo phép thử trên máy RTX 4060:

   | Thiết bị             | Thời gian     |
   | -------------------- | ------------- |
   | CUDA                 | 49 ms         |
   | Vulkan trên RTX 4060 | 72 ms         |
   | Radeon 780M          | 857–898 ms    |
   | CPU                  | khoảng 3 giây |

   Ngưỡng 2 giây nhận mọi GPU nhanh hơn CPU, và chặn bản CUDA lỡ chạy CPU mà vẫn báo sẵn sàng.
   Máy chỉ có đồ họa tích hợp thì dùng nó qua bản Vulkan. Không có GPU nào qua thì dùng CPU.

4. **Mỗi lô chạy trên đúng một thiết bị** (`Supervisor.batch()`), để mỗi đề xuất ghi đúng
   `runtime_tag` và `manifest_digest` của thiết bị đã chạy. Không cần migration: hai cột này đã
   có.
   - Đóng gói (bản 0.1.2): bộ cài mang sẵn bản Vulkan trong `payload\llama-vulkan\` (ghim trong
     `contracts/release-payload.json`), còn CUDA giữ ở `data\runtime-cuda\` đặt tay vì không phân
     phối tệp NVIDIA.
   - Trước mỗi lần nạp mô hình lên GPU: đọc lại VRAM trống và khớp **cả `id` lẫn `name`** của card
     (để khi rút sạc làm số hiệu `Vulkan0` chuyển sang card tích hợp, mô hình không nạp lên card
     chưa qua phép thử ở trạng thái đó). Thiếu VRAM hoặc lệch tên thì báo `AI_DEVICE_UNAVAILABLE`.
     Máy thiếu **RAM** báo mã khác, `AI_MEMORY_UNAVAILABLE`: không tính lỗi cho card và không chạy
     lại trên CPU, vì CPU cũng cần chừng ấy RAM.
   - Giới hạn treo và ghi nhớ lỗi theo từng card (`device_record.py`, khóa `(backend, tên card)`):
     - dùng `(backend, None)` chỉ khi chính bước `--list-devices` quá giờ hoặc backend không thể
       dùng, để một card tích hợp lỗi không chặn card rời trên cùng bản Vulkan;
     - thời gian phép thử tối đa **120 giây cho mỗi card** (60 giây nạp mô hình tính từ sau khi
       băm tệp xong + `PROBE_ANSWERS_S` = 60 giây cho cả ba câu trả lời phép thử cộng lại) cộng tối
       đa **30 giây cho mỗi lần liệt kê thiết bị** cộng thời gian băm tệp;
     - sau `kill()`, chờ tối đa `TERMINATE_GRACE_S` (5 giây), ghi log rồi đi tiếp; `--list-devices`
       dùng `Popen` + `communicate(timeout)` + cùng `_stop` để không treo vô hạn trên Windows;
     - lỗi ở phép thử chỉ ghi riêng cho card đang thử, không loại cả backend;
     - quy tắc hai lần (two-strike): quá giờ lần đầu (hoặc cả lô trên card không ra đề xuất nào mà
       có ít nhất một CV phải chạy lại) bỏ qua card trong `gpu_retry_ms` (10 phút); lần thứ hai từ
       lúc mở ứng dụng thì bỏ qua tới khi mở lại ứng dụng. Trong chính lô vừa quá giờ, không khởi
       động thêm mô hình nào trên card đó nữa;
     - `AI_MEMORY_LIMIT` được tính là lỗi của card đó và nằm trong `GPU_REDO`;
     - lỗi thường (dừng bất thường, thiếu VRAM, vượt giới hạn RAM) giữ thời gian chờ thử lại 10
       phút; thiết bị chọn tường minh (`device="cuda"` / `"vulkan"`) không vào danh sách loại.
   - Chạy lại trên CPU (`SupervisedEvaluator`, chế độ `auto`):
     - Một lô không bao giờ đổi thiết bị giữa chừng. Khi GPU không khởi động được (quá giờ, thiếu
       VRAM, dừng bất thường…), `Supervisor` ghi nhận lỗi hoặc strike cho card đó rồi trả lỗi lên;
       lô sau sẽ chọn card kế tiếp hoặc CPU qua `_choose`.
     - Mọi CV lỗi với mã trong `GPU_REDO` (kể cả khi GPU không khởi động được ở lượt đầu) được
       đóng lô card và chạy lại một lần trên `batch(cpu=True)` với ngân sách thời gian mới hoàn
       toàn (ghi với provenance CPU); các CV đã xong giữ kết quả của card. Riêng kiểm tra công
       bằng (`EvaluationTask`, `whole=True`): nếu bất kỳ bản nào cần chạy lại thì hủy kết quả trên
       card và chạy lại cả cặp trên CPU để so trên cùng một thiết bị.
   - Hiển thị thiết bị đã dùng: `Supervisor` ghi `device.json` cạnh nhật ký mô hình khi mô hình đầu
     tiên của lô đã khởi động được, và ghi đè bằng CPU khi cả lô được chạy lại trên CPU (`batch(cpu=True,
replaces=True)`, tức không còn kết quả nào của card); chạy lại từng phần giữ nguyên tệp. Màn
     **Cài đặt > Mô hình AI** (và màn thêm AI lần đầu) đọc qua `models-status`.
   - Sau 10 phút, `auto` vẫn dò lại nếu lựa chọn đang dùng chưa phải tốt nhất: đang chạy CPU, đang
     chạy một bản build không phải ưu tiên đầu, hoặc lúc chọn còn thiết bị chưa bị khóa hẳn bị loại.
     Ví dụ: lúc chạy pin máy chọn đồ họa tích hợp qua Vulkan, cắm sạc lại thì quay về CUDA (góp ý
     của Codex ở PR #31). Lý do, đo trên máy RTX 4060 ngày 06/12:
     - rút sạc thì Windows tắt RTX 4060: bản CUDA không thấy thiết bị nào, Windows chỉ còn
       Radeon 780M;
     - lúc chạy pin, d1 trên 780M lỗi ngay câu hỏi đầu ("the model could not evaluate the
       decision"), nên máy dùng CPU;
     - cắm sạc lại thì cả hai card hoạt động: 780M trả lời phép thử trong khoảng 1–1,1 giây, lặp
       lại y hệt.
5. **Trợ lý soạn tiêu chí vẫn chạy CPU**, vì mã băm của nó ghim cấu hình CPU.

## Kết quả đo trên 24 CV phát triển (05–06/12/2026)

Máy RTX 4060 Laptop, cắm sạc. Lệnh: `ai_check` từng nhóm của `tests/fixtures/ai/corpus/dev`, chế
độ tuần tự, CPU một lần, CUDA hai lần, cấu hình phát triển; so bằng `scripts.gpu_backend compare`.

| So sánh                 | Tiêu chí cùng mức | Cùng trạng thái AI 1 | Cùng trích dẫn  | Thời gian mỗi CV       |
| ----------------------- | ----------------- | -------------------- | --------------- | ---------------------- |
| CPU so với CUDA         | 130/142 (91,5%)   | 129/142 (90,8%)      | 105/142 (73,9%) | 307 s → 70 s (4,4 lần) |
| CUDA lần 1 so với lần 2 | 148/148 (100%)    | 148/148              | 148/148         | 70 s, 74 s             |

Bản Vulkan của bộ cài đo ngày 25–26/12/2026, cùng máy (driver NVIDIA 621.47, cắm sạc), cùng 24 CV
nhưng ở chế độ theo lô như ứng dụng 0.1.2 đang chạy, nên thời gian không so thẳng được với bảng trên:

| So sánh                   | Tiêu chí cùng mức | Cùng trạng thái AI 1 | Cùng trích dẫn  | Thời gian mỗi CV       |
| ------------------------- | ----------------- | -------------------- | --------------- | ---------------------- |
| CPU so với Vulkan         | 137/148 (92,6%)   | 136/148 (91,9%)      | 113/148 (76,4%) | 233 s → 45 s (5,1 lần) |
| Vulkan lần 1 so với lần 2 | 148/148 (100%)    | 148/148              | 148/148         | 64 s, 45 s             |

- **Cả CUDA lẫn Vulkan đều lặp lại y hệt chính nó.**
- **Vulkan so với CPU, 11/148 tiêu chí khác mức:** 8 tiêu chí một bên có mức, bên kia "Chưa rõ";
  1 tiêu chí lệch một bậc; 2 tiêu chí lệch hai bậc (CPU mức 3, Vulkan mức 1).
- Lúc đo CPU máy có chạy thêm bài thử khác, nên thời gian CPU có thể dài hơn thực tế một chút.
- **CUDA so với CPU, 12/142 tiêu chí khác mức:**
  - 10 tiêu chí: một bên có mức, bên kia "Chưa rõ";
  - 2 tiêu chí: lệch một bậc.
- Chưa có nhãn nên chưa biết bên nào đúng hơn; nguyên nhân là phép tính dấu phẩy động khác nhau
  giữa CPU và GPU.
- Một CV nhóm 5 trên CPU quá ngân sách thời gian (`AI_TIMEOUT`); trên CUDA thì xong.
- Chủ dự án quyết định ưu tiên GPU (05/12), nên `auto_select` của CUDA và Vulkan là `true` và
  cấu hình phát triển dùng `device: "auto"`. Cấu hình kiểm thử vẫn là `cpu`.

## Số đo cho bản 0.1.2

Máy RTX 4060 Laptop, cắm sạc, driver NVIDIA 621.47, ngày 26/12/2026. Lô 5 CV đo bằng
`scripts/batch100.py` trên một bản cài tạm có `llama-vulkan\` và không có `runtime-cuda\`,
`device: "auto"`; thời gian tính từ lúc tạo lượt sàng lọc tới kết quả AI cuối cùng.

| Hạng mục đo                                                                  | Kết quả                                                                                                                              |
| ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| Lô 5 CV trên Vulkan, hai lượt, mỗi lượt một bản cài mới                      | 172 giây và 166 giây; CV đầu 60 và 55 giây (gồm kiểm tra card và nạp mô hình), 4 CV sau khoảng 27 giây mỗi CV; VRAM cao nhất 3,3 GiB |
| Cùng lô 5 CV khi thiếu tệp `ggml-vulkan.dll` trong `payload\llama-vulkan\`   | Tự chạy bằng CPU, cả 5 CV hoàn tất, 675 giây (chậm hơn khoảng 4 lần)                                                                 |
| Chất lượng 24 CV phát triển, Vulkan so với CPU                               | 137/148 tiêu chí cùng mức (bảng ở trên)                                                                                              |
| Dung lượng tệp bộ cài 0.1.2                                                  | Khoảng 75 MB (bản 0.1.1: 71 MB)                                                                                                      |
| Request AI 1 đầu tiên của lô thứ hai trên cùng bản cài (bộ nhớ đệm shader)   | chưa đo                                                                                                                              |
| Máy không có card và laptop chỉ có đồ họa tích hợp                           | chưa đo: chưa có máy để thử                                                                                                          |
| Laptop đồ họa lai có card tích hợp bị từ chối: thời gian thử lại mỗi 10 phút | chưa đo                                                                                                                              |

## Kiểm định

- Bộ 24 CV phát triển chưa có nhãn và chưa có holdout (quyết định 08/12/2026 trong
  `docs/product/DEFERRED_SCOPE.md`), nên chưa đo được đúng sai theo người chấm. Đo được: GPU có cho
  **cùng kết quả như CPU** không. Chạy `ai_check` trên 24 CV với `device=cpu` và
  `device=cuda`, so mức, trạng thái "Chưa rõ" và trích dẫn từng tiêu chí; đo R1 (lặp lại), R2
  (RAM), R3 (thời gian).
- `auto_select` chỉ bật khi chủ dự án cho phép: CUDA ngày 06/12, sau khi chấp nhận mức khác biệt đo
  được; Vulkan theo quyết định 05/12, số đo ghi ở các bảng trên.
- Khi đóng băng định nghĩa để chạy holdout, thiết bị là một phần của định nghĩa
  (`docs/process/AI_QUALIFICATION.md`, mục 1).
