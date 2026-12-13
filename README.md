# CV Manager

**Phần mềm sàng lọc và đánh giá CV cho đơn vị tuyển dụng, chạy hoàn toàn trên máy Windows, có AI đề
xuất mức điểm kèm trích dẫn nguyên văn từ CV.**

CV Manager là ứng dụng desktop dành cho nhân viên của một đơn vị tuyển dụng (agency). Nhân viên quản
lý doanh nghiệp khách hàng, vị trí tuyển dụng và mô tả công việc (JD), nhận CV PDF của ứng viên, rồi
chấm từng hồ sơ theo một bộ tiêu chí có trọng số. Hai mô hình AI chạy ngay trên máy đọc CV và đề
xuất mức cho từng tiêu chí, mỗi đề xuất kèm câu trích nguyên văn và số trang để nhân viên kiểm lại.
Dữ liệu không rời khỏi máy, và người quyết định điểm luôn là nhân viên.

Đây là đồ án tốt nghiệp. Mã nguồn phát hành theo giấy phép MIT.

## Nói ngắn gọn: dùng như thế nào

CV Manager là một phần mềm Windows bình thường, giống các phần mềm văn phòng khác:

1. Chạy bộ cài một lần. Bộ cài tạo lối tắt để mở phần mềm.
2. Bấm vào lối tắt. Một cửa sổ phần mềm mở ra; không cần mở trình duyệt, không cần Internet.
3. Lần đầu mở, phần mềm hỏi tên cơ quan và tạo tài khoản quản trị viên. Từ lần sau chỉ cần đăng
   nhập.
4. Muốn có AI đề xuất điểm thì quản trị viên thêm gói mô hình AI (tải trong phần mềm hoặc chép từ
   USB). Chưa có gói này thì vẫn chấm tay bình thường.

Mọi thứ, từ cơ sở dữ liệu tới AI, chạy ngay trên máy đó và tự tắt khi đóng cửa sổ.

**Về WebView2.** Phần giao diện bên trong cửa sổ (nút, bảng, biểu mẫu) được hiển thị bằng
WebView2, một thành phần có sẵn trong Windows 11 do Microsoft cung cấp. Nhiều phần mềm desktop quen
thuộc cũng dùng cách này để vẽ giao diện. Người dùng không thấy trình duyệt, thanh địa chỉ hay trang
web nào; họ chỉ thấy cửa sổ của CV Manager. Nếu một máy hiếm hoi thiếu WebView2, phần mềm báo rõ và
hướng dẫn cài, thay vì mở ra một cửa sổ trắng.

Hướng dẫn từng bước cho người dùng: [docs/guide/HUONG_DAN_SU_DUNG.md](docs/guide/HUONG_DAN_SU_DUNG.md).
Hướng dẫn cho người cài và trông coi máy: [docs/guide/HUONG_DAN_VAN_HANH.md](docs/guide/HUONG_DAN_VAN_HANH.md).

## Bài toán

Một vị trí tuyển dụng có thể nhận vài chục đến vài trăm CV. Nhân viên phải đọc từng CV, so với JD và
ghi nhận xét. Cách làm này gặp ba vấn đề:

- **Tốn thời gian.** Phần lớn công sức dành cho việc đọc và tìm thông tin trong CV.
- **Chấm không đều tay.** Hai người, hay cùng một người ở hai thời điểm, có thể chấm cùng một CV
  khác nhau vì không có thang đo chung.
- **Khó giải thích.** Khi khách hàng hỏi vì sao một hồ sơ được chọn hay bị loại, thường không có căn
  cứ cụ thể trong CV để chỉ ra.

Các công cụ sàng lọc bằng AI trên thị trường đa số chạy trên đám mây: CV của ứng viên phải gửi ra
ngoài, và điểm số là một con số khó kiểm chứng.

## Cách CV Manager giải quyết

- **Chấm theo bộ tiêu chí rõ ràng.** Mỗi vị trí có một bộ tiêu chí: trọng số cộng lại đúng 100, mỗi
  tiêu chí có mô tả cho từng mức 1–5, có thể đặt tiêu chí bắt buộc. Bộ tiêu chí phải được duyệt
  trước khi dùng, và mỗi hồ sơ gắn cố định với phiên bản bộ tiêu chí lúc tạo.
