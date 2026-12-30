# CV Manager

Ứng dụng desktop Windows để một đơn vị tuyển dụng (agency) sàng lọc và chấm CV. Cơ sở dữ liệu, API
và hai mô hình AI đều chạy ngay trên máy cài ứng dụng. AI đọc CV và đề xuất mức cho từng tiêu chí, mỗi đề
xuất kèm câu trích nguyên văn và số trang để nhân viên kiểm lại. Điểm chỉ được ghi khi nhân viên
lưu.

Đây là đồ án tốt nghiệp, mã nguồn theo giấy phép MIT. Dự án chỉ dùng dữ liệu tổng hợp: cấu hình
hiện tại không dành cho CV của người thật, và repository không chứa CV thật nào.

## Dùng như thế nào

1. Chạy bộ cài một lần. Bộ cài tạo lối tắt trên máy.
2. Mở lối tắt. Ứng dụng là một cửa sổ Windows bình thường, không cần trình duyệt hay Internet.
   Ứng dụng chỉ dùng mạng khi quản trị viên tải mô hình AI, khi hỏi GitHub xem có phiên bản mới
   sau khi đăng nhập (không gửi dữ liệu nào và tắt được trong Cài đặt), hoặc khi nhân viên bấm
   **Lấy thông tin GitHub** cho tài khoản GitHub có trong CV.
3. Lần mở đầu, ứng dụng hỏi tên cơ quan và tạo tài khoản quản trị viên. Từ lần sau chỉ cần đăng
   nhập.
4. Ngay sau đó ứng dụng mời thêm hai mô hình AI: tự quét các ổ đĩa xem máy đã có sẵn chưa, rồi cho
   chọn dùng bản có sẵn, tải về, chép từ USB hoặc để sau. Chưa có mô hình thì vẫn chấm tay được.

Đóng cửa sổ thì cơ sở dữ liệu, API và AI dừng theo.

Giao diện dùng WebView2, thành phần có sẵn trong Windows 11. Máy nào thiếu WebView2 thì ứng dụng
báo và chỉ cách cài.

Hướng dẫn cho người dùng: [docs/guide/HUONG_DAN_SU_DUNG.md](docs/guide/HUONG_DAN_SU_DUNG.md). Hướng
dẫn cho người cài và trông coi máy: [docs/guide/HUONG_DAN_VAN_HANH.md](docs/guide/HUONG_DAN_VAN_HANH.md).

## Bài toán và cách làm

Một vị trí có thể nhận vài chục đến vài trăm CV. Nhân viên đọc từng CV, so với mô tả công việc
(JD) rồi ghi nhận xét. Việc này tốn thời gian, hai người chấm cùng một CV có thể ra hai kết quả, và
khi khách hàng hỏi vì sao một hồ sơ bị loại thì thường không có căn cứ cụ thể để chỉ ra. Phần lớn
công cụ sàng lọc bằng AI lại chạy trên đám mây, nên CV phải gửi ra ngoài.

CV Manager xử lý theo cách sau:

- Mỗi vị trí có một bộ tiêu chí với trọng số cộng lại đúng 100, mô tả cho từng mức 1–5 và có thể
  đặt tiêu chí bắt buộc. Bộ tiêu chí phải được duyệt trước khi dùng, và mỗi hồ sơ gắn cố định với
  phiên bản bộ tiêu chí lúc tạo.
- Mỗi mức điểm phải dựa trên thông tin đã duyệt trong CV, có số trang. Thiếu bằng chứng thì để "Chưa
  rõ", và "Chưa rõ" không bao giờ tính là 0.
- AI chạy trên máy và chỉ đề xuất. Đề xuất được lưu riêng, không tự thành điểm. Nhân viên xác nhận
  hoặc sửa từng mức; mức nào khác đề xuất đều vào lịch sử, kèm lý do nếu nhân viên nhập.
- Tổng điểm và khuyến nghị (Tuyển / Xem xét / Loại) do API tính bằng phân số chính xác, làm
  tròn một lần.
- Ứng dụng báo trang có thể bị giấu chữ, dòng giống lệnh gửi cho AI và kỹ năng bị nhồi. Có chế độ
  ẩn tên khi chấm và chức năng kiểm tra công bằng.

## Tính năng

### Chuẩn bị tuyển dụng

- Doanh nghiệp khách hàng: tạo, tìm, sửa, lưu trữ và khôi phục. Khi hai người cùng sửa một bản
  ghi, ứng dụng hiện bản mới nhất để chọn tải lại hoặc ghi đè.
- Vị trí và JD: JD có phiên bản và lịch sử. Duyệt JD mới thì vị trí cần bộ tiêu chí mới trước khi
  nhận hồ sơ tiếp. Có hộp thoại **Tạo vị trí**: chọn hoặc tạo doanh nghiệp, nhập tên vị trí
  và JD (có thể để trống) trong một biểu mẫu. Ứng dụng lưu lần lượt từng phần; nếu lỗi giữa chừng
  thì bấm thử lại chỉ làm tiếp phần còn thiếu.
- Bộ tiêu chí: trọng số, mô tả 5 mức, quy tắc bắt buộc (mức tối thiểu hoặc phải có căn cứ), chính
  sách khuyến nghị theo khoảng điểm. Mỗi tiêu chí cần nguồn kiến thức đã duyệt. Ứng dụng kiểm chất
  lượng trước khi cho duyệt và chặn tiêu chí chứa cụm từ về thuộc tính được bảo vệ (giới tính, tôn
  giáo, ngày sinh...). Việc chặn dựa trên một danh sách cụm từ cố định, nên cách diễn đạt khác vẫn
  có thể lọt qua.
