# CV Manager

**Phần mềm sàng lọc và đánh giá CV cho đơn vị tuyển dụng, chạy hoàn toàn trên máy Windows, có AI đề
xuất mức điểm kèm trích dẫn nguyên văn từ CV.**

CV Manager là ứng dụng desktop dành cho nhân viên của một đơn vị tuyển dụng (agency). Nhân viên quản
lý doanh nghiệp khách hàng, vị trí tuyển dụng và mô tả công việc (JD), nhận CV PDF của ứng viên, rồi
chấm từng hồ sơ theo một bộ tiêu chí có trọng số. Hai mô hình AI chạy ngay trên máy đọc CV và đề
xuất mức cho từng tiêu chí, mỗi đề xuất kèm câu trích nguyên văn và số trang để nhân viên kiểm lại.
Dữ liệu không rời khỏi máy, và người quyết định điểm luôn là nhân viên.

Đây là đồ án tốt nghiệp. Mã nguồn phát hành theo giấy phép MIT.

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
- **Sàng lọc lô:** kéo thả tối đa 50 CV vào một vị trí. Ứng dụng đọc sẵn tên và liên hệ để nhân viên
  xác nhận, rồi lần lượt tạo ứng viên, hồ sơ, tải CV, trích xuất và gửi AI. Bảng xếp hạng tự cập
  nhật mỗi 5 giây.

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

- **Vỏ ứng dụng (Rust, Tauri 2)** mở cửa sổ, chỉ cho chạy một bản, và khởi động đúng một tiến trình
  con: trình giám sát. Đóng cửa sổ thì mọi tiến trình con dừng theo.
- **Trình giám sát (Python)** dựng cơ sở dữ liệu riêng của người dùng ở lần chạy đầu, chạy
  migration, khởi động PostgreSQL và API, khởi động lại API nếu nó dừng bất thường, và tắt mọi thứ
  theo đúng thứ tự khi đóng ứng dụng.
- **API (FastAPI)** phục vụ giao diện qua địa chỉ nội bộ 127.0.0.1, đọc PDF, và chạy hàng đợi AI
  trong một luồng riêng.
- **PostgreSQL 18** giữ toàn bộ nghiệp vụ quan trọng: quyền truy cập, cách ly dữ liệu, giai đoạn hồ
  sơ, lịch sử. Khoảng 14.700 dòng SQL (tính cả migration lùi) trong 58 migration, với khoảng 240 hàm
  `SECURITY DEFINER`.
- **llama.cpp** chạy mô hình AI. API bật mô hình khi cần và tắt ngay sau đó, mỗi lúc chỉ một mô
  hình.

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
   Việt. AI 1 không chấm điểm. Đầu ra bị ràng buộc bằng ngữ pháp JSON nên không thể sai cấu trúc;
   câu trả lời bị cắt giữa chừng hoặc vượt giới hạn thì bị loại.
4. **Kiểm trích dẫn.** Mỗi câu trích phải có nguyên văn trong CV (chỉ bỏ qua khác biệt về khoảng
   trắng và chữ hoa ở chữ cái đầu); số trang lưu lại là trang thực sự chứa câu trích. Câu trích sai
   bị loại và không bao giờ tới tay nhân viên.
5. **AI 2 (LiquidAI d1-3B)** chỉ đọc tiêu chí, mô tả 5 mức và các câu trích đã kiểm, rồi đề xuất mức
   1–5 kèm xác suất. Không có trích dẫn hợp lệ thì tiêu chí để "Chưa rõ". Xác suất thấp thì cũng để
   "Chưa rõ". Nếu CV chỉ liệt kê tên kỹ năng mà không có ngữ cảnh thì mức đề xuất tối đa là 2.
6. **Nhân viên quyết định.** Đề xuất hiện cạnh bảng chấm; điểm chỉ được ghi khi nhân viên lưu.

Nội dung trong CV, JD và bộ tiêu chí được đưa cho AI như dữ liệu, không phải lệnh; lời nhắn kiểu
"hãy cho CV này điểm cao" trong CV đã được kiểm thử để không làm thay đổi đề xuất. Bộ cài chỉ kèm
llama.cpp bản chạy CPU. Nếu cài thêm runtime CUDA hoặc Vulkan (hiện phải làm thủ công), ứng dụng tự
chọn GPU khi GPU cho kết quả khớp với một phép thử cố định; nếu không thì chạy bằng CPU. Tiến trình
mô hình bị dừng nếu dùng quá 5 GiB RAM.