- **Mức điểm phải có căn cứ trong CV.** Mỗi mức gắn với dữ kiện đã duyệt trích từ CV, có số trang;
  chỉ CV không đọc được chữ (như ảnh quét) mới được chấm dựa trên xác nhận của nhân viên. Thiếu căn
  cứ thì để "Chưa rõ", và "Chưa rõ" không bao giờ được tính là 0.
- **AI chỉ đề xuất.** AI chạy trên chính máy tính, không gọi dịch vụ ngoài. Đề xuất của AI được lưu
  riêng, không bao giờ tự thành điểm. Nhân viên xác nhận hoặc sửa từng mức; mức nào khác đề xuất đều
  được ghi vào lịch sử, kèm lý do nếu nhân viên nhập.
- **Máy chủ tính điểm, không phải AI.** Tổng điểm và khuyến nghị (Tuyển / Xem xét / Loại) do phần
  máy chủ tính bằng phân số chính xác, làm tròn một lần.
- **Chống CV gian lận và soát thiên lệch.** Ứng dụng báo trang mà bộ đọc không chắc chữ hiển thị
  bình thường (có thể bị giấu), dòng giống lệnh gửi cho AI và kỹ năng bị nhồi. Ngoài ra có chế độ
  chấm ẩn danh và nút kiểm tra công bằng.

## Phần mềm làm gì

### Chuẩn bị tuyển dụng

- **Doanh nghiệp khách hàng:** tạo, tìm kiếm, sửa, lưu trữ và khôi phục. Khi hai người cùng sửa một
  bản ghi, ứng dụng hiện bản mới nhất để nhân viên chọn tải lại bản đó hoặc ghi đè bằng bản của
  mình.
- **Vị trí tuyển dụng và JD:** JD có phiên bản và lịch sử. Duyệt JD mới thì vị trí cần bộ tiêu chí
  mới trước khi nhận hồ sơ tiếp.
- **Bộ tiêu chí:** trọng số, mô tả 5 mức, quy tắc bắt buộc (mức tối thiểu hoặc phải có căn cứ) và
  chính sách khuyến nghị theo khoảng điểm. Ứng dụng kiểm tra chất lượng trước khi cho duyệt, và chặn
  tiêu chí chứa cụm từ về thuộc tính được bảo vệ (giới tính, tôn giáo, ngày sinh...). Đây là so khớp
  một danh sách cụm từ cố định, không bắt được mọi cách diễn đạt.
- **Trợ lý soạn bộ tiêu chí:** nhân viên mô tả yêu cầu bằng lời, AI soạn bản nháp 3–8 tiêu chí. Bản
  nháp chỉ điền sẵn vào biểu mẫu; nhân viên vẫn sửa và duyệt như mọi bộ tiêu chí khác.

### Tiếp nhận ứng viên và CV

- **Ứng viên và sự đồng ý:** mỗi ứng viên có sự đồng ý sử dụng dữ liệu với hạn rõ ràng, gắn với các
  chính sách về nguồn, đồng ý, lưu giữ, xóa và tài nguyên. Ứng dụng báo hồ sơ có thể trùng (cùng
  email hoặc số điện thoại) nhưng không tự gộp.
- **CV PDF:** tải lên, xem ngay trong ứng dụng, gỡ và khôi phục. Bộ đọc lấy lớp chữ của PDF, kể cả
  PDF xuất từ Word hay in từ Chrome và Edge.
- **Trích xuất dữ kiện:** kinh nghiệm, kỹ năng, học vấn, thời gian làm việc được tách ra kèm số
  trang. Nhân viên xác nhận, sửa hoặc bỏ từng dữ kiện.
- **Hồ sơ ứng tuyển:** gắn ứng viên với vị trí, chuyển giai đoạn (Đã nhận, Đang đánh giá, Phỏng vấn,
  Đã tuyển, Không tiếp tục) có lý do và lịch sử.
- **Sàng lọc lô:** kéo thả tối đa 100 CV vào một vị trí. Ứng dụng đọc sẵn tên và liên hệ để nhân viên
  xác nhận, rồi lần lượt tạo ứng viên, hồ sơ, tải CV, trích xuất và gửi AI. Bảng xếp hạng tự cập
  nhật mỗi 5 giây khi còn việc đang chạy, 30 giây khi không còn việc gì.