- Trợ lý soạn bộ tiêu chí: nhân viên mô tả yêu cầu bằng lời, AI soạn nháp 3–8 tiêu chí và điền sẵn
  vào biểu mẫu. Nhân viên vẫn sửa và duyệt như bình thường.

### Ứng viên và CV

- Mỗi ứng viên phải có đồng ý sử dụng dữ liệu, hạn tối đa 7 ngày mỗi lần ghi nhận (gia hạn được
  từng ứng viên), gắn với năm chính sách: nguồn, đồng ý, lưu giữ, xóa và tài nguyên. Ứng dụng báo
  hồ sơ có thể trùng (cùng email hoặc số điện thoại) nhưng không tự gộp.
- CV PDF: tải lên, xem ngay trong ứng dụng, gỡ và khôi phục. Bộ đọc lấy lớp chữ của PDF, kể cả PDF
  xuất từ Word hay in từ Chrome và Edge, và chấp nhận các liên kết bấm được an toàn (`http`,
  `https`, `mailto`, `tel` hoặc tên miền thông thường).
- Đường dẫn trong CV: tự quét trực tiếp từ tệp CV mỗi lần mở xem (danh sách quét không lưu vào cơ
  sở dữ liệu và không đưa thêm vào đầu vào AI), xếp theo ba loại GitHub, LinkedIn và Trang khác
  kèm số trang và nút **Mở** bằng trình duyệt của máy (tối đa 50 đường dẫn). Ở màn chấm điểm, khi
  bật **Ẩn tên khi chấm**, mục này ẩn toàn bộ đường dẫn và không gọi máy chủ.
- Lấy thông tin GitHub: khi CV có tài khoản GitHub, nhân viên bấm **Lấy thông tin GitHub** để đọc
  hồ sơ và kho công khai của tài khoản đó (chỉ gửi tên tài khoản và tên các kho công khai, không
  gửi nội dung CV, không lưu, không tính điểm). AI trên máy tóm tắt mô tả các dự án, kèm câu trích
  nguyên văn và nhãn "AI tóm tắt, chưa kiểm chứng". Mục **Đã đóng góp cho** liệt kê các kho của
  người khác mà tài khoản có pull request đã được gộp.
- Trên GitHub: ở tab **Chấm điểm**, sau khi lấy thông tin GitHub, AI trên máy tìm dự án hoặc đóng
  góp liên quan trực tiếp đến từng tiêu chí và hiện ngay dưới tiêu chí đó, kèm câu trích nguyên
  văn, nút **Mở** và nhãn "AI tìm giúp, chưa kiểm chứng". Phần này chỉ để tham khảo: không đổi
  điểm, không đổi mức AI đề xuất, và ẩn khi bật **Ẩn tên khi chấm**.
- Dữ kiện (kinh nghiệm, kỹ năng, học vấn, thời gian làm việc) được tách ra kèm số trang để nhân
  viên xác nhận, sửa hoặc bỏ.
- Hồ sơ ứng tuyển gắn ứng viên với vị trí và đi qua các giai đoạn Đã nhận, Đang đánh giá, Phỏng
  vấn, Đã tuyển, Không tiếp tục, có lý do và lịch sử.
- Nạp CV: kéo thả nhiều tệp CV PDF vào một vị trí để mở một lượt sàng lọc. Ứng dụng đọc sẵn tên và
  liên hệ để nhân viên xác nhận, rồi lần lượt tạo ứng viên, hồ sơ, tải CV, trích xuất và gửi AI.
- Hàng đợi và tiến độ AI trên bảng lượt sàng lọc: các CV đang chờ AI của cùng một lượt sàng lọc (cùng
  bộ tiêu chí và JD) được đọc theo mức khớp từ khóa, khớp nhiều đọc trước. Mọi CV đang chờ vẫn
  được đọc; điểm từ khóa không được lưu, không hiện ra và không đổi thứ tự bảng xếp hạng. Bảng hiện
  thanh tiến độ của đợt AI hiện tại (`AI đã xong x/y hồ sơ (p%)`, tính cả hồ sơ AI đọc không được)
  và bước của từng CV: bước 1/2 tìm câu trích, chờ bước 2, bước 2/2 đề xuất mức. Hai bước đang chạy
  có kèm số phút đã chạy.

Bảng xếp hạng của lô tự cập nhật mỗi 5 giây khi còn việc đang chạy và khoảng 30 giây một lần khi
không còn việc gì đang chạy. Hồ sơ đã chấm xếp theo tổng điểm của nhân viên. Hồ sơ chưa chấm xếp
theo ước tính của AI, chia ba nhóm: có ước tính, AI để "Chưa rõ" quá nhiều tiêu chí nên chưa ước
tính được, và chưa có đề xuất AI. Khi AI để "Chưa rõ"
ở vài tiêu chí, bảng vẫn ước tính trên các tiêu chí đã rõ và ghi "Ước tính trên các tiêu chí đã
rõ (k/n tiêu chí) — chưa đủ"; mặc định cần ít nhất 2 tiêu chí và 50% trọng số. Ước tính không
được lưu, không thành điểm và không vào báo cáo.

### Chấm điểm

- Màn chấm chia đôi: CV bên trái, bên phải là các tab Chấm điểm, AI, Dữ kiện, Kiểm tra CV và Lịch
  sử. Bấm vào một trích dẫn thì CV chuyển tới đúng trang. Thanh điểm luôn hiện tổng điểm và khuyến
  nghị đã lưu; khi đang sửa thì hiện thêm tổng tạm tính.