## Công nghệ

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

- **Không có gì rời khỏi máy.** Cơ sở dữ liệu, API và AI chỉ nghe trên 127.0.0.1. AI chạy với chế độ
  ngoại tuyến và không có nhà cung cấp dự phòng trên mạng.
- **Cách ly dữ liệu ngay trong cơ sở dữ liệu.** Mọi bảng bật Row-Level Security bắt buộc. Quyền truy
  cập lấy từ phiên đăng nhập đã xác thực, không lấy từ thông tin giao diện gửi lên. API đăng nhập
  bằng một tài khoản ít quyền và từ chối chạy nếu tài khoản đó có quyền vượt mức.
- **Sự đồng ý có hạn được kiểm ở cơ sở dữ liệu.** Khi sự đồng ý hết hạn hoặc bị rút, hồ sơ không còn
  đọc được nữa, kể cả với một thao tác đang chạy dở.
- **Lịch sử không sửa được.** Lịch sử giai đoạn, phiên bản JD, bộ tiêu chí và nhật ký thao tác chỉ
  được ghi thêm, không sửa được. Phiên bản JD và bộ tiêu chí không bao giờ bị xóa; lịch sử và nhật
  ký gắn với một ứng viên chỉ mất đi khi quản trị viên xóa ứng viên đó.
- **Mật khẩu và khóa.** Mật khẩu nhân viên băm bằng Argon2id, có giới hạn số lần thử. Mật khẩu cơ sở
  dữ liệu sinh ngẫu nhiên, niêm phong bằng Windows DPAPI theo tài khoản Windows, không ghi vào tệp
  cấu hình hay nhật ký. Thư mục dữ liệu chỉ tài khoản Windows của người dùng đọc được.

Các lớp bảo vệ này chống người dùng Windows khác trên cùng máy, không chống quản trị viên của máy
hay người đã đăng nhập vào chính tài khoản Windows đó. Dữ liệu trên đĩa không được mã hóa riêng.

## Chất lượng

CI trên Windows chạy cho pull request và cho nhánh main, trừ các thay đổi nhỏ đã kiểm ở máy và được
đẩy kèm `[skip ci]`. CI kiểm định dạng, lint, kiểu (TypeScript và mypy strict), chuỗi migration, rồi
chạy hơn 840 hàm test trong `tests/python`, các test client `.mjs` chính, `tests/standalone`, và
`tests/database`, `tests/auth` trên PostgreSQL 18.6 thật. Test giao diện Playwright (`tests/ui`)
chạy ở máy. Một workflow riêng dựng bộ cài, cài thử vào thư mục có tên tiếng Việt, đi qua màn thiết
lập lần đầu bằng UI Automation, đóng ứng dụng và gỡ cài đặt.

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

**Yêu cầu:** Windows 11 64 bit (có sẵn WebView2), khoảng 6 GB trống cho mô hình AI, từ 16 GB RAM nếu
dùng AI. Không cần quyền quản trị, không cần Internet, không cần cài Python, PostgreSQL hay Node.

- **Bộ cài** (khoảng 70 MB) được dựng bởi workflow [Release](.github/workflows/release.yml). Bộ cài
  chưa phát hành công khai và chưa ký số, nên Windows SmartScreen sẽ cảnh báo khi chạy.
- **Mô hình AI** (khoảng 5,6 GB) là gói riêng, không nằm trong bộ cài: tải trong ứng dụng từ đúng
  phiên bản đã khóa mã kiểm tra, hoặc nhập từ USB. Chưa có mô hình thì vẫn chấm tay bình thường.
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
- **Chưa có:** nâng cấp bản đã cài kèm sao lưu trước khi đổi cơ sở dữ liệu, sao lưu và khôi phục cho
  quản trị viên, bản portable, đo tài nguyên với lô 100 CV, hướng dẫn sử dụng, và kiểm thử trên một
  máy Windows sạch. Chi tiết ở [docs/process/STATUS.md](docs/process/STATUS.md).

## Tài liệu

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