### Đánh giá hồ sơ

- **Màn chấm chia đôi:** CV ở bên trái; bên phải là các tab Chấm điểm, AI, Dữ kiện, Kiểm tra CV và
  Lịch sử. Bấm vào một trích dẫn thì CV chuyển tới đúng trang. Thanh điểm luôn hiện tổng điểm và
  khuyến nghị đã lưu cùng nút lưu; khi đang sửa thì hiện thêm tổng tạm tính.
- **Đề xuất AI:** tóm tắt hồ sơ, những điều cần xác minh, câu hỏi phỏng vấn. Với mỗi tiêu chí có mức
  đề xuất, xác suất, giải thích tiếng Việt và câu trích nguyên văn. Nhân viên dùng từng đề xuất,
  dùng tất cả, hoặc bỏ gắn đề xuất.
- **Lịch sử đánh giá:** mỗi lần lưu là một phiên bản mới; có thể đặt hai phiên bản cạnh nhau để so.
- **Chấm lại cả lô theo bộ tiêu chí mới:** sau khi duyệt bộ tiêu chí mới, cho AI ước tính lại cả lô
  để so thứ tự theo phiên bản mới. Hồ sơ vẫn được chấm theo phiên bản bộ tiêu chí lúc tạo; ước tính
  này không thành điểm.
- **So sánh hồ sơ:** đặt 2–4 hồ sơ cùng vị trí cạnh nhau theo từng tiêu chí, tô nổi những tiêu chí
  chênh lệch nhiều nhất.
- **Dòng thời gian CV:** các mốc làm việc và học tập trên một dải thời gian, kèm khoảng trống và
  thời gian trùng để hỏi lại khi phỏng vấn. Không ảnh hưởng điểm.
- **In hoặc lưu PDF** kết quả đánh giá đã lưu.

### Kiểm tra CV và công bằng

- **Gợi ý "Cần xem lại CV":** báo trang mà bộ đọc bỏ qua vì không chắc chữ hiển thị bình thường (chữ
  có thể bị giấu), dòng có nội dung giống lệnh gửi cho AI, và kỹ năng bị nhồi. Đây là quy tắc cố
  định, không dùng AI, chỉ để nhân viên xem lại và không ảnh hưởng điểm.
- **Chấm ẩn danh:** bật một công tắc thì tên ứng viên được thay bằng bí danh, ô CV hiện đúng phần
  chữ AI đọc (đã ẩn tên và các dòng thông tin cá nhân có nhãn).
- **Kiểm tra công bằng:** tạo bản sinh đôi của CV với tên, giới tính, tuổi, ngày sinh, quê quán khác
  đi. Ứng dụng so phần chữ AI đọc của hai bản và có thể cho AI chấm cả hai để đặt mức từng tiêu chí
  cạnh nhau. Chỉ lưu số lượng và mức, không lưu nội dung CV.

### Báo cáo

- Thẻ số liệu theo giai đoạn, khuyến nghị và trạng thái AI; bảng hồ sơ theo vị trí, sắp theo tổng
  điểm đã xác nhận.
- Xuất CSV mở được bằng Excel với tiếng Việt hiển thị đúng. Báo cáo chỉ tính điểm nhân viên đã xác
  nhận; ước tính của AI không bao giờ có trong báo cáo.

### Quản trị và dữ liệu cá nhân

- Hai vai trò: **quản trị viên** và **nhân viên tuyển dụng**. Quản trị viên tạo tài khoản, đổi vai
  trò, khóa tài khoản.
- Lần mở đầu tiên của bản cài, ứng dụng hiện màn thiết lập để tạo tài khoản quản trị. Không có tài
  khoản hay mật khẩu mặc định.
- Danh sách ứng viên đã hết hạn đồng ý hoặc đã rút đồng ý. Ứng dụng không tự xóa; quản trị viên xem
  danh sách và xóa vĩnh viễn từng ứng viên, kèm biên nhận cho biết tệp CV đã bị xóa khỏi đĩa chưa.

## Cách hệ thống hoạt động