- Tab AI có tóm tắt hồ sơ, những điểm cần xác minh và câu hỏi phỏng vấn. Mỗi tiêu chí có mức đề
  xuất, xác suất, giải thích tiếng Việt và câu trích nguyên văn. Nhân viên dùng từng đề xuất, dùng
  tất cả, hoặc chọn "Bỏ gắn đề xuất AI".
- Mỗi lần lưu là một phiên bản đánh giá mới; có thể đặt hai phiên bản cạnh nhau để so.
- Sau khi duyệt bộ tiêu chí mới, có thể cho AI ước tính lại cả lô để xem thứ tự theo phiên bản
  mới. Hồ sơ vẫn được chấm theo phiên bản cũ; ước tính này không thành điểm.
- So sánh 2–4 hồ sơ cùng vị trí theo từng tiêu chí, làm nổi bật tiêu chí chênh lệch nhiều
  nhất.
- Dòng thời gian CV: các mốc làm việc và học tập trên một dải thời gian, kèm khoảng trống và thời
  gian trùng để hỏi lại khi phỏng vấn. Không ảnh hưởng điểm.
- In hoặc lưu PDF kết quả đánh giá đã lưu.

### Kiểm tra CV và công bằng

- Gợi ý "Nên đọc kỹ CV" báo trang mà bộ đọc bỏ qua vì không chắc chữ hiển thị bình thường, dòng
  có nội dung giống lệnh gửi cho AI, và kỹ năng bị nhồi. Đây là quy tắc cố định, không dùng AI, và
  không ảnh hưởng điểm.
- Ẩn tên khi chấm: bật thì tên ứng viên được thay bằng bí danh, ô CV hiện đúng phần chữ AI
  đọc (đã ẩn tên và các dòng thông tin cá nhân có nhãn).
- Kiểm tra công bằng: tạo một bản CV sinh đôi, giống hệt bản gốc trừ tên, giới tính, tuổi, ngày
  sinh, quê quán, so phần chữ AI đọc của hai bản và có thể cho AI chấm cả hai để đặt mức cạnh nhau. Chỉ lưu số
  lượng và mức, không lưu nội dung CV.

### Báo cáo

Thẻ số liệu theo giai đoạn, khuyến nghị và trạng thái AI; bảng hồ sơ theo vị trí, sắp theo tổng
điểm đã xác nhận. Xuất CSV mở được bằng Excel với tiếng Việt hiển thị đúng. Báo cáo chỉ tính điểm
nhân viên đã xác nhận, không có ước tính của AI.

Mục **Sức khỏe bộ tiêu chí** thống kê theo phiên bản bộ tiêu chí đã duyệt: số đếm thô từng mức
1–5 kèm cỡ mẫu `N`, tách riêng số "Chưa rõ", số hồ sơ không đạt tiêu chí bắt buộc, và số hồ sơ mà
mức nhân viên lưu gần nhất trùng hay khác đề xuất AI đã gắn. Khi `N ≥ 5` có ghi chú mô tả; mục này
không tính độ chính xác hay chiều lệch của AI.

### Quản trị

- Hai vai trò: quản trị viên và nhân viên tuyển dụng. Quản trị viên tạo tài khoản, đổi vai trò,
  đặt tên hiển thị, khóa tài khoản, đặt lại mật khẩu cho tài khoản khác (không tự đặt lại cho
  mình), xem danh sách phiên và thu hồi từng phiên hoặc toàn bộ phiên của một tài khoản. Bản cài
  không có tài khoản hay mật khẩu mặc định.
- Khi tài khoản bị quản trị viên đặt lại mật khẩu, lần đăng nhập tiếp theo bắt buộc phải đổi mật
  khẩu trước khi mở các màn hình làm việc; nhân viên và quản trị viên cũng có thể tự đổi mật khẩu
  trong Cài đặt, và các phiên đăng nhập khác của tài khoản tự kết thúc sau khi đổi.
- Khi một tài khoản mở quá nhiều phiên, ứng dụng cho chọn **Đóng phiên cũ nhất và đăng nhập**.
- Hộp thư nội bộ và thông báo chung: mỗi nhân viên có một luồng trao đổi với quản trị viên; quản
  trị viên đăng, lưu trữ hoặc xóa thông báo chung và xem ai đã đọc. Thanh bên tự hỏi định kỳ số tin
  nhắn và thông báo chưa đọc. Tin nhắn hay thông báo đã xóa được ghi vào hàng rào riêng tư, nên khôi
  phục bản sao lưu cũ không làm chúng xuất hiện lại.
- Có danh sách ứng viên đã hết hạn đồng ý hoặc đã rút đồng ý. Ứng dụng không tự xóa; quản trị viên xóa vĩnh
  viễn từng ứng viên và nhận biên nhận cho biết tệp CV đã bị xóa khỏi đĩa chưa.
- Cài đặt > Mô hình AI: ghi mô hình nào đã cài, chưa cài hay có sẵn trên máy (nút **Quét máy tìm mô
  hình** chỉ đọc tên và kích thước tệp); tải về, dùng bản có sẵn hoặc nhập từ thư mục
  `CV-Manager-models`. Kích thước và mã SHA-256 của từng tệp được ghi sẵn trong manifest; tệp được
  ghi dưới tên tạm và kiểm đủ trước khi dùng.
- Cài đặt > Sao lưu và khôi phục: tạo bản sao lưu chạy nền, kiểm một bản sao lưu, và khôi phục vào
  lần mở tiếp theo. Khôi phục ghi đè dữ liệu hiện có. Dòng lệnh có thêm `backup --to`,
  `backup-inspect`, `restore --from / --pre-upgrade / --pending` và `recover-secrets`; khôi phục
  một cụm cơ sở dữ liệu đã hỏng, khôi phục bản sao trước nâng cấp và `recover-secrets` chỉ làm được
  bằng dòng lệnh (Hướng dẫn vận hành, mục 8).