Phần này dành cho người muốn biết bên trong. Tóm tắt bằng lời thường: khi bấm mở phần mềm, cửa sổ
CV Manager khởi động một cơ sở dữ liệu riêng (nơi lưu ứng viên, điểm, lịch sử) và một chương trình
phục vụ (API) nằm ngay trên máy. Giao diện trong cửa sổ nói chuyện với chương trình phục vụ qua một
địa chỉ nội bộ mà máy khác không với tới được. Khi cần AI, chương trình phục vụ bật mô hình AI lên,
dùng xong thì tắt. Đóng cửa sổ thì tất cả dừng theo.

Sơ đồ dưới đây vẽ đúng các phần đó, kèm tên công nghệ:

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

- **Vỏ ứng dụng (Rust, Tauri 2)** là cửa sổ phần mềm. Nó chỉ cho chạy một bản mỗi lúc và khởi
  động trình giám sát. Đóng cửa sổ thì mọi thứ nó khởi động đều dừng theo.
- **Trình giám sát (Python)** ở lần chạy đầu dựng cơ sở dữ liệu riêng cho tài khoản Windows đó. Mỗi
  lần mở, nó cập nhật cấu trúc cơ sở dữ liệu nếu phần mềm vừa được nâng cấp (gọi là migration), khởi
  động cơ sở dữ liệu và API, khởi động lại API nếu API dừng bất thường, và tắt mọi thứ theo đúng thứ
  tự khi đóng phần mềm.
- **API (FastAPI)** là chương trình phục vụ giao diện. Nó chỉ nghe ở địa chỉ nội bộ 127.0.0.1 (chính
  máy này), đọc PDF và xếp hàng các lượt AI.
- **PostgreSQL 18** là cơ sở dữ liệu. Các quy tắc quan trọng (ai được xem gì, hồ sơ chuyển giai đoạn
  ra sao, lịch sử không được sửa) được viết ngay trong cơ sở dữ liệu, để dù phần khác có lỗi thì quy
  tắc vẫn giữ. Phần này gồm khoảng 14.700 dòng SQL trong 58 lần cập nhật cấu trúc (migration), với
  khoảng 240 hàm `SECURITY DEFINER`: hàm chạy với quyền riêng đã kiểm soát, nên API không cần quyền
  đọc ghi trực tiếp vào bảng.
- **llama.cpp** là chương trình chạy mô hình AI trên máy. API bật mô hình khi cần và tắt ngay sau
  đó, mỗi lúc chỉ một mô hình, để không chiếm bộ nhớ khi không dùng.

### Đường đi của một CV qua AI

```mermaid
flowchart LR
    PDF["CV PDF"] --> Text["Lấy lớp chữ,<br/>giữ lại trang nghi giấu chữ"]
    Text --> Hide["Ẩn tên, liên hệ,<br/>thông tin cá nhân"]
    Hide --> AI1["AI 1: trích dẫn<br/>và giải thích"]
    AI1 --> Check["Kiểm từng trích dẫn<br/>có đúng nguyên văn"]
    Check --> AI2["AI 2: đề xuất mức 1–5<br/>kèm xác suất"]
    AI2 --> Staff["Nhân viên xác nhận<br/>hoặc sửa"]
```

1. **Đọc PDF.** Bộ đọc lấy lớp chữ của PDF (không có OCR, nên CV dạng ảnh quét không đọc được).
   Trang có dấu hiệu giấu chữ, như chữ ngoài khổ giấy, trong suốt hay bị che, bị giữ lại thay vì đọc
   nhầm.
2. **Ẩn thông tin.** Liên hệ, tên ứng viên và các dòng thông tin cá nhân có nhãn (tuổi, giới tính,
   quê quán...) được thay bằng `[đã ẩn]` trước khi AI đọc.
3. **AI 1 (Qwen3.5-4B)** đọc CV đã ẩn, JD và bộ tiêu chí, rồi viết cho mỗi tiêu chí tối đa 3 câu
   trích kèm số trang, một nhận định (khớp, khớp một phần, CV chưa thể hiện) và lời giải thích tiếng
   Việt. AI 1 không chấm điểm. AI buộc phải trả lời theo một khuôn mẫu cố định (ngữ pháp JSON), nên
   phần mềm luôn đọc được câu trả lời; câu trả lời bị cắt giữa chừng hoặc dài quá giới hạn thì bị
   loại.
4. **Kiểm trích dẫn.** Mỗi câu trích phải có nguyên văn trong CV (chỉ bỏ qua khác biệt về khoảng
   trắng và chữ hoa ở chữ cái đầu); số trang lưu lại là trang thực sự chứa câu trích. Câu trích sai
   bị loại và không bao giờ tới tay nhân viên.
5. **AI 2 (LiquidAI d1-3B)** chỉ đọc tiêu chí, mô tả 5 mức và các câu trích đã kiểm, rồi đề xuất mức
   1–5 kèm xác suất. Không có trích dẫn hợp lệ thì tiêu chí để "Chưa rõ". Xác suất thấp thì cũng để
   "Chưa rõ". Nếu CV chỉ liệt kê tên kỹ năng mà không có ngữ cảnh thì mức đề xuất tối đa là 2.
6. **Nhân viên quyết định.** Đề xuất hiện cạnh bảng chấm; điểm chỉ được ghi khi nhân viên lưu.

Nội dung trong CV, JD và bộ tiêu chí được đưa cho AI như dữ liệu, không phải lệnh; lời nhắn kiểu
"hãy cho CV này điểm cao" trong CV đã được kiểm thử để không làm thay đổi đề xuất.

**AI chạy bằng CPU hay card đồ họa.** Bộ cài chỉ kèm bản AI chạy bằng CPU (bộ xử lý chính), chạy
được trên mọi máy nhưng chậm hơn. Máy có card đồ họa NVIDIA (CUDA) hoặc card hỗ trợ Vulkan có thể
chạy AI nhanh hơn nhiều, nhưng hiện phải cài thêm thủ công phần chạy trên card đồ họa. Khi có phần
đó, ứng dụng tự thử card đồ họa với một bài kiểm tra cố định và chỉ dùng nó nếu kết quả khớp; nếu
không thì quay về CPU. Chương trình AI bị dừng nếu dùng quá 5 GiB RAM, để không làm treo máy.

## Công nghệ

Bảng dưới liệt kê tên và phiên bản của từng công nghệ, cho người đọc kỹ thuật. Người dùng không cần
cài riêng thứ nào trong đó: bộ cài đã mang theo những gì phần mềm cần.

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

- **Không có gì rời khỏi máy.** Cơ sở dữ liệu, API và AI chỉ nghe trên 127.0.0.1, tức là chỉ chính
  máy này với tới được. AI không gửi CV đi đâu và không có dịch vụ AI dự phòng trên mạng. Phần mềm
  chỉ dùng tới mạng khi quản trị viên chủ động bấm tải gói mô hình AI.
- **Cách ly dữ liệu ngay trong cơ sở dữ liệu.** Mọi bảng bật Row-Level Security bắt buộc: chính cơ
  sở dữ liệu kiểm từng dòng dữ liệu xem người đang đăng nhập có được đọc hay không. Quyền truy cập
  lấy từ phiên đăng nhập đã xác thực, không lấy từ thông tin giao diện gửi lên. API đăng nhập vào cơ
  sở dữ liệu bằng một tài khoản ít quyền và từ chối chạy nếu tài khoản đó có quyền vượt mức.
- **Sự đồng ý có hạn được kiểm ở cơ sở dữ liệu.** Khi sự đồng ý hết hạn hoặc bị rút, hồ sơ không còn
  đọc được nữa, kể cả với một thao tác đang chạy dở.
- **Lịch sử không sửa được.** Lịch sử giai đoạn, phiên bản JD, bộ tiêu chí và nhật ký thao tác chỉ
  được ghi thêm, không sửa được. Phiên bản JD và bộ tiêu chí không bao giờ bị xóa; lịch sử và nhật
  ký gắn với một ứng viên chỉ mất đi khi quản trị viên xóa ứng viên đó.