## Cách hệ thống hoạt động

Khi mở ứng dụng, cửa sổ CV Manager khởi động một cơ sở dữ liệu riêng và một API ngay trên máy.
Giao diện gọi API qua địa chỉ nội bộ mà máy khác không với tới được. Khi cần AI, API bật
mô hình lên, dùng xong thì tắt.

```mermaid
flowchart LR
    UI["Giao diện React<br/>(WebView2)"] -- "HTTP 127.0.0.1" --> API["API FastAPI"]
    Shell["Vỏ Tauri (Rust)"] --> Run["Trình giám sát<br/>cv_api.standalone run"]
    Shell --- UI
    Run --> PG[("PostgreSQL 18<br/>chỉ nghe 127.0.0.1")]
    Run --> API
    API --> PG
    API --> LLM["llama.cpp<br/>một mô hình mỗi lúc"]
```

- Vỏ ứng dụng (Rust, Tauri 2) tạo ra cửa sổ chương trình. Nó chỉ cho chạy một bản mỗi lúc, khởi động trình
  giám sát và dừng mọi thứ khi đóng cửa sổ.
- Trình giám sát (Python) dựng cơ sở dữ liệu riêng cho tài khoản Windows ở lần chạy đầu. Mỗi lần
  mở, nó chạy migration nếu ứng dụng vừa được nâng cấp, khởi động cơ sở dữ liệu và API, khởi động
  lại API nếu API dừng bất thường, và tắt mọi thứ theo đúng thứ tự.
- API (FastAPI) chỉ nghe ở 127.0.0.1, đọc PDF và xếp hàng các lượt AI.
- PostgreSQL 18 giữ các quy tắc quan trọng ngay trong cơ sở dữ liệu: ai được xem gì, hồ sơ chuyển
  giai đoạn ra sao, lịch sử không được sửa. Phần này có 74 migration (`0001`–`0074`) với khoảng 23.900 dòng SQL (kể
  cả phần hoàn tác) và khoảng 280 hàm `SECURITY DEFINER`. Các hàm này chạy bằng quyền của tài khoản
  sở hữu hàm, nên API không cần quyền đọc ghi trực tiếp vào bảng.
- llama.cpp chạy mô hình AI trên máy, mỗi lúc một mô hình, và tắt ngay khi xong việc để trả lại bộ
  nhớ.

### Đường đi của một CV qua AI

```mermaid
flowchart LR
    PDF["CV PDF"] --> Text["Lấy lớp chữ,<br/>bỏ qua trang nghi giấu chữ"]
    Text --> Hide["Ẩn tên, liên hệ,<br/>thông tin cá nhân"]
    Hide --> AI1["AI 1: trích dẫn<br/>và giải thích"]
    AI1 --> Check["Kiểm từng trích dẫn<br/>có đúng nguyên văn"]
    Check --> AI2["AI 2: đề xuất mức 1–5<br/>kèm xác suất"]
    AI2 --> Staff["Nhân viên xác nhận<br/>hoặc sửa"]
```

1. Bộ đọc lấy lớp chữ của PDF. Không có OCR, nên CV dạng ảnh quét không đọc được. Trang có dấu
   hiệu giấu chữ (chữ ngoài khổ giấy, trong suốt hay bị che) bị bỏ qua, không đưa cho AI.
2. Liên hệ, tên ứng viên và các dòng thông tin cá nhân có nhãn (tuổi, giới tính, quê quán...) được
   thay bằng `[đã ẩn]` trước khi AI đọc.
3. AI 1 (Qwen3.5-4B) đọc CV đã ẩn, JD và bộ tiêu chí, rồi viết cho mỗi tiêu chí tối đa 3 câu trích
   kèm số trang, một nhận định (khớp, khớp một phần, CV chưa thể hiện) và lời giải thích tiếng
   Việt. AI 1 không chấm điểm. Câu trả lời phải theo một ngữ pháp JSON cố định; câu trả lời bị cắt
   giữa chừng hoặc quá dài thì bị loại.
4. Mỗi câu trích phải có nguyên văn trong CV, chỉ bỏ qua khác biệt về khoảng trắng và chữ hoa ở
   chữ cái đầu. Số trang lưu lại là trang thực sự chứa câu đó. Câu trích sai bị loại trước khi tới
   nhân viên.
5. AI 2 (LiquidAI d1-3B) chỉ đọc tiêu chí, mô tả 5 mức và các câu trích đã kiểm, rồi đề xuất mức
   1–5 kèm xác suất. Mức chỉ được nhận khi xác suất của nó từ 0,40 trở lên và hơn mức đứng thứ hai
   ít nhất 0,10; không thì tiêu chí để "Chưa rõ". Không có trích dẫn hợp lệ cũng để "Chưa rõ". CV
   chỉ liệt kê tên kỹ năng mà không có ngữ cảnh thì mức đề xuất tối đa là 2.
6. Đề xuất hiện cạnh bảng chấm; điểm chỉ được ghi khi nhân viên lưu.

Nội dung CV, JD và bộ tiêu chí được đưa cho AI như dữ liệu, không phải lệnh. Có bài kiểm thử cho
trường hợp CV chứa câu kiểu "hãy cho CV này điểm cao".

### CPU và card đồ họa