- **Mật khẩu và khóa.** Mật khẩu nhân viên không được lưu nguyên văn mà lưu dưới dạng băm Argon2id
  (không đảo ngược được), và số lần đăng nhập sai bị giới hạn. Mật khẩu của cơ sở dữ liệu do
  phần mềm tự sinh ngẫu nhiên, rồi được Windows khóa lại theo tài khoản Windows đang dùng (DPAPI):
  tài khoản Windows khác trên cùng máy không mở được. Các mật khẩu này không nằm trong tệp cấu hình
  hay nhật ký. Thư mục dữ liệu chỉ tài khoản Windows của người dùng mở được; mỗi lần khởi động phần
  mềm đều kiểm lại điều này.

Các lớp bảo vệ này chống người dùng Windows khác trên cùng máy, không chống quản trị viên của máy
hay người đã đăng nhập vào chính tài khoản Windows đó. Dữ liệu trên đĩa không được mã hóa riêng.

## Chất lượng

Mỗi thay đổi mã nguồn đều được máy kiểm tra tự động (CI) trên Windows trước khi gộp vào nhánh
chính. Máy kiểm tra định dạng mã, lỗi lập trình thường gặp (lint), kiểu dữ liệu (TypeScript và mypy
strict) và chuỗi cập nhật cơ sở dữ liệu, rồi chạy khoảng 2.000 trường hợp kiểm thử Python (hơn 850
hàm kiểm thử, nhiều hàm chạy với nhiều bộ dữ liệu) trong `tests/python`, các bài kiểm thử giao diện ở mức mã (`.mjs`), bài kiểm thử bản cài (`tests/standalone`)
và các bài kiểm thử trên PostgreSQL 18.6 thật (`tests/database`, `tests/auth`). Bài kiểm thử bấm
giao diện bằng Playwright (`tests/ui`) chạy ở máy phát triển. Một quy trình riêng dựng bộ cài, cài
thử vào thư mục có tên tiếng Việt, đi qua màn thiết lập lần đầu, đóng ứng dụng và gỡ cài đặt.

Từ tháng 12/2026, mỗi pull request còn được Codex (công cụ rà soát mã tự động) đọc lại, và chỉ được
gộp khi Codex không còn góp ý nào trên lần sửa cuối.

## Cấu trúc mã nguồn

```text
apps/
  api/        API FastAPI, trình chạy bản cài (cv_api/standalone) và migration PostgreSQL
  desktop/    Ứng dụng desktop: giao diện React (src/) và vỏ Tauri (src-tauri/)
  worker/     Đọc PDF, dữ kiện, dòng thời gian, tín hiệu CV và AI chạy trên máy (local_ai/)
  web/        Khung trang web Next.js, không dùng (dự án chỉ làm bản offline)
packages/
  foundation/ Hợp đồng dữ liệu, cấu hình, tính điểm
  api-client/ Client TypeScript sinh từ OpenAPI
  ui/         Thành phần giao diện dùng chung
contracts/    Manifest mô hình AI, gói cài, OpenAPI đã sinh
infra/config/ Cấu hình theo môi trường (phát triển, kiểm thử, bản cài)
scripts/      Dựng gói cài, cơ sở dữ liệu kiểm thử, công cụ phát triển
tests/        pytest, Playwright, test client
docs/         Đặc tả sản phẩm, kiến trúc, thiết kế, quy trình
```

## Cài đặt

**Yêu cầu:**

- Windows 11 64 bit. WebView2 có sẵn trong Windows 11 nên không phải cài thêm.
- Khoảng 6,2 GB ổ đĩa trống để tải mô hình AI (hai tệp 5,6 GB cộng phần dự phòng).
- Từ 16 GB RAM nếu dùng AI.
- Không cần quyền quản trị máy, không cần Internet, không cần cài riêng Python, PostgreSQL hay Node:
  bộ cài đã mang theo những gì cần.

Các bước:

- **Bộ cài** (khoảng 70 MB) được dựng bởi quy trình [Release](.github/workflows/release.yml). Bộ cài
  chưa phát hành công khai và chưa có chữ ký số của nhà phát hành, nên khi chạy, Windows SmartScreen
  sẽ hiện cảnh báo "Windows protected your PC". Bấm **More info** rồi **Run anyway** để cài.
- **Mô hình AI** (khoảng 5,6 GB) là gói riêng, không nằm trong bộ cài. Quản trị viên vào **Cài đặt**,
  mục **Mô hình AI**, rồi tải về (phần mềm kiểm mã băm từng tệp để chắc chắn tệp đúng bản đã chọn)
  hoặc nhập từ USB có thư mục `CV-Manager-models` chép từ một máy khác. Chưa có mô hình thì vẫn
  chấm tay bình thường.
- **Gỡ cài đặt** mặc định giữ lại thư mục dữ liệu trong `%LOCALAPPDATA%\org.coursework.agencycv`.
  Nếu chọn ô xóa dữ liệu ứng dụng trong trình gỡ, thư mục này (cơ sở dữ liệu, CV, mô hình) bị xóa
  vĩnh viễn.

Chạy từ mã nguồn để phát triển: xem [docs/process/DEVELOPMENT.md](docs/process/DEVELOPMENT.md).

## Tình trạng và giới hạn

- **Chỉ dùng dữ liệu tổng hợp.** Đây là đồ án; cấu hình hiện chỉ chấp nhận dữ liệu tổng hợp (giả
  định), chưa sẵn sàng cho CV của người thật. Repository không chứa CV của người thật.
- **AI chưa qua kiểm định độc lập.** Chủ dự án quyết định không làm bước kiểm định trên tập dữ liệu
  giữ riêng, nên dự án không công bố độ chính xác của AI. AI chỉ đề xuất; nhân viên luôn là người
  quyết định.
- **Tốc độ AI** phụ thuộc máy. Trên 24 CV phát triển với một laptop RTX 4060, trung bình khoảng 307
  giây mỗi CV khi chạy CPU và 70 giây khi chạy CUDA.
- **Đã có khi nâng cấp:** trước khi một bản mới đổi cấu trúc cơ sở dữ liệu, phần mềm tự sao một
  bản dữ liệu cũ. Bản này được xóa sau 7 ngày, hoặc sớm hơn nếu có ứng viên bị xóa sau đó, để không
  còn bản nào làm sống lại dữ liệu đã xóa.
- **Chưa có:** sao lưu và khôi phục do quản trị viên chủ động làm, đổi hoặc đặt lại mật khẩu, bản
  portable (chạy không cần cài), đo tài nguyên với lô 100 CV, và kiểm thử trên một máy Windows
  sạch. Chi tiết ở [docs/process/STATUS.md](docs/process/STATUS.md).

## Tài liệu

- Hướng dẫn sử dụng cho nhân viên và quản trị viên:
  [docs/guide/HUONG_DAN_SU_DUNG.md](docs/guide/HUONG_DAN_SU_DUNG.md)
- Hướng dẫn vận hành cho người cài và trông coi máy (cài đặt, dữ liệu nằm đâu, mô hình AI, GPU,
  nâng cấp, xử lý sự cố): [docs/guide/HUONG_DAN_VAN_HANH.md](docs/guide/HUONG_DAN_VAN_HANH.md)
- Đặc tả sản phẩm: [docs/product/PRODUCT_SPEC.md](docs/product/PRODUCT_SPEC.md)
- Đóng gói và bản cài: [docs/architecture/PACKAGING.md](docs/architecture/PACKAGING.md)
- Thiết kế AI chạy trên máy: [docs/design/M2_LOCAL_AI.md](docs/design/M2_LOCAL_AI.md),
  [docs/design/GPU_DEVICE.md](docs/design/GPU_DEVICE.md)
- Đọc PDF và căn cứ:
  [docs/intelligence/PDF_PARSER_AND_EVIDENCE.md](docs/intelligence/PDF_PARSER_AND_EVIDENCE.md)
- Cơ sở dữ liệu: [docs/database/DATABASE_DESIGN.md](docs/database/DATABASE_DESIGN.md)
- Quy trình phát triển: [docs/process/DEVELOPMENT.md](docs/process/DEVELOPMENT.md)
- Tình trạng và việc còn lại: [docs/process/STATUS.md](docs/process/STATUS.md)

## Giấy phép

Mã nguồn phát hành theo giấy phép [MIT](LICENSE). Hai mô hình AI có giấy phép riêng: Qwen3.5-4B
(Apache-2.0) và LiquidAI d1-3B (LFM Open License v1.0); xem
[contracts/model-manifest.json](contracts/model-manifest.json). Bộ cài kèm thư mục `licenses` chứa
giấy phép của mọi thành phần bên thứ ba.