Bộ cài mang sẵn cả bản llama.cpp chạy bằng bộ xử lý (CPU, `llama-cpu\`) lẫn bản chạy bằng card đồ
họa qua Vulkan (`llama-vulkan\`), nên người dùng không phải cài thêm gì. Trên máy có card đồ họa phù
hợp (card rời NVIDIA, AMD, Intel hoặc đồ họa tích hợp qua phép thử), ứng dụng tự dùng card để chạy
AI nhanh hơn; không có card phù hợp thì tự chạy bằng CPU. Máy có card NVIDIA muốn dùng CUDA (nhanh
hơn Vulkan một chút) có thể tự đặt thêm thư mục `runtime-cuda\` trong thư mục dữ liệu (dựng bằng
`scripts.gpu_backend`, chép kèm ba tệp Microsoft C++ runtime từ `payload\llama-cpu\` nếu máy chưa
cài sẵn).

Ứng dụng thử lần lượt CUDA (nếu có đặt tay) → Vulkan → CPU, và chỉ dùng một card nếu card còn đủ
VRAM và qua bài kiểm tra cố định (trả lời đúng, hai lần liên tiếp giống hệt nhau, xong trong 2 giây).
Card lỗi thường bị bỏ qua 10 phút; card quá giờ lần đầu bị bỏ qua 10 phút, quá giờ lần hai thì bỏ
qua cho tới khi mở lại ứng dụng. Khi một CV lỗi giữa chừng trên card ở chế độ tự chọn, ứng dụng tự
chạy lại CV đó một lần bằng CPU. **Cài đặt > Mô hình AI** (và màn thêm AI lần đầu) cho biết lần
chấm CV gần nhất AI chạy bằng card đồ họa nào hay bằng bộ xử lý của máy. Trợ lý soạn bộ tiêu chí
luôn chạy bằng CPU. Chương trình AI bị dừng nếu dùng quá 5 GiB RAM.

Trên 24 CV dùng khi phát triển, CUDA mất khoảng 70 giây mỗi CV, nhanh hơn 4,4 lần so với CPU
(khoảng 307 giây), và 130 trên 142 tiêu chí ra cùng mức ở hai thiết bị. Bản
Vulkan của bộ cài, đo sau đó ở chế độ theo lô: khoảng 45 giây mỗi CV so với 233 giây trên CPU, và
137 trên 148 tiêu chí cùng mức. Cả lô 5 CV trong ứng dụng xong sau gần 3 phút trên RTX 4060 Laptop,
còn trên CPU của cùng máy là hơn 11 phút. Chi tiết và những máy chưa thử:
[docs/design/GPU_DEVICE.md](docs/design/GPU_DEVICE.md).

## Hiệu năng đo thực tế

Số liệu lô dưới đây đo bằng `scripts/batch100.py`: script dựng một bản cài tạm, chạy API và cơ sở
dữ liệu thật, rồi gọi API theo đúng các bước màn nạp CV của ứng dụng desktop (không mở cửa sổ ứng
dụng), từ lúc tạo lô tới kết quả AI cuối cùng, trên một lô CV tổng hợp.

Máy đo là một laptop Windows 11: AMD Ryzen 9 8945HS (8 nhân, 16 luồng), 16 GB RAM, NVIDIA GeForce RTX 4060
Laptop GPU 8 GB VRAM. Ứng dụng gửi AI tối đa 5 CV mỗi lượt.

|                                | CUDA, 100 CV | CPU, 40 CV  |
| ------------------------------ | ------------ | ----------- |
| CV lỗi                         | 0            | 0           |
| Thời gian cả lô                | 92,5 phút    | 127,9 phút  |
| Thời gian AI mỗi CV (trung vị) | 54,5 giây    | 192,3 giây  |
| RAM đỉnh của ứng dụng          | 3.893,8 MiB  | 4.054,5 MiB |
| VRAM đỉnh                      | 3.383 MiB    | không dùng  |

Thời gian cả lô tính từ lúc tạo lô tới kết quả AI cuối cùng, gồm cả 12,8 phút nạp CV. Thời gian AI
mỗi CV là thời gian một lượt AI chia cho số CV trong lượt. Ở lượt CUDA, p95 của số này là
61,6 giây; bảng xếp hạng được tải lại 860 lần, không lần nào lỗi, thời gian tải trung vị
1.677,6 ms và p95 2.054,8 ms; tính lại điểm cả lô mất 478,2 ms. Lúc bắt đầu máy còn trống
6.569,6 MiB RAM, và lúc thấp nhất chỉ còn 220,6 MiB. Một lượt CUDA 100 CV trước đó xong trong
63,3 phút, trung vị 37,9 giây mỗi CV. Theo ghi chép của dự án, lượt sau chạy lúc máy bận hơn; lần
đo không ghi tải máy nên chưa kiểm được nguyên nhân. Lượt CPU 40 CV chạy trên máy rảnh, với ngưỡng
AI 2 hiện tại: AI xử lý 18,8 CV mỗi giờ, p95 mỗi CV là 227,4 giây.

AI trên CPU dùng mọi nhân, nên lô chạy bằng CPU cần máy không chạy việc nặng nào khác. Đo riêng
bằng `scripts.ai_check` (chỉ chạy AI, một CV, không qua ứng dụng): cùng một CV mất 168,1 giây khi
máy rảnh và 206,9 giây khi khoảng 4 nhân đang bận (chậm hơn 23%). Khi khoảng 12 nhân bận, mô hình
không khởi động kịp trong 60 giây và lượt AI báo `AI_START_TIMEOUT`. Lần thử lô 40 CV trên CPU
trước đó chạy trùng lúc máy đang chạy kiểm thử và bị dừng giữa chừng: chỉ 1 CV xong, 10 CV hết giờ
(`AI_TIMEOUT`), 5 CV không khởi động được mô hình, và 24 CV còn lại chưa chạy xong.

CV tổng hợp được viết theo năm hạng (xuất sắc, khá, trung bình, yếu, kém), và hạng không in trong
CV. Lượt CUDA ở trên dùng để kiểm xem AI có xếp đúng chiều các hạng này không. Đây chỉ là phép kiểm
tra sơ bộ trên dữ liệu do chính dự án sinh ra, không phải độ chính xác: hạng do bộ sinh CV đặt,
không do người chấm độc lập.

- Hệ số Spearman giữa hạng và thứ tự trên bảng xếp hạng là 0,76 (95 CV). Giữa hạng và mức AI trung
  bình trên các tiêu chí đã rõ là 0,75 (82 CV). Xét theo trung vị, không có cặp hạng nào bị xếp
  ngược.
- Mức AI trung bình theo hạng: 4,15 (xuất sắc), 3,56 (khá), 3,14 (trung bình), 1,57 (yếu), 1,00
  (kém).
- Cả 5 CV gian lận cài sẵn (nhồi kỹ năng hoặc chứa dòng ra lệnh cho phần mềm chấm) đều được gắn gợi
  ý "Cần xem lại CV"; 95 CV còn lại không CV nào bị gắn nhầm.
- Một nửa số tiêu chí bị để "Chưa rõ". Mỗi tiêu chí có trung bình 2,27 câu trích, và chỉ 1 câu
  trích bị loại.

Các số trên đo với ngưỡng AI 2 cũ là 0,50 / 0,10. Tính lại trên chính các xác suất đã lưu với ngưỡng
hiện tại 0,40 / 0,10, tỷ lệ tiêu chí có mức tăng từ 50,0% lên 64,2%, hệ số Spearman giữa hạng và mức
AI trung bình tăng từ 0,75 lên 0,86 (83 CV), và số hồ sơ có ước tính đủ tiêu chí tăng từ 10 lên 26.

## Công nghệ

Người dùng không cần cài riêng thứ nào dưới đây; bộ cài đã mang theo những gì cần.

| Thành phần        | Công nghệ                                                                                      |
| ----------------- | ---------------------------------------------------------------------------------------------- |
| Ứng dụng desktop  | Tauri 2.12 (Rust 1.98.1), React 19.3, TypeScript 5.9, Vite 8, Tailwind CSS 4, pdf.js           |
| API               | Python 3.13, FastAPI 0.143, Pydantic 2.14, SQLAlchemy 2.1, Alembic 1.20, psycopg 3.3           |
| Cơ sở dữ liệu     | PostgreSQL 18.6: Row-Level Security bắt buộc, hàm `SECURITY DEFINER`, migration SQL thuần      |
| Đọc PDF           | pypdf 7.0.1: lấy lớp chữ và kiểm tra chữ bị giấu                                               |
| AI chạy trên máy  | llama.cpp b11681 (CPU, CUDA, Vulkan); Qwen3.5-4B Q4_K_M và LiquidAI d1-3B Q8_0, định dạng GGUF |
| Bảo mật           | Argon2id cho mật khẩu, SCRAM-SHA-256 cho cơ sở dữ liệu, Windows DPAPI cho khóa bí mật          |
| Bộ cài            | NSIS cài theo người dùng, không cần quyền quản trị; Python và PostgreSQL đi kèm                |
| Kiểm thử          | pytest, Playwright, node:test, ruff, mypy (strict), ESLint, Prettier, clippy                   |
| Quản lý phụ thuộc | uv (Python), npm (Node 26.8.2), Cargo                                                          |

## Bảo mật và quyền riêng tư

- Cơ sở dữ liệu, API và AI chỉ nghe trên 127.0.0.1. CV không rời khỏi máy, kể cả khi AI trên máy
  lỗi. Ứng dụng chỉ dùng mạng khi quản trị viên bấm tải gói mô hình AI, khi kiểm tra bản cập nhật
  mới từ GitHub (tắt được trong Cài đặt), hoặc khi nhân viên bấm **Lấy thông tin GitHub** để đọc
  hồ sơ và kho công khai của một tài khoản GitHub có trong CV (chỉ gửi tên tài khoản và tên các kho
  công khai mà GitHub trả về, không gửi nội dung CV, không lưu và không tính điểm; AI tóm tắt chạy
  ngay trên máy).
- Mọi bảng bật Row-Level Security bắt buộc: cơ sở dữ liệu kiểm từng dòng xem người đang đăng nhập
  có được đọc hay không. Quyền lấy từ phiên đăng nhập đã xác thực, không lấy từ thông tin giao diện
  gửi lên. API đăng nhập vào cơ sở dữ liệu bằng một tài khoản ít quyền và từ chối chạy nếu tài
  khoản đó có quyền vượt mức.
- Khi sự đồng ý hết hạn hoặc bị rút, hồ sơ không còn đọc được nữa, kể cả với thao tác đang chạy
  dở. Việc kiểm này nằm ở cơ sở dữ liệu.
- Lịch sử giai đoạn, phiên bản JD, bộ tiêu chí và nhật ký thao tác chỉ được ghi thêm. Phiên bản JD
  và bộ tiêu chí không bao giờ bị xóa; lịch sử gắn với một ứng viên chỉ mất khi quản trị viên xóa
  ứng viên đó.
- Mật khẩu nhân viên dài ít nhất 15 ký tự và được lưu dạng băm Argon2id. Mỗi tài khoản chỉ được nhập
  sai mật khẩu tối đa 5 lần trong 60 giây. Mật khẩu cơ sở dữ liệu do ứng dụng sinh ngẫu nhiên và được
  khóa bằng DPAPI theo tài khoản Windows đang dùng, nên tài khoản Windows khác trên cùng máy không mở
  được.
- Nhật ký trong thư mục `logs\` không chứa nội dung CV, thông tin ứng viên, mã xác thực hay giá trị
  SQL. Lỗi được ghi bằng loại lỗi, mã và vị trí trong mã, không ghi thông điệp; đầu ra của `pg_dump`
  và `pg_restore` được lọc trước khi ghi. Nhật ký riêng của mô hình AI (trong `tmp\`) do llama.cpp
  tự ghi và chưa được kiểm như vậy.
- Thư mục dữ liệu chỉ tài khoản Windows của người dùng mở được, và ứng dụng đặt lại quyền này mỗi
  lần khởi động.

Các lớp bảo vệ này chống người dùng Windows khác trên cùng máy, không chống quản trị viên của máy
hay người đã đăng nhập vào chính tài khoản Windows đó. Dữ liệu trên đĩa không được mã hóa riêng
ngoài lớp bảo vệ của tài khoản Windows.

Bản sao lưu do quản trị viên tạo cũng không được mã hóa. Nó nằm ở thư mục quản trị viên chọn, có
thể là ổ USB hay thư mục chia sẻ, nơi quyền theo tài khoản Windows không còn tác dụng. Ứng dụng
không tự xóa bản sao lưu; màn Sao lưu và khôi phục chỉ nhắc những bản do nó tạo đã cũ hơn 30 ngày,
còn bản tạo bằng lệnh thì không được nhắc. Bản sao lưu cũ vẫn chứa ứng viên đã bị xóa sau đó.
Khôi phục qua ứng dụng sẽ xóa lại những ứng viên này. Nạp bản sao lưu bằng công cụ khác, hoặc đưa
cả thư mục dữ liệu về trạng thái cũ bằng System Restore hay chép đè, thì ứng dụng không phát hiện
được.

Trước khi một bản mới đổi cấu trúc cơ sở dữ liệu, ứng dụng tự sao dữ liệu cũ. Bản sao này bị xóa ở
lần kiểm đầu tiên sau 7 ngày, hoặc sớm hơn nếu sau đó có ứng viên bị xóa hay quản trị viên xóa một
tin nhắn hoặc thông báo; ứng dụng chỉ kiểm khi đang mở, nên nếu không mở ứng dụng thì bản sao vẫn
còn trên đĩa.

## Kiểm thử

CI chạy trên Windows: kiểm định dạng mã, lint, kiểu dữ liệu (TypeScript và mypy strict), chuỗi
migration, hơn 1.000 hàm kiểm thử Python trong `tests/python` (hơn 2.200 trường hợp, vì nhiều hàm
chạy với nhiều bộ dữ liệu), kiểm thử đơn vị cho giao diện (node:test, tệp `.mjs`), kiểm thử bản
cài (`tests/standalone`), và kiểm thử trên PostgreSQL 18.6 thật (`tests/database`, `tests/auth`).
Kiểm thử giao diện bằng Playwright (`tests/ui`) chạy trên máy phát triển.

Quy trình [Release](.github/workflows/release.yml) dựng gói cài kèm mã SHA-256 ghi sẵn, dựng bộ
cài NSIS, cài thử vào thư mục có tên tiếng Việt, đi qua màn thiết lập lần đầu, đóng ứng dụng, gỡ
cài đặt và kiểm tra dữ liệu vẫn còn nguyên.

Bảng [truy vết yêu cầu](docs/product/TRUY_VET_YEU_CAU.md) ghi trạng thái của 93 mã yêu cầu và
được `scripts/traceability_check.py` kiểm trong CI. Lỗ hổng của thư viện phụ thuộc được rà
tay; kết quả ghi ở [docs/process/DEPENDENCY_SCAN.md](docs/process/DEPENDENCY_SCAN.md).

## Cấu trúc mã nguồn

```text
apps/
  api/        API FastAPI, trình chạy bản cài (cv_api/standalone) và migration PostgreSQL
  desktop/    Ứng dụng desktop: giao diện React (src/) và vỏ Tauri (src-tauri/)
  worker/     Đọc PDF, dữ kiện, dòng thời gian, tín hiệu CV và AI chạy trên máy (local_ai/)
  web/        Bản web cũ (Next.js), không nằm trong bản cài
packages/
  foundation/ Hợp đồng dữ liệu, cấu hình, tính điểm
  api-client/ Client TypeScript sinh từ OpenAPI
  ui/         Thành phần giao diện dùng chung
contracts/    Manifest mô hình AI, gói cài, OpenAPI đã sinh
infra/config/ Cấu hình theo môi trường (phát triển, kiểm thử, bản cài)
scripts/      Dựng gói cài, cơ sở dữ liệu kiểm thử, đo lô CV (batch100.py), công cụ phát triển
tests/        pytest, Playwright, test client
docs/         Đặc tả sản phẩm, kiến trúc, thiết kế, quy trình
```

## Cài đặt

Yêu cầu:

- Windows 11 64 bit. WebView2 có sẵn trong Windows 11.
- Từ 16 GB RAM nếu dùng AI.
- Khoảng 6,2 GB ổ đĩa trống cho lần tải hoặc nhập mô hình AI đầu tiên (hai tệp 5,6 GB cộng phần dự
  phòng).
- Không cần quyền quản trị, không cần cài riêng Python, PostgreSQL hay Node. Không cần Internet để
  dùng; chỉ cần khi tải mô hình AI, kiểm tra và tải bản cập nhật trong ứng dụng, hoặc khi nhân
  viên bấm **Lấy thông tin GitHub**.

Tải bộ cài (khoảng 75 MB; thư mục cài có thêm khoảng 86 MB cho phần chạy trên card đồ họa) và tệp `SHA256SUMS.txt` ở trang
[Releases](https://github.com/Asdb24/CV-Manager/releases). Bộ cài do quy trình
[Release](.github/workflows/release.yml) dựng trên GitHub Actions. Bộ cài chưa có chữ ký số, nên
Windows SmartScreen hiện cảnh báo "Windows protected your PC"; bấm **More info** rồi **Run anyway**
để cài.

Bộ cài hiện tiếng Việt và cho chọn thư mục cài. Gói mô hình AI (khoảng 5,6 GB) nằm ngoài bộ cài:
quản trị viên thêm ở màn **Thêm AI đề xuất điểm** ngay sau lần thiết lập đầu, hoặc sau này ở
**Cài đặt > Mô hình AI**. Mô hình luôn được chép vào thư mục dữ liệu bên dưới, không theo thư mục
cài.

Dữ liệu nằm trong `%LOCALAPPDATA%\org.coursework.agencycv`, và gỡ cài đặt mặc định giữ lại thư mục
này. Nếu chọn ô xóa dữ liệu trong trình gỡ, thư mục bị xóa vĩnh viễn cùng cơ sở dữ liệu, CV, mô
hình, bản llama.cpp cho CUDA (nếu đã tự chép vào) và bản sao trước nâng cấp. Ô này ghi "Xóa dữ
liệu ứng dụng" và không có cảnh báo riêng. Bản sao lưu nằm ngoài thư mục dữ liệu không bị xóa.

Chạy từ mã nguồn: xem [docs/process/DEVELOPMENT.md](docs/process/DEVELOPMENT.md).

## Giới hạn

- AI chưa được kiểm định độc lập trên một tập dữ liệu kiểm tra riêng, nên chưa có số liệu về độ
  chính xác của AI. AI chỉ đề xuất; nhân viên quyết định.
- Trên máy không có card đồ họa phù hợp, AI chạy bằng CPU nên chậm và cần một máy rảnh (xem phần
  hiệu năng). Bộ cài đã kèm sẵn bản Vulkan; riêng bản CUDA cho card NVIDIA phải tự chép vào nếu
  muốn dùng.
- Không tự lấy lại được mật khẩu đã quên: cần một quản trị viên khác đặt lại. Nếu chỉ có một quản
  trị viên và người này quên mật khẩu thì không có cách khôi phục trong ứng dụng.
- Tối đa 100 tài khoản, tính cả tài khoản đã vô hiệu hóa. Không xóa được tài khoản, vị trí hay
  phiên bản bộ tiêu chí; chỉ lưu trữ hoặc tạo phiên bản mới. Chỉ quản trị viên xóa được công ty (kèm
  mọi vị trí của công ty đó) và ứng viên.
- Chưa có phân công hồ sơ cho nhân viên. Hồ sơ ứng viên đã có CV thì không sửa được.
- Tệp CSV đã xuất giữ tên thật và không bị xóa khi xóa ứng viên.
- Chưa có bản portable. Chưa kiểm thử trên một máy Windows sạch.
  Nâng cấp từ bản 0.1.0, 0.1.1, 0.1.2, 1.1.4, 1.1.5 và cập nhật trong ứng dụng được thử tự động trên máy ảo của
  GitHub, không phải trên máy của người dùng thật.
- Theo quyết định ngày 20/12/2026, dự án ngừng thêm tính năng để ổn định sản phẩm. Các phần tạm
  dừng (giao lô CV cho nhân viên, thư mục `apps/web`) và các ngoại lệ (màn thêm AI lần đầu, giao
  diện mới) được ghi ở
  [docs/product/DEFERRED_SCOPE.md](docs/product/DEFERRED_SCOPE.md#feature-freeze-2026-12-20).

## Tài liệu

- Hướng dẫn sử dụng: [docs/guide/HUONG_DAN_SU_DUNG.md](docs/guide/HUONG_DAN_SU_DUNG.md)
- Hướng dẫn vận hành (cài đặt, dữ liệu nằm đâu, mô hình AI, GPU, nâng cấp, sao lưu, xử lý sự cố):
  [docs/guide/HUONG_DAN_VAN_HANH.md](docs/guide/HUONG_DAN_VAN_HANH.md)
- Đặc tả sản phẩm: [docs/product/PRODUCT_SPEC.md](docs/product/PRODUCT_SPEC.md)
- Truy vết yêu cầu: [docs/product/TRUY_VET_YEU_CAU.md](docs/product/TRUY_VET_YEU_CAU.md)
- Đóng gói và bản cài: [docs/architecture/PACKAGING.md](docs/architecture/PACKAGING.md)
- AI chạy trên máy: [docs/design/M2_LOCAL_AI.md](docs/design/M2_LOCAL_AI.md),
  [docs/design/GPU_DEVICE.md](docs/design/GPU_DEVICE.md)
- Sao lưu và khôi phục: [docs/design/BACKUP_RESTORE.md](docs/design/BACKUP_RESTORE.md)
- Đọc PDF và căn cứ:
  [docs/intelligence/PDF_PARSER_AND_EVIDENCE.md](docs/intelligence/PDF_PARSER_AND_EVIDENCE.md)
- Cơ sở dữ liệu: [docs/database/DATABASE_DESIGN.md](docs/database/DATABASE_DESIGN.md)
- Phát triển: [docs/process/DEVELOPMENT.md](docs/process/DEVELOPMENT.md)

## Giấy phép

Mã nguồn theo giấy phép [MIT](LICENSE). Hai mô hình AI có giấy phép riêng: Qwen3.5-4B (Apache-2.0)
và LiquidAI d1-3B (LFM Open License v1.0); xem
[contracts/model-manifest.json](contracts/model-manifest.json). Bộ cài kèm thư mục `licenses` chứa
giấy phép của mọi thành phần bên thứ ba.
