# Hướng dẫn vận hành CV Manager

Tài liệu dành cho người cài đặt và trông coi CV Manager trên một máy Windows, thường là quản trị
viên của đơn vị. Bạn không cần biết lập trình. Tài liệu nói cách cài, dữ liệu nằm ở đâu, cách
đưa mô hình AI vào máy, cách nâng cấp, xóa dữ liệu và xử lý khi ứng dụng không mở được. Cách dùng
hằng ngày (ứng viên, CV, chấm điểm) nằm trong [Hướng dẫn sử dụng](HUONG_DAN_SU_DUNG.md).

Tài liệu viết cho phiên bản 1.1.6. Cách đọc giống hướng dẫn sử dụng: tên nút, mục menu và ô nhập
được in **đậm**. Câu ứng dụng hiện ra được đặt trong ngoặc kép "...". Phần trong ngoặc nhọn, ví
dụ {mã}, là chỗ ứng dụng điền nội dung cụ thể, hoặc chỗ bạn thay bằng giá trị của máy mình, ví dụ
{tên tài khoản}. Khi gõ, không gõ dấu ngoặc nhọn.

## Mục lục

1. [Yêu cầu máy](#1-yêu-cầu-máy)
2. [Cài đặt](#2-cài-đặt)
3. [Dữ liệu nằm ở đâu](#3-dữ-liệu-nằm-ở-đâu)
4. [Mô hình AI](#4-mô-hình-ai)
5. [Chạy AI bằng GPU](#5-chạy-ai-bằng-gpu)
6. [Nâng cấp lên phiên bản mới](#6-nâng-cấp-lên-phiên-bản-mới)
7. [Xóa dữ liệu theo yêu cầu](#7-xóa-dữ-liệu-theo-yêu-cầu)
8. [Sao lưu và khôi phục](#8-sao-lưu-và-khôi-phục)
9. [Nhật ký và khi gặp sự cố](#9-nhật-ký-và-khi-gặp-sự-cố)
10. [Giới hạn của phiên bản này](#10-giới-hạn-của-phiên-bản-này)

---

## 1. Yêu cầu máy

Về đơn vị: MiB và GiB gần bằng MB và GB (1 GiB ≈ 1,07 GB). Trình quản lý tác vụ và File Explorer
của Windows tính theo kiểu MiB, GiB nhưng ghi chữ MB, GB.

- **Hệ điều hành**: Windows 11 bản 64 bit.
- **Quyền**: không cần quyền quản trị Windows. Bộ cài chỉ cài cho tài khoản Windows đang dùng.
- **Mạng**: không cần Internet để cài và dùng. Chỉ cần mạng trong các trường hợp do người dùng
  chủ động bật hoặc bấm: tải mô hình AI ngay trong ứng dụng (xem [mục 4](#4-mô-hình-ai)),
  kiểm tra và cập nhật ngay trong ứng dụng ([mục 6](#6-nâng-cấp-lên-phiên-bản-mới)), và khi
  nhân viên bấm **Lấy thông tin GitHub** để đọc hồ sơ và kho công khai của một tài khoản
  GitHub có trong CV (chỉ gửi tên tài khoản và tên các kho công khai mà GitHub trả về, không gửi
  nội dung CV, không lưu, không tính điểm; phần AI tóm tắt chạy ngay trên máy).
  Ngoài các việc đó, ứng dụng không gọi ra ngoài máy.
- **Phần mềm khác**: không cần cài Python, PostgreSQL, Node hay Docker. Bộ cài đã mang theo những
  gì ứng dụng cần, trừ WebView2.
- **WebView2**: tên đầy đủ là Microsoft Edge WebView2 Runtime. Đây là thành phần của Windows dùng
  để hiển thị giao diện ứng dụng. Windows 11 có sẵn thành phần này, nên bộ cài không mang theo.
  Mỗi lần mở, ứng dụng kiểm tra WebView2 có trên máy không. Nếu thiếu, ứng dụng báo lỗi và hướng
  dẫn cài (xem [mục 9](#9-nhật-ký-và-khi-gặp-sự-cố)).
- **RAM**: nên có từ 16 GB nếu dùng AI. Mỗi lúc chỉ chạy một mô hình AI, và mô hình bị dừng nếu
  dùng quá 5 GiB RAM. Khi AI chạy, máy cần còn trống khoảng 3,5 GB RAM (cỡ tệp mô hình lớn hơn,
  2,87 GB, cộng 512 MiB). Để xem RAM trống, nhấn Ctrl+Shift+Esc để mở **Trình quản lý tác vụ**
  (**Task Manager**), chọn thẻ **Hiệu suất** (**Performance**), chọn **Bộ nhớ** (**Memory**) rồi
  xem số **Khả dụng** (**Available**). Thiếu RAM thì AI báo lỗi; đóng bớt chương trình rồi chạy
  lại. Không dùng AI thì chấm tay vẫn chạy bình thường.
- **Ổ đĩa**:
  - bộ cài: khoảng 75 MB; thư mục cài có thêm khoảng 86 MB cho phần chạy trên card đồ họa;
  - hai tệp mô hình AI tổng khoảng 5,6 GB; khi tải hay nhập lần đầu, ổ chứa thư mục dữ liệu
    (thường là ổ C:) cần còn trống khoảng 6,2 GB (cỡ hai tệp cộng 512 MiB dự phòng);
  - dữ liệu (cơ sở dữ liệu, CV) tăng dần theo lượng dùng. Mỗi CV PDF tối đa 10 MB. Kho CV luôn
    giữ lại 512 MiB trống trên ổ: khi ổ gần đầy, ứng dụng từ chối tải CV mới với câu "Kho tài
    liệu không đủ chỗ trống.";
  - mỗi lần nâng cấp, ổ phải còn trống ít nhất bằng cỡ cơ sở dữ liệu cộng 64 MiB (xem
    [mục 6](#6-nâng-cấp-lên-phiên-bản-mới)).
- **GPU (card đồ họa)**: không bắt buộc. Bộ cài đã mang sẵn cả bản chạy AI bằng card đồ họa
  (Vulkan) lẫn bản chạy bằng bộ xử lý chính (CPU): máy có card phù hợp thì ứng dụng tự dùng card
  mà không cần cài thêm gì; không có card hoặc card không đạt phép thử thì tự chạy bằng CPU. Nếu
  máy có card NVIDIA và muốn dùng CUDA thay cho Vulkan, có thể đặt thêm bằng tay
  ([mục 5](#5-chạy-ai-bằng-gpu)).
- **Tên thư mục**: cơ sở dữ liệu chỉ đọc được tên thư mục mà bảng mã của máy chứa đủ, hoặc tên
  ngắn 8.3 mà Windows tự đặt trên ổ hệ thống. Ngoài hai trường hợp đó, ứng dụng báo lỗi
  `PATH_NOT_SUPPORTED_BY_POSTGRESQL` ([mục 9](#9-nhật-ký-và-khi-gặp-sự-cố)). Hai thư mục liên quan:
  - **thư mục cài**: bộ cài tự kiểm. Nếu tên đã chọn không dùng được (thường gặp khi cài vào ổ
    khác ổ hệ thống), nó cài vào thư mục `CV Manager` ở cùng chỗ;
  - **thư mục dữ liệu**: nằm trong thư mục của tài khoản Windows (mục 3), nên theo tên tài khoản.
    Thư mục này không đổi được. Nếu gặp lỗi, hãy cài dưới một tài khoản Windows có tên không dấu
    (ví dụ `nhansu`).

  Mỗi bộ cài được thử cài vào cả hai loại ổ trước khi gửi đi.

Dự án chưa chốt cấu hình tối thiểu chính thức về CPU, RAM và ổ đĩa. Các con số trên lấy từ tài
liệu và mã của phiên bản này.

---

## 2. Cài đặt

### Nhận bộ cài

Bộ cài là một tệp có tên kết thúc bằng `-setup.exe`. Tải tệp này và tệp `SHA256SUMS.txt` ở trang
[Releases](https://github.com/Asdb24/CV-Manager/releases) của dự án, để cả hai vào một thư mục. Hãy
lưu chúng ở nơi an toàn, vì bạn sẽ cần khi cài lại trên máy không có mạng.

SHA-256 là một chuỗi kiểm tra 64 ký tự: tệp bị đổi dù một byte thì chuỗi cũng khác. Tệp
`SHA256SUMS.txt` ghi mã SHA-256 của bộ cài, nhưng nó nằm cùng chỗ với bộ cài. Vì vậy so với tệp này
chỉ phát hiện được tệp hỏng khi tải hay chép; nếu ai đó thay cả hai tệp thì chúng vẫn khớp nhau. Muốn
chắc bộ cài đúng là bản người phụ trách đã dựng, hãy xin họ đọc hoặc gửi mã SHA-256 qua một kênh khác
(ví dụ đọc qua điện thoại, hay tin nhắn riêng). Người phụ trách lấy mã này trong nhật ký
bước "Build installer" của đúng lần dựng.

Trước khi cài, hãy so mã:

1. Mở thư mục chứa bộ cài trong File Explorer. Bấm vào thanh địa chỉ ở trên cùng, xóa chữ đang có,
   gõ `powershell` rồi nhấn Enter. Một cửa sổ nền xanh hoặc đen mở ra, đã đứng sẵn ở thư mục đó.
2. Gõ `Get-FileHash -Algorithm SHA256 ` (có dấu cách ở cuối), gõ vài chữ đầu của tên bộ cài rồi
   nhấn Tab để PowerShell tự điền đủ tên tệp, rồi nhấn Enter.
3. PowerShell in ra một bảng có cột **Hash**, là một chuỗi 64 ký tự chữ và số. Mở `SHA256SUMS.txt`
   bằng Notepad (bấm chuột phải vào tệp, chọn **Mở bằng** rồi chọn **Notepad**). Tìm dòng có tên
   bộ cài; chuỗi ở đầu dòng phải giống hệt cột **Hash** (không phân biệt chữ hoa, chữ thường). So
   thêm với mã người phụ trách gửi qua kênh riêng.
4. Khác dù một ký tự thì không cài tệp đó và báo người phụ trách dự án.

### Cảnh báo SmartScreen

Bộ cài không có chữ ký số. Vì vậy khi chạy, Windows SmartScreen hiện một hộp cảnh báo màu xanh
rằng Windows đã chặn một ứng dụng lạ. Nếu mã SHA-256 đã khớp cả với `SHA256SUMS.txt` lẫn với mã
người phụ trách gửi qua kênh riêng:

1. Trong hộp cảnh báo, bấm vào dòng chữ gạch chân nằm ngay dưới đoạn cảnh báo (Windows tiếng Anh
   ghi **More info**; Windows tiếng Việt ghi chữ tương tự "Thông tin thêm"). Hộp mở rộng, hiện tên
   tệp và dòng "Publisher: Unknown publisher" (nhà phát hành: không rõ).
2. Lúc này mới có thêm một nút ở góc dưới bên phải (tiếng Anh: **Run anyway**; tiếng Việt: chữ
   tương tự "Vẫn chạy"). Bấm nút đó.

Không làm bước này với tệp mà bạn chưa so mã.

### Cài

1. Bấm đúp vào tệp `-setup.exe`. Bộ cài không hỏi quyền quản trị. Các trang của bộ cài viết bằng
   tiếng Việt; nút sang trang kế tiếp nằm ở góc dưới bên phải.
2. Trang chọn thư mục cài điền sẵn
   `%LOCALAPPDATA%\Quản lý hồ sơ tuyển dụng\`. `%LOCALAPPDATA%` là thư mục riêng của tài khoản
   Windows, thường là `C:\Users\{tên tài khoản}\AppData\Local`. Nên giữ nguyên. Khi cài vào ổ
   khác, bộ cài có thể đổi tên thư mục cuối thành `CV Manager` (mục 1). Bấm nút cài đặt ở góc dưới bên phải và chờ thanh tiến độ chạy hết.
3. Ở trang cuối, bấm nút kết thúc. Mở ứng dụng bằng mục "Quản lý hồ sơ tuyển dụng" trong menu Start
   (gõ "Quản lý hồ sơ" vào ô tìm kiếm của Start). Nếu trang cuối có ô **Tạo biểu tượng ngoài màn
   hình** và bạn chọn ô đó, lối tắt cũng có trên màn hình nền. Mục gỡ cài đặt cũng mang tên "Quản lý hồ sơ tuyển dụng".

Mỗi tài khoản Windows cài riêng và có dữ liệu riêng. Người dùng một tài khoản Windows khác trên
cùng máy không thấy bản cài hay dữ liệu của bạn.

**Chọn đúng máy và tài khoản Windows trước khi cài.** Dữ liệu chỉ nằm trên máy này và chỉ mở được
bằng tài khoản Windows đã cài (mục 3). Vì vậy mọi nhân viên muốn dùng chung dữ liệu phải làm việc
trên chính máy này, đăng nhập Windows bằng chính tài khoản đã cài, rồi đăng nhập ứng dụng bằng tài
khoản ứng dụng riêng của mình. Mỗi lúc chỉ một người dùng được ứng dụng: người sau đăng nhập sau
khi người trước đã đăng xuất. Nếu một nhân viên tự cài ứng dụng trên tài khoản Windows của họ, họ
có một bản riêng, trống, không thấy dữ liệu của đơn vị. Không có cách chuyển dữ liệu từ bản này
sang bản khác.

### Bộ cài có gì và không có gì

Thư mục cài gồm `agency-cv-shell.exe` (chương trình mở cửa sổ) và thư mục `payload\`:

- `python\`: Python 3.13 riêng của ứng dụng, cài kèm mã của phần xử lý và các thư viện nó cần;
- `pgsql\`: PostgreSQL 18 riêng, là hệ quản trị cơ sở dữ liệu;
- `llama-cpu\`: llama.cpp bản chạy CPU, là chương trình chạy mô hình AI;
- `llama-vulkan\`: llama.cpp bản chạy card đồ họa qua Vulkan, dùng tự động khi máy có card phù
  hợp;
- `app\`: các bước chuyển cấu trúc cơ sở dữ liệu (migration), cấu hình mẫu và các tệp kê
  (manifest) của mô hình AI trong `app\contracts\`;
- `licenses\`: giấy phép của mọi thành phần bên thứ ba, có danh mục ở `licenses\README.txt`;
- `release.json`: số phiên bản;
- `payload-manifest.json`: danh sách mọi tệp trong `payload\`, kèm số byte và mã SHA-256.

Bộ cài **không** có:

- **Hai tệp mô hình AI** (khoảng 5,6 GB). Bạn tải hoặc nhập riêng, xem [mục 4](#4-mô-hình-ai).
- **Runtime CUDA** (bản llama.cpp riêng cho card NVIDIA), vì tệp CUDA của NVIDIA không do dự án
  phân phối; xem [mục 5](#5-chạy-ai-bằng-gpu).
- **WebView2**, vì Windows 11 có sẵn.

Không sửa tệp nào trong thư mục cài. Mỗi lần nâng cấp, bộ cài xóa và chép lại cả thư mục
`payload\`.

### Lần mở đầu tiên

1. Mở ứng dụng. Trước hết, một cửa sổ nhỏ hiện "Đang mở ứng dụng…" và "Lần đầu mở có thể mất vài
   phút để chuẩn bị cơ sở dữ liệu trên máy này." Lần đầu, ứng dụng tạo cơ sở dữ liệu riêng trong
   thư mục dữ liệu (xem [mục 3](#3-dữ-liệu-nằm-ở-đâu)). Ứng dụng chờ tối đa 10 phút; quá thời gian
   đó thì báo lỗi. Sau đó cửa sổ chính mở ra và có thể hiện thêm "Đang mở không gian làm việc…"
   trong vài giây.
2. Màn **Thiết lập lần đầu** hiện ra. Người cài máy điền tên cơ quan, tên đăng nhập và mật khẩu
   của quản trị viên. Các bước chi tiết ở
   [Hướng dẫn sử dụng, mục 2](HUONG_DAN_SU_DUNG.md#2-thiết-lập-lần-đầu).
3. Bấm **Tạo và đăng nhập**. Màn này chỉ hiện một lần cho mỗi thư mục dữ liệu. Ngay sau đó, màn
   **Thêm AI đề xuất điểm** mở ra và tự quét máy tìm mô hình AI còn thiếu để quản trị viên chọn
   dùng bản có trên máy, tải AI về, nhập từ thư mục hoặc bấm **Dùng ngay, thêm AI sau** (xem
   [mục 4](#4-mô-hình-ai)).

> **Cảnh báo: mật khẩu của quản trị viên duy nhất không đặt lại được khi đã quên.** Màn hình ghi:
> "Hãy ghi lại mật khẩu này. Nếu quên, chưa có cách nào lấy lại." Người dùng còn nhớ mật khẩu hiện
> tại có thể tự đổi mật khẩu của chính mình trong **Cài đặt → Tài khoản của bạn** (các lần đăng
> nhập khác tự động đăng xuất). Một quản trị viên cũng đặt lại được mật khẩu cho tài khoản khác, kể
> cả quản trị viên khác (nút **Đặt lại mật khẩu**; mọi lần đăng nhập của người đó đăng xuất ngay và
> người đó phải tự đặt mật khẩu mới ở lần đăng nhập tiếp theo), nhưng không ai tự đặt lại được mật
> khẩu khi đã quên. Màn **Thiết lập lần đầu** không hiện lại khi đã có quản trị viên. Nếu quên mật
> khẩu của quản trị viên duy nhất, phiên bản này không có cách nào lấy lại quyền quản trị: không
> thêm được tài khoản, không gia hạn được chính sách riêng tư, không xóa được dữ liệu ứng viên.
>
> Hãy làm cả hai việc sau ngay khi thiết lập xong:
>
> - Cất mật khẩu ở nơi an toàn, ví dụ trình quản lý mật khẩu của đơn vị.
> - Tạo thêm một tài khoản có vai trò **Quản trị viên** cho người thứ hai (xem
>   [Hướng dẫn sử dụng, mục 5](HUONG_DAN_SU_DUNG.md#5-tài-khoản-nhân-viên-quản-trị-viên)), để
>   còn người quản trị khi một mật khẩu bị quên: người thứ hai đặt lại mật khẩu cho người quên.
>
> Nếu đã quên mật khẩu và không còn quản trị viên nào khác, cách duy nhất có trong phiên bản này để
> có lại màn **Thiết lập lần đầu** là gỡ cài đặt có chọn ô xóa dữ liệu ứng dụng, rồi cài lại. Làm
> vậy là **mất vĩnh viễn toàn bộ dữ liệu** (xem phần Gỡ cài đặt bên dưới).
>
> Nếu nghi ngờ mật khẩu bị lộ mà vẫn nhớ mật khẩu hiện tại: hãy tự đổi mật khẩu ngay trong **Cài
> đặt → Tài khoản của bạn**; mọi lần đăng nhập khác của tài khoản đó đăng xuất ngay. Nếu mật khẩu
> của một quản trị viên bị lộ và không tự đổi được (hoặc cần khóa ngay): quản trị viên thứ hai bấm
> **Đặt lại mật khẩu** ở dòng của tài khoản đó
> ([Hướng dẫn sử dụng, mục 5](HUONG_DAN_SU_DUNG.md#5-tài-khoản-nhân-viên-quản-trị-viên)); mọi
> lần đăng nhập đang mở của tài khoản đó đăng xuất ngay, kể cả phiên của người đã lấy được mật
> khẩu, và mật khẩu mới chỉ là mật khẩu tạm thời (người dùng bắt buộc tự đặt mật khẩu mới ở lần
> đăng nhập kế tiếp). Quản trị viên thứ hai cũng có thể xem **Các lần đăng nhập** và **Đăng xuất
> khỏi mọi nơi**. Một quản trị viên không tự đặt lại mật khẩu khi đã quên, không tự đổi vai trò hay
> tự vô hiệu hóa được tài khoản của chính mình (chỉ tự đổi được tên hiển thị và tự đổi mật khẩu khi
> nhớ mật khẩu hiện tại).
>
> Rủi ro cần biết: mật khẩu do quản trị viên đặt lại chỉ là mật khẩu tạm thời — ở lần đăng nhập
> tiếp theo, người dùng bắt buộc tự đặt mật khẩu mới ở màn **Đổi mật khẩu** trước khi vào ứng dụng
> (nhật ký ghi rõ ai đặt lại cho ai và lúc nào). Tuy nhiên, vì quản trị viên đặt lại được mật khẩu
> của quản trị viên khác và ứng dụng không hỏi lại mật khẩu của người đang đặt lại, ai lấy được mật
> khẩu của một quản trị viên vẫn có thể đặt lại và chiếm mọi tài khoản quản trị viên khác. Vì vậy:
> chỉ đặt lại khi người đó không đăng nhập được hoặc mật khẩu đã lộ, báo cho họ biết, và không để
> máy đang đăng nhập bằng tài khoản quản trị viên mà không có người.
>
> Sau khi khôi phục một bản sao lưu cũ, mật khẩu của các tài khoản trở về như lúc sao lưu: **mật
> khẩu đã đặt lại hoặc tự đổi sau thời điểm sao lưu sẽ trở về mật khẩu cũ (mật khẩu từng bị lộ có
> thể dùng được trở lại)**. Nếu đơn vị chỉ có một quản trị viên, người này vẫn phải nhớ mật khẩu ở
> thời điểm sao lưu để đăng nhập lại. Nhật ký đặt lại và đổi mật khẩu cũng trở về như lúc sao lưu,
> nên ứng dụng không nhắc được những tài khoản nào đã đặt lại hoặc tự đổi sau đó. Trước khi khôi
> phục, ghi lại các tài khoản đã đặt lại hoặc tự đổi mật khẩu kể từ ngày của bản sao lưu; khôi phục
> xong, đặt lại hoặc đổi lại lần nữa cho từng tài khoản đó.

Không có tài khoản hay mật khẩu mặc định nào.

### Mở và đóng ứng dụng

- Mỗi tài khoản Windows chỉ chạy được một bản ứng dụng. Mở lần hai thì cửa sổ đang chạy được đưa
  lên trước, không có cửa sổ mới.
- Đóng cửa sổ là đóng hẳn: ứng dụng dừng phần xử lý (API) rồi dừng cơ sở dữ liệu theo thứ tự. Nếu
  chương trình chính bị tắt đột ngột, Windows tự dừng mọi tiến trình con của nó; PostgreSQL tự phục
  hồi ở lần mở sau.
- Ngay sau khi đóng, nếu mở lại sớm, ứng dụng chờ lần trước đóng xong (tối đa 3 phút).

### Gỡ cài đặt

Gỡ ở ứng dụng **Cài đặt** của Windows (không phải màn Cài đặt của CV Manager): mở **Cài đặt**,
chọn **Ứng dụng**, rồi **Ứng dụng đã cài đặt**; tìm "Quản lý hồ sơ tuyển dụng", bấm dấu ba chấm
rồi **Gỡ cài đặt**. Cũng có thể chạy `uninstall.exe` trong thư mục cài. Trình gỡ viết bằng tiếng
Việt. Trước khi gỡ, trình gỡ dừng cơ sở dữ liệu của bản cài này. Nó chỉ dừng đúng cơ sở dữ liệu của
thư mục dữ liệu này, không đụng tới Python hay PostgreSQL khác trên máy.

- **Mặc định**, gỡ cài đặt xóa thư mục cài nhưng **giữ** thư mục dữ liệu
  `%LOCALAPPDATA%\org.coursework.agencycv`, kể cả dữ liệu ứng viên và CV. Cài lại sau đó, ứng dụng
  mở lại đúng dữ liệu cũ. Nếu bạn gỡ để thôi dùng hoặc trả máy, dữ liệu cá nhân của ứng viên vẫn
  còn trên máy.
- Trình gỡ có ô chọn **Xóa dữ liệu ứng dụng**. **Nếu chọn ô này, cả thư mục dữ liệu bị xóa vĩnh
  viễn**: cơ sở dữ liệu, CV, mô hình AI, runtime CUDA (nếu có đặt tay), bản sao trước nâng cấp.
  Không lấy lại được. Chữ trên ô là chữ mặc định của trình gỡ, không cảnh báo hậu quả này. Hãy đọc
  kỹ trước khi bấm.

---

## 3. Dữ liệu nằm ở đâu

Ứng dụng có hai nơi, không bao giờ trộn lẫn:

- **Thư mục cài** (mục 2): chương trình. Bị thay khi nâng cấp.
- **Thư mục dữ liệu**: `%LOCALAPPDATA%\org.coursework.agencycv\`. Mọi thứ thay đổi khi dùng đều
  nằm ở đây. Giữ lại qua nâng cấp và qua gỡ cài đặt thông thường.

Để mở thư mục dữ liệu, gõ `%LOCALAPPDATA%\org.coursework.agencycv` vào thanh địa chỉ của File
Explorer. Bộ cài và ứng dụng không có tùy chọn đổi nơi đặt thư mục này.

### Bên trong thư mục dữ liệu

| Thư mục hoặc tệp         | Chứa gì                                                                                                                                                                                                                                                              |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pg\`                    | Cụm cơ sở dữ liệu PostgreSQL riêng của bạn. "Cụm" là toàn bộ tệp của một máy chủ cơ sở dữ liệu. Mọi công ty, vị trí, ứng viên, điểm chấm và đề xuất AI nằm ở đây.                                                                                                    |
| `documents\`             | Tệp CV PDF đã tải lên.                                                                                                                                                                                                                                               |
| `models\`                | Hai tệp mô hình AI. Khi đang tải hay nhập, có thêm tệp tạm đuôi `.part` hoặc `.import`.                                                                                                                                                                              |
| `runtime-cuda\`          | Chỉ có nếu đã tự chép runtime CUDA cho card NVIDIA vào (mục 5). Bản Vulkan đã có sẵn trong thư mục cài.                                                                                                                                                              |
| `logs\`                  | Nhật ký (mục 9).                                                                                                                                                                                                                                                     |
| `config\api.json`        | Cấu hình của phần xử lý, ghi lại mỗi lần mở. Không chứa mật khẩu.                                                                                                                                                                                                    |
| `secrets\`               | Hai tệp `owner.secret` và `runtime.secret`: mật khẩu ngẫu nhiên của cơ sở dữ liệu, đã niêm phong bằng DPAPI (xem dưới).                                                                                                                                              |
| `backups\`               | `before-upgrade.dump` và `before-upgrade.json`. Chỉ có sau một lần nâng cấp. Bị xóa khi ứng dụng kiểm (lúc mở, mỗi phút khi đang mở, lúc đóng) và thấy bản sao đã đủ 7 ngày hoặc đã có một lần xóa ứng viên; không mở ứng dụng thì bản sao còn nằm trên đĩa (mục 6). |
| `tmp\`                   | Tệp tạm. `tmp\ai-inputs\local-ai\` chứa nhật ký các lần chạy mô hình AI.                                                                                                                                                                                             |
| `backup-history.json`    | Các thư mục sao lưu do màn **Sao lưu và khôi phục** tạo (đường dẫn, thời điểm, số sê-ri của ổ), để nhắc xóa bản cũ hơn 30 ngày (mục 8).                                                                                                                              |
| `state.json`             | Cổng mạng nội bộ của lần mở trước.                                                                                                                                                                                                                                   |
| `serve.lock`, `run.lock` | Tệp khóa, giữ cho chỉ một bản ứng dụng dùng thư mục này.                                                                                                                                                                                                             |
| `EBWebView\`             | Dữ liệu của WebView2.                                                                                                                                                                                                                                                |

Không sửa, xóa hay đổi tên gì trong thư mục này bằng tay. Ví dụ: mất thư mục `secrets\` thì cơ sở
dữ liệu không mở được nữa, và ứng dụng không tạo mật khẩu mới cho cụm cũ.

### Khóa theo tài khoản Windows

Thư mục dữ liệu có danh sách quyền truy cập (ACL) chỉ ghi tên tài khoản Windows đã cài. ACL là danh
sách Windows dùng để quyết định ai được mở một thư mục. Mỗi lần mở, ứng dụng kiểm tra lại danh sách
này và bỏ mọi tên khác, kể cả nhóm quản trị Windows (Administrators) và tài khoản hệ thống
(SYSTEM). Riêng thư mục `EBWebView\` giữ quyền riêng vì WebView2 cần. Lưu ý: quản trị viên của máy
vẫn có quyền tự cấp lại quyền vào thư mục này. Danh sách quyền chỉ ngăn người dùng Windows thường
khác, không ngăn quản trị viên của máy (xem dưới).

Mật khẩu của cơ sở dữ liệu được niêm phong bằng DPAPI. DPAPI (Data Protection API) là cơ chế của
Windows mã hóa dữ liệu bằng khóa gắn với tài khoản Windows và máy. Chỉ đúng tài khoản đó, trên đúng
máy đó, mở được.

Trong thực tế, điều này có nghĩa:

- Một tài khoản Windows khác trên cùng máy không đọc được dữ liệu.
- **Chép thư mục dữ liệu sang máy khác hay tài khoản khác thì không dùng được.** Ứng dụng báo
  "Không mở được khóa của dữ liệu. Thư mục dữ liệu có thể đã được chép từ máy hoặc tài khoản
  Windows khác."
- Thư mục CV (`documents\`) cũng chỉ dùng được ở đúng chỗ ban đầu, trên ổ đĩa gắn trong máy (ổ C:
  thông thường). Đừng chuyển thư mục dữ liệu sang ổ USB, ổ mạng hay ổ khác, và đừng dùng công cụ
  để "trỏ" thư mục sang chỗ khác. Ứng dụng sẽ từ chối mở.
- Nếu một quản trị viên Windows **đặt lại** mật khẩu Windows của tài khoản này (thay vì chính người
  dùng đổi mật khẩu), khóa DPAPI có thể mất và ứng dụng báo lỗi như trên. Lệnh `recover-secrets`
  tạo khóa mới mà không đụng tới dữ liệu ([mục 8](#8-sao-lưu-và-khôi-phục)).
- Lớp bảo vệ này không chống quản trị viên của máy, hay chương trình chạy dưới chính tài khoản đó.
  Dữ liệu trên đĩa không được mã hóa riêng.

Cơ sở dữ liệu và phần xử lý chỉ nhận kết nối từ chính máy này (địa chỉ 127.0.0.1). Máy khác trong
mạng không kết nối vào được.

---

## 4. Mô hình AI

AI của ứng dụng dùng hai tệp mô hình. Thiếu chúng, AI không chạy nhưng chấm tay vẫn dùng bình
thường. Hai tệp được ghim cố định: đúng kho, đúng phiên bản (revision), đúng tên, đúng số byte và
đúng mã SHA-256 trong tệp kê `{thư mục cài}\payload\app\contracts\model-manifest.json` (trong mã
nguồn: `contracts/model-manifest.json`).

| Vai trò | Tệp                      | Số byte       | Kho trên Hugging Face     | Revision                                   | Giấy phép                        |
| ------- | ------------------------ | ------------- | ------------------------- | ------------------------------------------ | -------------------------------- |
| AI 1    | `Qwen3.5-4B-Q4_K_M.gguf` | 2 740 937 888 | `unsloth/Qwen3.5-4B-GGUF` | `e87f176479d0855a907a41277aca2f8ee7a09523` | Apache-2.0                       |
| AI 2    | `d1-3B-Q8_0.gguf`        | 2 874 781 280 | `LiquidAI/d1-3B-GGUF`     | `bb1e436ea78eb96a3f1acb6da865f70c2fbeb563` | LFM Open License v1.0 (`lfm1.0`) |

AI 1 đọc CV, viết trích dẫn và giải thích; AI 1 không chấm điểm. AI 2 đọc các câu trích đã kiểm
và đề xuất mức cho từng tiêu chí. Mỗi lúc chỉ một mô hình được nạp.

### Mục "Mô hình AI" trong Cài đặt

Bấm **Cài đặt** ở cuối thanh bên trái. Kéo xuống khối **Mô hình AI** (khi đã cài đủ hai mô hình,
khối gập gọn thành **AI: đã cài**). Khối này chỉ hiện khi bạn đăng nhập bằng tài khoản **Quản trị
viên** trên bản đã cài; nhân viên tuyển dụng không thấy khối này. Các tùy chọn quét máy, kiểm tra
tệp và nhập từ thư mục nằm trong phần gập **Cách khác và chi tiết** của khối này.

Mỗi tệp có một dòng ghi vai trò (**AI đọc CV**, **AI đề xuất điểm**), dung lượng ("2,74 GB",
"2,87 GB"), trạng thái, giấy phép và kho gốc. Trạng thái là một trong:

- "Đã cài": tệp có đủ số byte;
- "Chưa cài";
- "Có trên máy, chưa đưa vào phần mềm": kết quả của lần quét máy, kèm đường dẫn tệp bên dưới;
- "Tải dở {n}%": lần tải trước dừng giữa chừng, phần đã tải còn giữ;
- "Tệp hỏng, cần tải hoặc nhập lại": một lần **Kiểm tra tệp** từ lúc mở ứng dụng thấy mã SHA-256
  không khớp.

Trạng thái thường ngày chỉ so số byte, nên "Đã cài" không bảo đảm tệp nguyên vẹn. Trạng thái "Tệp
hỏng, cần tải hoặc nhập lại" chỉ giữ tới khi đóng ứng dụng; mở lại, tệp hỏng mà đủ số byte lại hiện
"Đã cài". Khi đã thấy tệp hỏng, hãy tải hoặc nhập lại ngay. Mở lại ứng dụng thì bấm **Kiểm tra tệp**
lần nữa để biết tệp còn hỏng không; nếu AI báo lỗi về tệp mô hình, cũng bấm **Kiểm tra tệp** (xem
dưới).

Mỗi lúc chỉ chạy một việc tải hoặc nhập. Việc đó vẫn chạy khi bạn rời màn Cài đặt; quay lại sẽ
thấy tiến độ và nút **Dừng**.

### Cách 1: tải trong ứng dụng

Cần mạng Internet.

1. Bấm **Tải AI về**. Nút ghi kèm dung lượng còn phải tải, ví dụ **Tải AI về (5,62 GB)**.
2. Màn hình hiện "Đang chuẩn bị tải hoặc nhập mô hình…", rồi tên tệp và phần trăm.
3. Xong, màn hình hiện "Đã xong, AI sẵn sàng sau vài giây."

Cách ứng dụng tải:

- Trước khi tải, ứng dụng kiểm tra ổ còn đủ chỗ: phần còn phải tải cộng 512 MiB. Tải mới từ đầu
  cần khoảng 6,2 GB trống.
- Chỉ tải qua HTTPS từ `huggingface.co`, theo địa chỉ `https://huggingface.co/{kho}/resolve/{revision}/{tệp}`.
  Chỉ đi theo chuyển hướng tới `huggingface.co`, `hf.co` và các máy chủ con của chúng. Không gửi
  tài khoản hay token nào.
- Tệp tải về được ghi dưới tên tạm `.part`, kiểm SHA-256 toàn tệp, khớp thì mới đổi sang tên thật.
  Không khớp thì bỏ tệp.
- Bấm **Dừng** hoặc mất mạng giữa chừng: phần đã tải được giữ. Bấm **Tải AI về** lần sau để tải
  tiếp từ chỗ đã dừng.
- Tệp đã có và nguyên vẹn thì không tải lại. Vì vậy trước khi tải, ứng dụng kiểm mã từng tệp đang
  có; lúc này màn hình hiện "Đang kiểm tra {tệp}…" và phần trăm ở dòng dưới.

### Cách 2: quét máy tìm mô hình hoặc nhập từ USB

Dùng cách này khi máy không có mạng, khi Hugging Face không cho tải, hoặc khi máy đã có sẵn tệp
mô hình (ví dụ đã tải bằng LM Studio hay chép sẵn trên USB).

1. Nếu nhập từ USB, cắm USB đã chuẩn bị (xem phần sau).
2. Mở **Cách khác và chi tiết**, rồi bấm **Quét máy tìm mô hình** (bấm **Dừng quét** nếu muốn
   dừng). Ứng dụng chỉ đọc tên và kích thước tệp (không mở nội dung tệp) để tìm các mô hình còn
   thiếu trong gói `CV-Manager-models` ở gốc các ổ, trong thư mục người dùng và trên các ổ đĩa cố
   định hay ổ rời của máy.
   - Tìm thấy: trạng thái mô hình đổi thành "Có trên máy, chưa đưa vào phần mềm" kèm đường dẫn tệp.
     Bấm **Dùng bản có trên máy** để chép vào phần mềm.
   - Không thấy, hoặc muốn nhập trực tiếp từ một thư mục: bấm **Chọn thư mục…** hoặc gõ đường dẫn
     thư mục chứa đủ hai tệp vào ô **Nhập từ thư mục**, ví dụ `E:\CV-Manager-models`, rồi bấm
     **Nhập**.
3. Ứng dụng chép từng tệp vào `models\` dưới tên tạm `.import`, kiểm SHA-256, khớp thì mới đổi
   sang tên thật. Khi đã có đủ hai mô hình thì hiện "Đã xong, AI sẵn sàng sau vài giây." Nếu mới có
   một mô hình thì hiện "Đã thêm, còn thiếu 1 mô hình: bấm “Tải AI về” hoặc nhập từ thư mục."; hãy
   tải hoặc nhập nốt.

Lưu ý khi nhập:

- Ổ đích phải còn trống bằng cỡ các tệp cần chép cộng 512 MiB. Nếu thiếu chỗ chỉ vì một lần tải
  dở của chính các tệp đó, ứng dụng bỏ phần tải dở để lấy chỗ.
- Ứng dụng không đi theo liên kết thư mục (symbolic link, junction). Ổ mạng đã gán chữ cái thì
  được.

### Chuẩn bị USB trên một máy có mô hình

1. Mở ổ USB trong File Explorer. Ngay ở ngoài cùng (không vào thư mục con nào), tạo thư mục tên
   đúng `CV-Manager-models`.
2. Chép vào đó hai tệp, giữ nguyên tên: `Qwen3.5-4B-Q4_K_M.gguf` và `d1-3B-Q8_0.gguf`. Lấy tệp từ
   một trong hai nguồn:
   - một máy đã cài CV Manager và đã tải mô hình: tệp nằm trong
     `%LOCALAPPDATA%\org.coursework.agencycv\models\`. Thư mục này chỉ mở được bằng tài khoản
     Windows đã cài ứng dụng trên máy đó;
   - tải tay từ Hugging Face đúng địa chỉ
     `https://huggingface.co/unsloth/Qwen3.5-4B-GGUF/resolve/e87f176479d0855a907a41277aca2f8ee7a09523/Qwen3.5-4B-Q4_K_M.gguf`
     và
     `https://huggingface.co/LiquidAI/d1-3B-GGUF/resolve/bb1e436ea78eb96a3f1acb6da865f70c2fbeb563/d1-3B-Q8_0.gguf`.
     Tệp của revision khác sẽ bị từ chối khi nhập (sai kích thước hoặc sai mã).
3. Chờ chép xong hẳn rồi mới rút USB. Tệp chép dở sẽ bị báo sai kích thước.

Không cần tệp nào khác trong thư mục. Máy nhận tự kiểm SHA-256 của từng tệp khi nhập.

### Kiểm tra tệp

Bấm **Kiểm tra tệp** để tính lại mã SHA-256 của cả hai tệp. Việc này mất một đến vài phút, màn hình
hiện "Đang kiểm tra mã của từng tệp, có thể mất một đến vài phút…". Kết quả là một trong:

- "Các tệp mô hình nguyên vẹn, khớp mã kiểm tra."
- "Có {n} tệp hỏng, bấm “Tải AI về” hoặc nhập lại từ USB."
- "Còn thiếu tệp mô hình."

Ngoài nút này, ứng dụng tự kiểm SHA-256 của mô hình và chương trình chạy mô hình trước mỗi lần
khởi động mô hình.

### Thông báo của mục Mô hình AI

- "Ổ đĩa không đủ chỗ cho mô hình. Hãy giải phóng thêm dung lượng rồi thử lại." — mở File
  Explorer, chọn **This PC** (Máy tính này) và xem ổ chứa thư mục dữ liệu (thường là ổ C:) còn
  trống bao nhiêu. Tải mới từ đầu cần khoảng 6,2 GB trống. Xóa bớt tệp không cần trên ổ đó (không
  xóa gì trong thư mục dữ liệu của ứng dụng), rồi bấm lại.
- "Không ghi được tệp mô hình vào thư mục dữ liệu. Kiểm tra ổ đĩa rồi thử lại." — kiểm tra ổ chứa
  thư mục dữ liệu (thường là ổ C:) rồi bấm lại.
- "Hugging Face không cho tải tệp này. Nhập gói mô hình từ USB." — dùng cách 2.
- "Mất kết nối khi tải. Bấm “Tải AI về” để tải tiếp từ chỗ đã dừng." — kiểm tra mạng rồi bấm lại.
- "Tệp nhận được không khớp mã kiểm tra nên đã bị bỏ. Hãy thử lại." — thử lại. Khi nhập từ USB,
  chép lại tệp vào USB.
- "Máy chủ chuyển hướng ngoài Hugging Face nên đã dừng tải. Kiểm tra mạng rồi thử lại." — mạng của
  đơn vị có thể đang chuyển hướng. Dùng cách 2.
- "Thư mục này chưa có đủ hai tệp mô hình đúng tên." — kiểm tra đường dẫn và tên tệp.
- "Tệp mô hình sai kích thước, có thể chưa chép xong. Hãy chép lại." — chép lại tệp.
- "Không đọc được tệp nguồn do ổ USB bị rút, ổ lỗi hoặc tệp đang mở. Kiểm tra rồi thử lại." — cắm
  lại USB, đóng chương trình đang mở tệp rồi nhập lại. Phần chép dở đã được bỏ.
- "Tệp mô hình đang bị chương trình khác giữ nên chưa kiểm tra hay thay được. Thử lại sau." — chờ
  AI hoặc chương trình khác dùng xong tệp rồi thử lại.
- "Không thấy mô hình nào trên các ổ đĩa của máy." — tải về, hoặc gõ đường dẫn vào ô **Nhập từ thư
  mục**. Lần quét không xem ổ mạng, tệp đang tải dở và tệp chỉ có trên đám mây.
- "Tệp tìm thấy không khớp mã kiểm tra nên không dùng được. Hãy tải về." — tệp trên máy không phải
  đúng phiên bản ứng dụng cần. Nếu lần quét tìm thấy cả hai mô hình thì mô hình đúng vẫn được giữ.
- "Tệp tìm thấy đã bị chuyển chỗ, xóa hoặc thay đổi. Hãy quét lại hoặc tải về." — cắm lại USB nếu đã
  rút, rồi quét lại.
- "Đang có một lần tải hoặc nhập khác chạy." — chờ việc đang chạy xong.
- "Đã dừng. Phần đã tải được giữ lại để lần sau tải tiếp." — bạn đã bấm **Dừng**.
- "Không hoàn tất được (mã {mã})." — lỗi khác. Ghi lại mã và xem [mục 9](#9-nhật-ký-và-khi-gặp-sự-cố).

### Giấy phép của mô hình

Dự án không phân phối hai tệp mô hình. Bạn tải chúng từ kho gốc trên Hugging Face, theo giấy phép
của từng kho: Qwen3.5-4B theo Apache-2.0, LiquidAI d1-3B theo LFM Open License v1.0. Hãy đọc giấy
phép LFM Open License v1.0 trước khi dùng vào mục đích thương mại.

---

## 5. Chạy AI bằng GPU

> **Bạn không cần làm gì thêm.** Bộ cài đã mang sẵn bản chạy AI bằng card đồ họa qua Vulkan
> (`{thư mục cài}\payload\llama-vulkan\`) cùng bản chạy bằng bộ xử lý (`llama-cpu\`). Máy có card
> đồ họa phù hợp (NVIDIA, AMD, Intel rời hoặc đồ họa tích hợp qua phép thử) thì ứng dụng tự dùng
> card để chạy nhanh hơn; máy không có card phù hợp thì tự chạy bằng bộ xử lý. Phần đặt tay bên
> dưới chỉ cần nếu máy có card NVIDIA và bạn muốn dùng thêm bản CUDA. VRAM là bộ nhớ riêng của card
> đồ họa.

### Ứng dụng chọn CPU hay GPU thế nào

Bản cài đặt sẵn chế độ tự chọn. Khi cần chạy một lô AI, ứng dụng thử lần lượt CUDA (nếu có đặt tay
cho card NVIDIA), rồi Vulkan (có sẵn trong bộ cài), cuối cùng là CPU. Một card chỉ được dùng khi đủ
các điều kiện sau:

1. Thư mục runtime của loại đó (`%LOCALAPPDATA%\org.coursework.agencycv\runtime-cuda\` cho CUDA,
   hoặc `{thư mục cài}\payload\llama-vulkan\` cho Vulkan) có đủ tệp khớp số byte và SHA-256 đã ghim
   trong tệp kê `model-manifest-cuda.json` hoặc `model-manifest-vulkan.json` ở
   `{thư mục cài}\payload\app\contracts\`. Thư mục `runtime-vulkan\` từng đặt tay trong thư mục dữ
   liệu ở phiên bản trước không còn được dùng và có thể xóa.
2. Card còn VRAM trống ít nhất bằng cỡ tệp AI 2 cộng 1 GiB (và vẫn được kiểm lại đúng cả mã lẫn tên
   card trước mỗi lần nạp mô hình).
3. Card qua một phép thử: chạy AI 2 với một câu hỏi cố định ba lần (thời gian nạp tối đa 60 giây
   tính từ sau khi kiểm mã tệp, cả ba câu trả lời cộng lại tối đa 60 giây). Hai lần trả lời cuối
   phải giống hệt nhau, lần cuối xong trong 2 giây và khớp gần như tuyệt đối với đáp án đã đo trước.

Trong các card qua phép thử, ứng dụng chọn card trả lời nhanh nhất. Không card nào qua thì dùng
CPU. Khi card gặp lỗi:

- Card lỗi thường (dừng bất thường, thiếu VRAM, vượt giới hạn 5 GiB RAM): bỏ qua riêng card đó
  trong 10 phút rồi mới thử lại; các card khác (nếu có) sẽ được chọn từ lô sau.
- Card quá giờ (lúc dò card, lúc khởi động mô hình hay lúc trả lời), hoặc cả lô trên card không tạo
  được đề xuất nào: lần đầu bỏ qua riêng card đó trong 10 phút; lần thứ hai từ lúc mở ứng dụng thì
  bỏ qua cho tới khi đóng và mở lại ứng dụng. Trong chính lô vừa quá giờ, ứng dụng không khởi động
  thêm mô hình nào trên card đó nữa.
- Khi card không khởi động được hoặc một CV bị lỗi trên card ở chế độ tự chọn, ứng dụng tự chạy lại
  các CV lỗi đó một lần bằng CPU với hạn thời gian mới; các CV đã xong trên card giữ nguyên kết
  quả. Riêng kiểm tra công bằng sẽ chạy lại cả bản gốc lẫn bản sinh đôi bằng CPU để hai bản được
  chấm trên cùng một thiết bị.

Trợ lý soạn bộ tiêu chí luôn chạy bằng CPU.

Kết quả trên GPU có thể khác CPU chút ít. Đo trên 24 CV phát triển với một laptop RTX 4060: 130/142
tiêu chí (91,5%) cho cùng mức; thời gian trung bình mỗi CV khoảng 307 giây trên CPU và 70 giây trên
CUDA. Bản Vulkan của bộ cài, đo sau đó ở chế độ theo lô trên cùng máy: 137/148 tiêu chí (92,6%) cùng
mức; khoảng 45 giây mỗi CV so với 233 giây trên CPU. Cả lô 5 CV trong ứng dụng xong sau gần 3 phút
trên card và hơn 11 phút trên CPU.

### Đặt thêm bản CUDA cho card NVIDIA (tùy chọn)

Bộ cài đã kèm sẵn Vulkan và **chưa có nút cài CUDA trong ứng dụng**. Nếu máy có card NVIDIA đời mới
(từ dòng RTX 20xx trở lên; các dòng GTX 9xx/10xx không chạy được CUDA của bản này nhưng có thể chạy
Vulkan) và muốn dùng CUDA, đặt tay thư mục runtime vào:

- `%LOCALAPPDATA%\org.coursework.agencycv\runtime-cuda\`

Thư mục phải chứa **đúng** các tệp mà `model-manifest-cuda.json` ghim, lấy từ hai gói chính thức
của llama.cpp bản b11681: `llama-b11681-bin-win-cuda-13.4-x64.zip` và
`cudart-llama-bin-win-cuda-13.4-x64.zip`. Nếu máy chưa cài sẵn Microsoft Visual C++ Redistributable,
cần **chép thêm ba tệp DLL của Microsoft** (`msvcp140.dll`, `vcruntime140.dll` và
`vcruntime140_1.dll`) từ `{thư mục cài}\payload\llama-cpu\` vào `runtime-cuda\`, vì chương trình AI
chỉ tìm thư viện trong chính thư mục runtime của nó. Thiếu tệp, sai mã, hay có thêm một tệp
`ggml*.dll` không nằm trong tệp kê thì ứng dụng bỏ qua CUDA và dùng Vulkan hoặc CPU.

Việc dựng thư mục `runtime-cuda\` hiện cần người có mã nguồn dự án: lệnh
`uv run python -m scripts.gpu_backend install cuda --zip {gói llama} --zip {gói cudart} --runtime-root {thư mục runtime-cuda}`
kiểm SHA-256 của gói tải về và chỉ chép các tệp cần. Sau đó chép thêm ba tệp Microsoft DLL nói trên
nếu máy chưa có, đặt thư mục vào thư mục dữ liệu, đóng rồi mở lại ứng dụng. Ứng dụng tự đặt lại
quyền của thư mục đó cho riêng tài khoản này.

Máy cũng cần driver của card đồ họa. Tài liệu dự án chưa ghi phiên bản driver tối thiểu cho Vulkan
hay CUDA.

Các DLL CUDA của NVIDIA không do dự án phân phối. Người dùng tự lấy từ nguồn chính thức và theo
điều khoản của NVIDIA.

### Biết AI đang chạy bằng gì

Mở **Cài đặt** → **Mô hình AI** (hoặc xem ngay ở màn **Thêm AI đề xuất điểm** lần đầu). Ngay phía
trên mục **Cách khác và chi tiết** có một câu cho biết:

- trước khi máy chấm CV lần nào: "AI tự dùng card đồ họa nếu có, không thì chạy bằng bộ xử lý."
- sau một lần chấm CV bằng card đồ họa: "Lần chấm CV gần nhất, AI chạy bằng card đồ họa {tên
  card}."
- sau một lần chấm CV bằng bộ xử lý: "Lần chấm CV gần nhất, AI chạy bằng bộ xử lý nên chậm hơn."

Thông tin này được lưu trong tệp `device.json` nằm cạnh nhật ký mô hình ở
`%LOCALAPPDATA%\org.coursework.agencycv\tmp\ai-inputs\local-ai\`. Nếu cần xem nhật ký kỹ thuật của
từng lần chạy mô hình, xem các tệp trong cùng thư mục đó:

- `ai1.log`, `ai2.log`: lần chạy bằng CPU;
- `ai1-cuda.log`, `ai2-cuda.log`: lần chạy bằng CUDA;
- `ai1-vulkan.log`, `ai2-vulkan.log`: lần chạy bằng Vulkan.

Mỗi tệp bị ghi đè ở lần chạy sau trên cùng thiết bị. Lưu ý: `ai2-cuda.log` và `ai2-vulkan.log` cũng
được ghi bởi phép thử card (điều kiện 3 ở trên), kể cả khi card bị loại và lô chạy bằng CPU. Vì vậy
có tệp `ai2-{gpu}.log`, hay tệp đó mới sửa, không chứng tỏ lô đã chạy trên card đó. Hãy dựa vào câu
hiện trong **Cài đặt** → **Mô hình AI**, hoặc so giờ sửa của bộ tệp `ai1*.log`: tệp mới nhất cho
biết thiết bị vừa dùng. Mỗi đề xuất AI cũng lưu bản chạy (ví dụ `b11681`, `b11681-vulkan`,
`b11681-cuda`) trong cơ sở dữ liệu.

---

## 6. Nâng cấp lên phiên bản mới

> **Trước mỗi lần nâng cấp, hãy sao lưu** (trong Cài đặt hoặc bằng lệnh `backup`) ra một ổ khác
> ([mục 8](#8-sao-lưu-và-khôi-phục)). Bản sao tự động trước nâng cấp không thay được việc này: nó
> chỉ chứa cơ sở dữ liệu (không có CV) và tự xóa sau 7 ngày hoặc sau một lần xóa ứng viên. Sau khi
> bản mới đã chuyển cơ sở dữ liệu, bản cũ không mở được nữa. Chỉ nâng cấp khi người phụ trách dự án
> yêu cầu, và kiểm tra ổ chứa thư mục dữ liệu còn trống ít nhất bằng cỡ thư mục `pg\` cộng 64 MiB.

### Cập nhật trong ứng dụng

Từ bản 0.1.1, ứng dụng tự báo khi có phiên bản mới và cài giúp bạn (cách bấm:
[Hướng dẫn sử dụng, mục 18](HUONG_DAN_SU_DUNG.md#18-cài-đặt)).

- Mỗi lần mở ứng dụng, sau khi đăng nhập, ứng dụng đọc một tệp nhỏ (`latest.json`) ở trang Releases
  của dự án trên GitHub. GitHub thấy địa chỉ mạng của máy như khi mở một trang web; ứng dụng không
  gửi dữ liệu nào khác. Tắt được ở **Cài đặt** → **Cập nhật phần mềm**; lựa chọn này áp dụng cho cả
  bản cài và nằm trong `updates.json` của thư mục dữ liệu.
- Ứng dụng chỉ tải và cài khi người dùng bấm. Bộ cài tải về phải khớp chữ ký của dự án, và số phiên
  bản nằm trong phần được ký; không khớp thì bị bỏ. Đây là chữ ký riêng cho việc cập nhật, không
  phải chữ ký số của Windows, nên khi tự tải bộ cài thì SmartScreen vẫn cảnh báo (mục 2).
- Khi cài, ứng dụng dừng AI, API và cơ sở dữ liệu theo thứ tự rồi mới chạy bộ cài, và mở lại khi
  xong. Bản cập nhật vào đúng thư mục cài cũ.
- Máy không có mạng, hoặc bản 0.1.0 (chưa có chức năng này), thì nâng cấp bằng bộ cài như dưới đây.

### Nâng cấp bằng bộ cài

1. Nhận bộ cài mới và so mã SHA-256 như ở [mục 2](#2-cài-đặt).
2. Đóng cửa sổ ứng dụng và chờ khoảng một phút để ứng dụng tắt hẳn.
3. Chạy bộ cài mới. Nếu bộ cài hỏi về bản đang có trên máy, chọn **Không gỡ cài đặt**. Nếu lỡ mở
   trình gỡ, **không** chọn ô **Xóa dữ liệu ứng dụng**: ô đó xóa vĩnh viễn toàn bộ dữ liệu
   ([mục 2](#2-cài-đặt)). Trang chọn thư mục phải là thư mục cài cũ; giữ nguyên hoặc chọn
   lại đúng thư mục đó, rồi bấm nút cài đặt. Nếu ứng dụng vẫn đang chạy, bộ cài báo và yêu
   cầu đóng; làm theo rồi cài tiếp. Trước khi chép tệp, bộ cài dừng cơ sở dữ liệu của
   bản cài này, rồi xóa cả thư mục `payload\` cũ để không sót tệp nào của bản trước.
4. Mở ứng dụng. Lần mở đầu sau nâng cấp, ứng dụng tự chuyển cơ sở dữ liệu sang cấu trúc mới
   (migration). Thư mục dữ liệu được giữ nguyên.

Quy trình phát hành thử cả hai cách trên một máy ảo Windows của GitHub: cài từng bản đã phát
hành (0.1.0, rồi 0.1.1, rồi 0.1.2), nhập một công ty, một vị trí có bộ tiêu chí, hai ứng viên và
CV (dữ liệu tổng hợp), nâng cấp, rồi so lại các bản ghi và từng tệp CV trước và sau.

### Bản sao trước nâng cấp

Ngay trước khi đổi cấu trúc cơ sở dữ liệu, ứng dụng chép toàn bộ cơ sở dữ liệu ra
`backups\before-upgrade.dump` trong thư mục dữ liệu, kèm `before-upgrade.json` ghi phiên bản cấu
trúc trước và sau, thời điểm, số byte và mã SHA-256. Bản sao được ghi dưới tên tạm và được kiểm đọc
được rồi mới đổi sang tên thật.

- **Chỉ có khi cần**: cơ sở dữ liệu mới tạo, hoặc đã đúng phiên bản, thì không chép.
- **Chỉ chứa cơ sở dữ liệu**, không chứa tệp CV trong `documents\`.
- **Chỉ giữ một bản**: lần nâng cấp sau thay bản trước.
- **Tự xóa** khi đủ 7 ngày, hoặc khi có một lần xóa ứng viên sau lúc tạo bản sao (để không còn tệp
  nào làm sống lại người đã bị xóa). Ứng dụng kiểm việc này mỗi lần mở, mỗi phút khi đang mở, và
  lúc đóng. Khi ứng dụng không mở, không có gì xóa bản sao: nếu không mở ứng dụng trong 30 ngày,
  bản sao chứa dữ liệu cá nhân vẫn nằm trên đĩa suốt 30 ngày đó.
- Bản sao chứa dữ liệu cá nhân và không được mã hóa riêng. Thư mục `backups\` chỉ tài khoản Windows
  này mở được.
- Bản sao chỉ dùng để khôi phục tại chỗ, trên đúng máy này, bằng lệnh `restore --pre-upgrade`
  sau khi đã cài lại phiên bản cũ ([mục 8](#8-sao-lưu-và-khôi-phục)).

### Kiểm tra chỗ trống và khi nâng cấp thất bại

Trước khi chép, ứng dụng kiểm ổ đĩa còn trống ít nhất bằng cỡ cơ sở dữ liệu cộng 64 MiB.

- Thiếu chỗ: "Ổ đĩa không đủ chỗ để sao lưu dữ liệu trước khi nâng cấp. Hãy giải phóng thêm dung
  lượng rồi mở lại ứng dụng. Dữ liệu chưa bị thay đổi."
- Chép hỏng: "Không sao lưu được dữ liệu trước khi nâng cấp nên ứng dụng chưa nâng cấp. Dữ liệu
  chưa bị thay đổi; hãy mở lại ứng dụng, hoặc cài lại phiên bản trước để dùng tiếp."

Trong cả hai trường hợp, ứng dụng **không** đổi cấu trúc cơ sở dữ liệu. Dữ liệu còn nguyên như bản
cũ để lại. Bạn giải phóng chỗ rồi mở lại, hoặc cài lại bản cũ để dùng tiếp.

Việc chuyển cơ sở dữ liệu sang cấu trúc mới (migration) được làm trọn một lần: hoặc xong hết, hoặc
không thay đổi gì. Nếu lỗi, dữ liệu vẫn như bản cũ để lại, và ứng dụng báo "Không khởi động được
các dịch vụ của ứng dụng." kèm mã `DATABASE_MIGRATION_FAILED`. Khi đó, gửi mã lỗi và các tệp trong
thư mục nhật ký ([mục 9](#9-nhật-ký-và-khi-gặp-sự-cố)) cho người phụ trách dự án. Cài lại bản cũ thì
dùng tiếp được.

### Không quay về bản cũ sau khi đã nâng cấp

Khi bản mới đã chuyển cơ sở dữ liệu xong, bản cũ không mở được dữ liệu đó nữa. Cài lại bản cũ lên
thì ứng dụng báo "Dữ liệu đã được một phiên bản mới hơn của ứng dụng ghi. Hãy cài lại phiên bản mới
đó." và không đụng vào dữ liệu.

Muốn quay về bản cũ thật sự thì có hai cách, cả hai đều làm mất những gì đã làm sau lần nâng cấp:

- Khôi phục bản sao lưu bạn đã làm trước khi nâng cấp (mục 8), bằng chính bản cũ đã cài lại.
- Dùng bản sao tự động trước nâng cấp: lệnh `restore --pre-upgrade` (mục 8), gõ bằng chính bản
  cũ đã cài lại. Bản cũ phải là bản đã có lệnh `restore`. Bản cài ra đời trước khi có lệnh này
  báo `invalid choice: 'restore'`; khi đó không có cách quay về bằng bản sao này: hãy cài lại
  phiên bản mới, dữ liệu vẫn còn nguyên.

---

## 7. Xóa dữ liệu theo yêu cầu

Khi một ứng viên yêu cầu xóa dữ liệu, hoặc hồ sơ đã hết hạn đồng ý, quản trị viên xóa vĩnh viễn
dữ liệu của ứng viên đó trong ứng dụng. Ứng dụng không tự xóa.

### Ở đâu trong ứng dụng

- Nút **Xóa vĩnh viễn dữ liệu** trên hồ sơ ứng viên,
- nút **Xóa** ở từng dòng (hoặc đánh dấu nhiều dòng rồi bấm **Xóa {n} ứng viên**) trong danh sách
  **Ứng viên**, hoặc
- nút **Xóa vĩnh viễn…** trong danh sách **Hồ sơ hết hạn đồng ý** ở cuối màn **Ứng viên**.

Chỉ quản trị viên thấy các nút này. Với chính sách xóa mặc định do ứng dụng tạo, việc xóa luôn
được cho phép, nên bình thường nút luôn hiện. Nếu một dòng ghi "Chính sách xóa của hồ sơ không cho
phép xóa", hồ sơ đó gắn với một chính sách không cho xóa. Phiên bản này không đổi được chính sách
đã gắn; ghi lại số hồ sơ và báo người phụ trách dự án. Các bước chi tiết
ở [Hướng dẫn sử dụng, mục 17](HUONG_DAN_SU_DUNG.md#17-xóa-dữ-liệu-theo-yêu-cầu-và-hồ-sơ-hết-hạn-đồng-ý).
Tóm tắt: hộp thoại **Xóa vĩnh viễn dữ liệu ứng viên** (hoặc **Xóa vĩnh viễn {n} ứng viên**) mở ra,
gõ `XÓA` (`XOÁ` hoặc `XOA` cũng được) vào ô **Nhập XÓA để xác nhận**, rồi bấm **Xóa vĩnh viễn** (hoặc **Xóa {n}
ứng viên**).

### Bị xóa những gì

Hộp thoại ghi: "Xóa vĩnh viễn liên hệ, CV, ứng tuyển và điểm chấm. Không thể hoàn tác, tệp CSV đã
xuất không bị xóa." (bao gồm thông tin liên hệ, nguồn và đồng ý, mọi hồ sơ ứng tuyển, tệp CV, thông
tin trong CV, phiếu chấm, đề xuất AI, kết quả sàng lọc và kiểm tra công bằng).

- Các dòng dữ liệu của ứng viên trong cơ sở dữ liệu bị xóa ngay, cùng một lần, không có chuyện xóa
  dở.
- Tệp CV PDF trong `documents\` bị xóa khỏi đĩa.
- Nếu có tệp chưa xóa được, ứng dụng báo rằng một số tệp CV trên máy chưa xóa xong và sẽ xóa tiếp
  khi mở màn **Ứng viên**. Hãy mở lại danh sách **Hồ sơ hết hạn đồng ý** cho tới khi dòng "Còn {n}
  lần xóa chưa xóa xong tệp CV; ứng dụng sẽ tự xóa tiếp." biến mất.
- Khi xóa ứng viên, công ty, vị trí, JD và bộ tiêu chí không bị xóa. Riêng thao tác **Xóa vĩnh viễn
  công ty** ở mục **Công ty** (chỉ quản trị viên) sẽ xóa công ty cùng mọi vị trí, JD, bộ tiêu chí,
  hồ sơ ứng tuyển, điểm chấm, đề xuất AI và lượt sàng lọc bên trong, và cho tùy chọn xóa luôn các
  ứng viên chỉ ứng tuyển vào công ty đó (xem
  [Hướng dẫn sử dụng, mục 6](HUONG_DAN_SU_DUNG.md#6-công-ty)).
- Ứng dụng giữ một bản ghi rằng đã có một lần xóa, không kèm dữ liệu của người đó.

### Không bị xóa

- Tệp CSV đã xuất ra máy. Bạn phải tự xóa chúng.
- Bản in hay tệp PDF mà nhân viên đã tự lưu từ hộp thoại in.

Thiết kế cơ sở dữ liệu ghi rõ: xóa trong cơ sở dữ liệu không tự xóa các dấu vết còn trên đĩa hay
trong bản sao lưu. Riêng bản sao trước nâng cấp thì được xử lý tự động, xem dưới.

### Bản sao trước nâng cấp sau một lần xóa

Nếu thư mục dữ liệu đang có `backups\before-upgrade.dump`, bản sao đó bị xóa sau một lần xóa ứng
viên: trong vòng khoảng một phút nếu ứng dụng đang mở, chậm nhất là lúc đóng ứng dụng hoặc lần mở
sau. Nếu lúc mở ứng dụng mà không xóa được bản sao (ví dụ một chương trình khác đang mở tệp),
ứng dụng không mở và báo
"Không xóa được bản sao lưu cũ trong thư mục dữ liệu (thư mục backups). Hãy đóng chương trình đang
mở tệp đó rồi mở lại ứng dụng."

### Việc quản trị viên nên làm đều đặn

- **Mỗi tuần**: đăng nhập bằng tài khoản quản trị viên, mở màn **Ứng viên**, xem danh sách **Hồ sơ
  hết hạn đồng ý** và xóa các hồ sơ không còn được phép giữ. Đồng ý của ứng viên chỉ có hạn tối đa
  7 ngày, nên danh sách này đầy lên nhanh.
- **Ít nhất mỗi tháng**: đăng nhập bằng tài khoản quản trị viên. Chính sách riêng tư mặc định có
  hiệu lực một năm và chỉ tự gia hạn khi một quản trị viên bắt đầu phiên trong 30 ngày cuối. Nếu
  không, chính sách hết hiệu lực và nhân viên không thêm được ứng viên. Muốn chắc chắn, mở **Cài
  đặt** và bấm **Tạo hoặc gia hạn chính sách**.
- **Mỗi tháng**: xem ổ chứa thư mục dữ liệu (thường là ổ C:) còn trống bao nhiêu (mục 1). Khi ổ
  gần đầy, ứng dụng từ chối nhận CV mới.

---

## 8. Sao lưu và khôi phục

Quản trị viên sao lưu và khôi phục ngay trong ứng dụng: **Cài đặt** → **Sao lưu và khôi phục**
([Hướng dẫn sử dụng mục 18](HUONG_DAN_SU_DUNG.md#18-cài-đặt)). Màn hình đó chạy đúng các lệnh dưới
đây: sao lưu chạy trong lúc ứng dụng mở; khôi phục được ghi thành yêu cầu, ứng dụng đóng, và lần mở
sau ứng dụng khôi phục trước khi mở dữ liệu. Các lệnh gõ trong PowerShell vẫn dùng được, và là cách
duy nhất cho ba việc: **khôi phục khi cơ sở dữ liệu hỏng hẳn**, **khôi phục bản sao trước nâng
cấp** và **recover-secrets**. Ba lệnh:

- **backup**: chép cơ sở dữ liệu, tệp CV và nhật ký xóa ra một thư mục bạn chọn;
- **restore**: đưa dữ liệu về đúng như lúc sao lưu, trên chính máy này;
- **recover-secrets**: đặt lại khóa của dữ liệu khi khóa bị mất hay hỏng (mục 3).

> **Bản sao lưu KHÔNG được mã hóa.** Nó chứa dữ liệu cá nhân thật: hồ sơ, CV, tài khoản, và mã
> băm mật khẩu (argon2) của mọi tài khoản ứng dụng. Ai có thư mục sao lưu là đọc được dữ liệu và có
> thể thử đoán mật khẩu, nên mật khẩu yếu dễ lộ. Cất nó ở nơi chỉ người có trách nhiệm mở được, và
> tự xóa khi không còn cần.

### Chuẩn bị PowerShell

Mở PowerShell (gõ "PowerShell" vào ô tìm kiếm của Start). Không cần chạy với quyền quản trị. Dán
hai dòng sau rồi nhấn Enter. Nếu khi cài bạn đã đổi thư mục cài (mục 2), sửa dòng đầu cho khớp.

```powershell
$cai = "$env:LOCALAPPDATA\Quản lý hồ sơ tuyển dụng\payload"
$dulieu = "$env:LOCALAPPDATA\org.coursework.agencycv"
```

Hai dòng này chỉ đặt tên tắt cho thư mục cài và thư mục dữ liệu trong cửa sổ PowerShell đang mở.
Đóng cửa sổ thì phải dán lại.

Mỗi lệnh in vài dòng tiến độ, rồi một dòng kết quả. Nếu lệnh không làm được, nó in một mã lỗi
(ví dụ `BACKUP_NO_ROOM`); bảng mã ở cuối mục này nói mỗi mã nghĩa là gì và dữ liệu có bị đổi không.

### Sao lưu

1. Chọn nơi cất: tốt nhất là **ổ đĩa khác** với ổ chứa dữ liệu, ví dụ ổ USB hay ổ ngoài. Tạo sẵn
   một thư mục ở đó, ví dụ `E:\Sao lưu CV Manager`. Không chọn thư mục nằm trong thư mục dữ liệu
   hay thư mục cài.
2. Gõ lệnh (thay đường dẫn sau `--to` bằng thư mục của bạn):

   ```powershell
   & "$cai\python\python.exe" -I -m cv_api.standalone backup --payload $cai --data $dulieu --to "E:\Sao lưu CV Manager"
   ```

3. Chờ tới dòng kết quả. Dòng đó có `"folder"`: thư mục sao lưu vừa tạo, tên dạng
   `cv-backup-20261209-153012` (ngày và giờ lúc sao lưu). Dòng kết quả cũng ghi
   `"encrypted": false` và nhắc rằng bản sao lưu chưa mã hóa.

Ứng dụng có thể đang mở hoặc đã đóng khi sao lưu. Nếu đang mở, nhân viên vẫn làm việc bình
thường; bản sao lưu là dữ liệu đúng tại một thời điểm.

Trong thư mục sao lưu có:

| Tệp                     | Chứa gì                                                                                             |
| ----------------------- | --------------------------------------------------------------------------------------------------- |
| `database.dump`         | Toàn bộ cơ sở dữ liệu.                                                                              |
| `documents\`            | Các tệp CV mà cơ sở dữ liệu còn cần.                                                                |
| `erasure-journal.jsonl` | Nhật ký xóa: xóa ứng viên, rút đồng ý, thu hồi chính sách, xóa tin nhắn, xóa thông báo (chỉ mã số). |
| `manifest.json`         | Danh sách các tệp trên, kèm số byte và mã SHA-256 để kiểm khi khôi phục.                            |
| `README.txt`            | Lời nhắc bằng tiếng Việt: bản này chứa dữ liệu cá nhân chưa mã hóa, khôi phục ra sao.               |

Mọi tệp được kiểm lại bằng cách **đọc lại từ ổ đích** trước khi thư mục mang tên thật. Đang ghi
dở thì thư mục có đuôi `.partial`; một lần sao lưu bị ngắt (mất điện, rút ổ) để lại thư mục
`.partial`, và lần sao lưu sau vào cùng chỗ sẽ xóa nó. Đừng sửa hay xóa tệp nào trong một bản sao
lưu đã xong: khôi phục sẽ từ chối một bản bị sửa.

Trên ổ NTFS gắn vào máy, thư mục sao lưu chỉ tài khoản Windows này mở được (`"protected": true`
trong dòng kết quả). Ổ USB định dạng FAT32 hay exFAT không có danh sách quyền, nên ai cầm ổ cũng
đọc được (`"protected": false`). Thư mục chia sẻ trên mạng (ổ mạng, đường dẫn `\\máy\thư mục`)
cũng được ghi với `"protected": false`: ứng dụng không đặt danh sách quyền ở đó, vì máy chủ chia sẻ
kiểm quyền theo tài khoản của chính nó. Ai vào được thư mục chia sẻ là đọc được bản sao lưu.

### Bản sao lưu cũ: bạn tự xóa

**Ứng dụng không bao giờ tự xóa bản sao lưu.** Mỗi bản giữ dữ liệu của mọi người có trong máy lúc
sao lưu, kể cả người sau đó đã yêu cầu xóa. Hãy xóa thư mục sao lưu cũ khi không còn cần, ít nhất
là những bản cũ hơn 30 ngày. Màn hình **Sao lưu và khôi phục** nhắc những bản do nó tạo đã cũ hơn
30 ngày, kể cả bản nằm trên ổ USB đang rút ra hay thư mục chia sẻ đang không kết nối; nó nhớ các
thư mục đó trong tệp `backup-history.json` của thư mục dữ liệu (chỉ đường dẫn, thời điểm và số sê-ri
của ổ), và chỉ quên một bản khi đúng ổ chứa nó đang cắm mà thư mục đã bị xóa; cắm một USB khác trùng
tên ổ thì bản đó vẫn được nhắc. Bản làm bằng lệnh không được nhắc.

### Khôi phục

Khôi phục **thay toàn bộ dữ liệu hiện tại** bằng dữ liệu lúc sao lưu: hồ sơ, CV, tài khoản. Những
gì làm sau thời điểm sao lưu sẽ mất, kể cả tài khoản mới, mật khẩu đã đặt lại hoặc tự đổi hay tài
khoản đã khóa; hãy làm lại sau khi khôi phục. Mọi người phải đăng nhập lại (quản trị viên duy nhất
vẫn phải nhớ mật khẩu ở thời điểm sao lưu). **Mật khẩu đã đặt lại hoặc tự đổi vì bị lộ sẽ trở về
mật khẩu cũ và dùng được trở lại**, và nhật ký đặt lại hay đổi mật khẩu cũng trở về như lúc sao
lưu: trước khi khôi phục, ghi lại những tài khoản đã đặt lại hoặc tự đổi mật khẩu sau thời điểm sao
lưu, khôi phục xong thì đặt lại hoặc đổi lại lần nữa cho từng tài khoản.

Những lần **xóa ứng viên, rút đồng ý, thu hồi chính sách, và những tin nhắn, thông báo quản trị
viên đã xóa** sau thời điểm sao lưu thì **không** mất: ứng dụng làm lại chúng trước khi mở dữ liệu,
nên người đã bị xóa không quay lại, kể cả tệp CV của họ, và tin nhắn, thông báo đã xóa cũng không
quay lại.

1. **Đóng ứng dụng.** Khôi phục không chạy khi ứng dụng đang mở (mã `ALREADY_RUNNING`).
2. Gõ lệnh (thay đường dẫn sau `--from` bằng thư mục sao lưu, thư mục có tên `cv-backup-…`):

   ```powershell
   & "$cai\python\python.exe" -I -m cv_api.standalone restore --payload $cai --data $dulieu --from "E:\Sao lưu CV Manager\cv-backup-20261209-153012"
   ```

3. Chờ tới dòng kết quả `"restored"`, rồi mở ứng dụng như thường.

Lệnh kiểm mã SHA-256 của mọi tệp trong bản sao lưu **trước khi** đụng vào dữ liệu. Bản sao lưu bị
hỏng, do phiên bản mới hơn tạo, hay của máy khác thì bị từ chối và dữ liệu hiện tại giữ nguyên.
Ổ dữ liệu cần đủ chỗ cho cả dữ liệu cũ và dữ liệu khôi phục cùng lúc.

**Chỉ khôi phục tại chỗ**: trên đúng máy, đúng tài khoản Windows và đúng thư mục dữ liệu đã tạo ra
bản sao lưu. Không chuyển được dữ liệu sang máy khác hay tài khoản Windows khác.

**Nếu khôi phục bị ngắt** (mất điện, tắt máy): lần mở ứng dụng sau tự làm tiếp hoặc tự đưa dữ liệu
cũ về. Đừng xóa tệp `restore-state.json` hay thư mục `restore\` trong thư mục dữ liệu. Nếu
lúc đó một tệp CV mà bản sao lưu không có (ví dụ khi khôi phục bản sao trước nâng cấp) đã bị mất
khỏi máy, hồ sơ đó được đánh dấu là tệp không dùng được, như ứng dụng vẫn làm với tệp hỏng.

**Không khôi phục bằng công cụ khác.** Nếu ai đó tự nạp `database.dump` vào PostgreSQL bằng
chương trình khác, bước làm lại các lần xóa không xảy ra và người đã bị xóa có thể quay lại.

### Khôi phục bản sao trước nâng cấp

Sau một lần nâng cấp hỏng, nếu bạn đã cài lại phiên bản cũ (mục 6) và ứng dụng báo "Dữ liệu đã được
một phiên bản mới hơn của ứng dụng ghi", bản sao trước nâng cấp đưa dữ liệu về lúc trước khi nâng
cấp. Đóng ứng dụng rồi gõ:

```powershell
& "$cai\python\python.exe" -I -m cv_api.standalone restore --payload $cai --data $dulieu --pre-upgrade
```

Những gì làm sau khi nâng cấp sẽ mất. Bản sao này không chứa tệp CV, nên mọi CV mà dữ liệu cũ cần
phải còn trong máy. Lệnh chỉ chạy với đúng phiên bản đã dùng trước lần nâng cấp, và chỉ khi bản sao
chưa tự xóa (7 ngày, hoặc sau một lần xóa ứng viên). Phiên bản cũ đó cũng phải là bản đã có lệnh
`restore`: bản cài ra đời trước khi có lệnh này báo `invalid choice: 'restore'`. Khi đó hãy cài lại
phiên bản mới, dữ liệu vẫn còn nguyên.

### Khi khóa của dữ liệu bị mất hay hỏng

Khi ứng dụng báo `SECRETS_UNREADABLE`, `SECRETS_MISSING` hay `SECRETS_REJECTED` (ví dụ sau khi một
quản trị viên Windows đặt lại mật khẩu Windows của tài khoản này), đóng hộp báo lỗi rồi gõ:

```powershell
& "$cai\python\python.exe" -I -m cv_api.standalone recover-secrets --payload $cai --data $dulieu
```

Lệnh tạo khóa mới cho tài khoản Windows này. **Dữ liệu không bị xóa hay thay đổi.** Xong thì mở lại
ứng dụng. Nếu khóa vẫn dùng được, lệnh báo `SECRETS_READABLE` và không làm gì. Lệnh chỉ chạy được
bằng đúng tài khoản Windows đã cài, trên đúng máy đó; nó không giúp mở dữ liệu chép từ máy khác.

Lệnh cần cơ sở dữ liệu còn khởi động được. Sau khi máy tắt đột ngột, cơ sở dữ liệu có thể cần
vài phút để tự sửa lúc khởi động; lệnh chờ việc đó (tối đa một giờ), đừng tắt nó giữa chừng. Nếu
lệnh báo `CLUSTER_START_FAILED` hay `CLUSTER_DAMAGED`, chờ vài phút rồi chạy lại một lần nữa. Vẫn
báo như vậy thì cơ sở dữ liệu hỏng thật: xem phần dưới.

### Khi cơ sở dữ liệu hỏng hẳn

Khi ứng dụng không mở được với mã `CLUSTER_START_FAILED` hay `CLUSTER_DAMAGED`, và mở lại vẫn lỗi
(mục 9), có thể khôi phục từ một bản sao lưu ngay trên máy này. Lệnh khôi phục thường sẽ báo
`RESTORE_JOURNAL_NOT_SYNCED`: cơ sở dữ liệu hỏng nên ứng dụng không đối chiếu được nhật ký xóa với
nó. Những lần xóa hay rút đồng ý làm **ngay lúc sự cố xảy ra** có thể chưa kịp ghi vào nhật ký. Nếu
bạn chấp nhận điều đó, chạy lại lệnh khôi phục với thêm `--accept-unsynced-journal`:

```powershell
& "$cai\python\python.exe" -I -m cv_api.standalone restore --payload $cai --data $dulieu --from "E:\Sao lưu CV Manager\cv-backup-20261209-153012" --accept-unsynced-journal
```

- Lệnh cần tệp `erasure-journal.jsonl` trong thư mục dữ liệu còn nguyên. Nếu tệp mất hay hỏng, lệnh
  báo `RESTORE_JOURNAL_UNAVAILABLE` và không khôi phục, để không làm sống lại người đã bị xóa. Khi
  đó liên hệ người phụ trách dự án.
- Nếu khóa của dữ liệu cũng mất hay hỏng, không cần làm gì thêm: cơ sở dữ liệu hỏng được thay
  bằng cơ sở dữ liệu mới, và lệnh tạo khóa mới cho nó. Khóa cũ được giữ lại tới khi khôi phục xong,
  để nếu bị ngắt thì mọi thứ trở về như trước. (`recover-secrets` không chạy được trên cơ sở dữ liệu
  không khởi động được.)
- Cơ sở dữ liệu hỏng được đổi tên thành `pg.damaged-{thời điểm}` trong thư mục dữ liệu, một cơ sở
  dữ liệu mới được tạo và bản sao lưu được nạp vào. Bị ngắt giữa chừng thì lần sau cơ sở dữ liệu
  hỏng được đặt lại đúng chỗ cũ. Khôi phục xong thì `pg.damaged-…` bị xóa.
- Hộp báo lỗi khi mở ứng dụng không có nút cho việc này; chỉ làm bằng lệnh.

### Mã lỗi của các lệnh

| Mã                                                             | Nghĩa và việc nên làm                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `BACKUP_DESTINATION_INVALID`                                   | Thư mục đích không có hoặc không ghi được. Tạo thư mục trước, kiểm lại đường dẫn.                                                                                                                                                                                                                                                                                                                                                                              |
| `BACKUP_DESTINATION_INSIDE_DATA`                               | Đã chọn thư mục nằm trong thư mục dữ liệu hay thư mục cài. Chọn thư mục khác, tốt nhất trên ổ khác.                                                                                                                                                                                                                                                                                                                                                            |
| `BACKUP_NO_ROOM`                                               | Ổ đích không đủ chỗ. Giải phóng chỗ hoặc chọn ổ khác.                                                                                                                                                                                                                                                                                                                                                                                                          |
| `BACKUP_BUSY`                                                  | Đang có một lần sao lưu hay khôi phục khác. Chờ nó xong.                                                                                                                                                                                                                                                                                                                                                                                                       |
| `BACKUP_WRITE_VERIFY_FAILED`                                   | Đọc lại không khớp với cái vừa ghi; ổ đích có thể hỏng. Bản dở đã bị xóa; thử ổ khác.                                                                                                                                                                                                                                                                                                                                                                          |
| `BACKUP_DOCUMENT_MISSING`, `BACKUP_DOCUMENT_DAMAGED`           | Một tệp CV trong máy bị mất hay hỏng. Gửi nhật ký cho người phụ trách dự án.                                                                                                                                                                                                                                                                                                                                                                                   |
| `BACKUP_DUMP_FAILED`, `BACKUP_STORAGE_BUSY`                    | Không chép được cơ sở dữ liệu, hoặc kho CV đang bận. Thử lại sau ít phút.                                                                                                                                                                                                                                                                                                                                                                                      |
| `NOT_PREPARED`                                                 | Ứng dụng chưa từng mở, hoặc vừa cài phiên bản mới mà chưa mở. Mở ứng dụng một lần rồi sao lưu.                                                                                                                                                                                                                                                                                                                                                                 |
| `RESTORE_PENDING`                                              | Một lần khôi phục chưa xong. Nếu thư mục dữ liệu có `restore-state.json`, mở ứng dụng để nó làm xong hoặc hoàn tác, rồi sao lưu. Nếu chỉ có `restore-request.json` (một yêu cầu khôi phục từ Cài đặt chưa chạy), đóng rồi mở lại ứng dụng: lần mở đó khôi phục trước, rồi mới mở dữ liệu. Khi ứng dụng đóng, lệnh `--pending` ghi ngay dưới bảng cũng làm yêu cầu đó rồi xóa nó.                                                                               |
| `BACKUP_DESTINATION_ACL_UNSUPPORTED`                           | Ổ đích không giữ được quyền chỉ cho tài khoản này mà vẫn cho chính nó ghi. Bản dở đã bị xóa; chọn ổ khác.                                                                                                                                                                                                                                                                                                                                                      |
| `BACKUP_NOT_FOUND`                                             | Không thấy bản sao lưu ở đường dẫn đã gõ. Chọn đúng thư mục `cv-backup-…`.                                                                                                                                                                                                                                                                                                                                                                                     |
| `BACKUP_DAMAGED`, `BACKUP_UNSUPPORTED_FORMAT`                  | Bản sao lưu hỏng, bị sửa hoặc thiếu tệp. Dữ liệu hiện tại giữ nguyên; dùng bản sao lưu khác.                                                                                                                                                                                                                                                                                                                                                                   |
| `BACKUP_NEWER_THAN_APPLICATION`                                | Bản sao lưu do phiên bản mới hơn tạo. Cài phiên bản đó rồi khôi phục.                                                                                                                                                                                                                                                                                                                                                                                          |
| `BACKUP_FROM_OTHER_INSTALLATION`                               | Bản sao lưu của máy, tài khoản Windows hay thư mục dữ liệu khác. Phiên bản này chỉ khôi phục tại chỗ.                                                                                                                                                                                                                                                                                                                                                          |
| `RESTORE_NO_ROOM`                                              | Ổ dữ liệu không đủ chỗ cho cả dữ liệu cũ và dữ liệu khôi phục. Giải phóng chỗ.                                                                                                                                                                                                                                                                                                                                                                                 |
| `RESTORE_DOCUMENTS_INCOMPLETE`                                 | Bản sao lưu thiếu tệp CV mà dữ liệu của nó cần. Dữ liệu hiện tại giữ nguyên.                                                                                                                                                                                                                                                                                                                                                                                   |
| `RESTORE_COPY_FAILED`                                          | Không chép được tệp từ bản sao lưu: ổ chứa bản sao lưu bị rút ra hoặc đọc lỗi, hoặc ổ dữ liệu đầy hay không ghi được. Bản sao lưu không bị coi là hỏng và dữ liệu hiện tại được giữ nguyên; hãy kiểm tra hai ổ đĩa rồi thử lại.                                                                                                                                                                                                                                |
| `RESTORE_FAILED`                                               | Không khôi phục được; dữ liệu hiện tại giữ nguyên. Gửi `restore.log` cho người phụ trách dự án.                                                                                                                                                                                                                                                                                                                                                                |
| `RESTORE_ROLLBACK_FAILED`, `RESTORE_UNFINISHED`                | Khôi phục dừng giữa chừng. Với `RESTORE_UNFINISHED`: dữ liệu khôi phục đã ở chỗ, chỉ còn thiếu tệp hồ sơ phải lấy lại từ bản sao lưu. Cắm lại ổ chứa bản sao lưu rồi mở lại ứng dụng; nếu ổ mang tên khác lần trước (ví dụ F: thay vì E:), đóng ứng dụng rồi chạy lệnh khôi phục ở trên với `--from` trỏ tới đúng thư mục `cv-backup-…` đó: lệnh nhận ra bản sao lưu và làm nốt. Đừng xóa `restore-state.json` hay `restore\`; mở lại ứng dụng để nó làm tiếp. |
| `RESTORE_JOURNAL_NOT_SYNCED`, `RESTORE_JOURNAL_UNAVAILABLE`    | Cơ sở dữ liệu hỏng; xem phần "Khi cơ sở dữ liệu hỏng hẳn" ở trên.                                                                                                                                                                                                                                                                                                                                                                                              |
| `PRE_UPGRADE_COPY_MISSING`, `PRE_UPGRADE_NOT_FOR_THIS_VERSION` | Không còn bản sao trước nâng cấp, hoặc phiên bản đang cài không phải phiên bản trước lần nâng cấp.                                                                                                                                                                                                                                                                                                                                                             |
| `SECRETS_READABLE`                                             | Khóa vẫn dùng được; không cần `recover-secrets`.                                                                                                                                                                                                                                                                                                                                                                                                               |
| `SECRETS_RECOVERY_FAILED`                                      | Không đặt lại được khóa; dữ liệu không đổi. Gửi `postgres-single.log` cho người phụ trách dự án.                                                                                                                                                                                                                                                                                                                                                               |
| `CLUSTER_START_FAILED`, `CLUSTER_DAMAGED`                      | Cơ sở dữ liệu không khởi động được. Xem phần "Khi cơ sở dữ liệu hỏng hẳn" ở trên.                                                                                                                                                                                                                                                                                                                                                                              |
| `CLUSTER_STOP_FAILED`                                          | Không dừng được cơ sở dữ liệu. Khởi động lại máy rồi chạy lại lệnh.                                                                                                                                                                                                                                                                                                                                                                                            |
| `ALREADY_RUNNING`, `API_ALREADY_RUNNING`                       | Ứng dụng đang mở. Đóng ứng dụng rồi chạy lại lệnh (`restore` và `recover-secrets` chỉ chạy khi ứng dụng đóng).                                                                                                                                                                                                                                                                                                                                                 |
| `DATABASE_STOPPED`                                             | Ứng dụng đang mở nhưng cơ sở dữ liệu của nó đã dừng. Đóng ứng dụng, mở lại, rồi sao lưu.                                                                                                                                                                                                                                                                                                                                                                       |
| `ERASURE_JOURNAL_BUSY`                                         | Nhật ký xóa đang được một tiến trình khác ghi. Thử lại sau ít phút.                                                                                                                                                                                                                                                                                                                                                                                            |
| `ERASURE_JOURNAL_DAMAGED`, `ERASURE_JOURNAL_UNWRITABLE`        | Không đọc hay ghi được nhật ký xóa. Dừng lại, **không** xóa hay sửa `erasure-journal.jsonl`, và gửi thư mục `logs\` cho người phụ trách dự án.                                                                                                                                                                                                                                                                                                                 |
| Mã khác                                                        | Xem bảng và danh sách mã ở [mục 9](#9-nhật-ký-và-khi-gặp-sự-cố), rồi gửi mã cùng thư mục `logs\` cho người phụ trách dự án.                                                                                                                                                                                                                                                                                                                                    |

Lệnh làm một yêu cầu khôi phục đang chờ (`restore-request.json`), khi ứng dụng đã đóng:

```powershell
& "$cai\python\python.exe" -I -m cv_api.standalone restore --payload $cai --data $dulieu --pending
```

---

## 9. Nhật ký và khi gặp sự cố

### Nhật ký nằm ở đâu

Thư mục `%LOCALAPPDATA%\org.coursework.agencycv\logs\` gồm:

| Tệp                                  | Ghi gì                                                                                    |
| ------------------------------------ | ----------------------------------------------------------------------------------------- |
| `api.log`, `api.log.1`               | Lỗi và cảnh báo của API, ghi nối tiếp. Quá 5 MiB lúc API khởi động thì đổi thành `.1`.    |
| `postgresql.log`, `postgresql.log.1` | Nhật ký của cơ sở dữ liệu. Khi quá 5 MiB, tệp cũ được đổi tên thành `.1` lúc mở ứng dụng. |
| `initdb.log`                         | Lần tạo cơ sở dữ liệu gần nhất.                                                           |
| `pg_ctl.log`                         | Kết quả của lệnh khởi động hoặc dừng cơ sở dữ liệu gần nhất (lệnh sau ghi đè lệnh trước). |
| `pg_dump.log`, `pg_restore.log`      | Lần sao lưu, khôi phục hay tạo bản sao trước nâng cấp gần nhất: bước bị lỗi và loại lỗi.  |
| `restore.log`                        | Các bước của những lần khôi phục, và mã lỗi nếu có.                                       |
| `postgres-single.log`                | Lần chạy `recover-secrets` gần nhất.                                                      |
| `standalone-error.log`               | Lỗi không lường trước gần nhất (mã `INTERNAL_ERROR`): lệnh, loại lỗi và vị trí trong mã.  |

Nhật ký các lần chạy mô hình AI nằm ở `tmp\ai-inputs\local-ai\` ([mục 5](#5-chạy-ai-bằng-gpu)).

Nhật ký trong `logs\` được ghi sao cho có thể gửi cho người hỗ trợ:

- Không có mật khẩu, mã phiên đăng nhập (token), câu lệnh SQL hay giá trị đưa vào câu lệnh.
- Khi có lỗi, `api.log` và `standalone-error.log` chỉ ghi tên loại lỗi, các mã (mã của ứng dụng,
  mã lỗi của PostgreSQL, số lỗi của Windows) và vị trí trong mã (tệp, dòng, hàm). Không ghi nội
  dung thông báo lỗi, vì thông báo có thể trích chữ trong CV, thông tin ứng viên hay đường dẫn tệp.
  Với lỗi dữ liệu không khớp, nhật ký ghi thêm tên trường và loại lỗi, không ghi giá trị.
- `pg_dump.log` và `pg_restore.log` chỉ giữ các dòng của chính chương trình (bước bị lỗi, bảng
  đang nạp, loại lỗi). Các dòng chi tiết của cơ sở dữ liệu (`DETAIL`, `CONTEXT`, câu lệnh) bị bỏ vì
  chúng chứa giá trị của dòng dữ liệu lỗi. Mỗi dòng bị cắt tại giá trị đầu tiên trong ngoặc kép,
  thay bằng `"?"`; tên bảng, tên ràng buộc hay tên cột được giữ. Sau một giá trị như vậy, nhật ký
  chỉ giữ thêm các dòng có chữ cố định của chương trình. Dòng cuối cho biết đã bỏ bao nhiêu dòng.

Điều này đã có kiểm thử tự động với chuỗi đánh dấu đặt trong dữ liệu. Nhật ký của mô hình AI trong
`tmp\` do chương trình AI tự ghi và chưa được kiểm như vậy với bản chạy thật, nên hãy xem qua các
tệp đó trước khi gửi cho người khác.

### Hộp báo lỗi khi mở ứng dụng

Khi ứng dụng không mở được, Windows hiện một hộp báo lỗi có tiêu đề "Quản lý hồ sơ tuyển dụng".
Hộp ghi lý do, rồi dòng "Mã lỗi: {mã}" và "Nhật ký: {thư mục log}". Trước khi bấm **OK**, nhấn
Ctrl+C: Windows chép toàn bộ chữ trong hộp, rồi bạn dán (Ctrl+V) vào Notepad để giữ mã lỗi và đường
dẫn. Bấm **OK** thì ứng dụng đóng. Để mở thư mục nhật ký, dán đường dẫn đó vào thanh địa chỉ của
File Explorer, hoặc gõ `%LOCALAPPDATA%\org.coursework.agencycv\logs`. Mở tệp `.log` bằng Notepad.

| Câu trong hộp báo lỗi                                                                                                                                                                                                                                                                                            | Mã lỗi                                       | Việc nên làm                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "Ứng dụng đang chạy trong một cửa sổ khác của tài khoản này."                                                                                                                                                                                                                                                    | `ALREADY_RUNNING`, `API_ALREADY_RUNNING`     | Dùng cửa sổ đang mở. Nếu không thấy cửa sổ nào, chờ một lát rồi mở lại.                                                                                                                                                                                                                                                                                                                                                                                    |
| "Đang sao lưu hoặc khôi phục dữ liệu bằng lệnh. Chờ lệnh chạy xong rồi mở lại ứng dụng."                                                                                                                                                                                                                         | `BACKUP_IN_PROGRESS`                         | Một lệnh `backup` hay `restore` (mục 8) đang chạy khi ứng dụng đóng. Chờ nó in dòng kết quả rồi mở lại.                                                                                                                                                                                                                                                                                                                                                    |
| "Không mở được khóa của dữ liệu. Thư mục dữ liệu có thể đã được chép từ máy hoặc tài khoản Windows khác. Có thể đặt lại khóa cho tài khoản Windows này bằng lệnh recover-secrets; dữ liệu không bị xóa."                                                                                                         | `SECRETS_UNREADABLE`, `SECRETS_MISSING`      | Mở ứng dụng bằng đúng tài khoản Windows, trên đúng máy đã cài. Nếu đúng mà vẫn lỗi, chạy `recover-secrets` (mục 8).                                                                                                                                                                                                                                                                                                                                        |
| "Khóa của dữ liệu đọc được nhưng cơ sở dữ liệu không chấp nhận. Có thể đặt lại khóa cho tài khoản Windows này bằng lệnh recover-secrets; dữ liệu không bị xóa."                                                                                                                                                  | `SECRETS_REJECTED`                           | Chạy `recover-secrets` (mục 8), rồi mở lại.                                                                                                                                                                                                                                                                                                                                                                                                                |
| "Khôi phục bị dừng giữa chừng và chưa đưa được dữ liệu cũ về. Đừng xóa tệp restore-state.json hay thư mục restore trong thư mục dữ liệu; hãy mở lại ứng dụng để thử hoàn tác, hoặc liên hệ người hỗ trợ."                                                                                                        | `RESTORE_ROLLBACK_FAILED`                    | Mở lại ứng dụng. Vẫn lỗi thì gửi `restore.log` cho người phụ trách dự án (mục 8).                                                                                                                                                                                                                                                                                                                                                                          |
| "Đã khôi phục dữ liệu nhưng chưa đưa xong tệp hồ sơ vào kho tài liệu. Đừng xóa tệp restore-state.json hay thư mục restore trong thư mục dữ liệu; cắm lại ổ chứa bản sao lưu rồi mở lại ứng dụng. Nếu ổ mang tên khác lần trước, chạy lệnh restore --from với thư mục bản sao lưu đó (hướng dẫn vận hành mục 8)." | `RESTORE_UNFINISHED`                         | Mở lại ứng dụng (mục 8).                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| "Thư mục cài đặt hoặc thư mục dữ liệu có tên mà cơ sở dữ liệu không đọc được trên máy này. Hãy cài lại ứng dụng vào thư mục tên không dấu."                                                                                                                                                                      | `PATH_NOT_SUPPORTED_BY_POSTGRESQL`           | Tên thư mục có chữ mà bảng mã của máy không chứa, và ổ đĩa không tạo tên ngắn 8.3 (mục 1). Bộ cài tự đổi sang thư mục `CV Manager` khi gặp trường hợp này, nên lỗi chỉ còn khi thư mục bị đổi tên hoặc chuyển ổ sau khi cài. Gỡ bản đã cài (không chọn ô xóa dữ liệu) rồi cài lại vào thư mục không dấu, ví dụ `D:\CV Manager`. Nếu chính thư mục dữ liệu có tên như vậy (theo tên tài khoản Windows) thì cài dưới một tài khoản Windows có tên không dấu. |
| "Thư mục dữ liệu phải nằm trên ổ NTFS cố định của máy, không qua liên kết thư mục."                                                                                                                                                                                                                              | `DOCUMENT_STORAGE_ROOT_UNAVAILABLE`          | Thư mục dữ liệu không nằm trên ổ đĩa gắn trong máy (ổ NTFS cố định, ví dụ ổ C: thông thường), bị "trỏ" sang chỗ khác bằng liên kết thư mục (junction), hoặc tài khoản khác ghi được vào (mục 3). Báo người phụ trách dự án.                                                                                                                                                                                                                                |
| "Dữ liệu đã được một phiên bản mới hơn của ứng dụng ghi. Hãy cài lại phiên bản mới đó."                                                                                                                                                                                                                          | `DATABASE_NEWER_THAN_APPLICATION`            | Cài lại phiên bản mới hơn (mục 6).                                                                                                                                                                                                                                                                                                                                                                                                                         |
| "Ổ đĩa không đủ chỗ để sao lưu dữ liệu trước khi nâng cấp. Hãy giải phóng thêm dung lượng rồi mở lại ứng dụng. Dữ liệu chưa bị thay đổi."                                                                                                                                                                        | `UPGRADE_BACKUP_NO_ROOM`                     | Giải phóng chỗ trên ổ rồi mở lại (mục 6).                                                                                                                                                                                                                                                                                                                                                                                                                  |
| "Không sao lưu được dữ liệu trước khi nâng cấp nên ứng dụng chưa nâng cấp. Dữ liệu chưa bị thay đổi; hãy mở lại ứng dụng, hoặc cài lại phiên bản trước để dùng tiếp."                                                                                                                                            | `UPGRADE_BACKUP_FAILED`                      | Mở lại. Vẫn lỗi thì xem `pg_dump.log`, `pg_restore.log`, hoặc cài lại bản trước.                                                                                                                                                                                                                                                                                                                                                                           |
| "Không xóa được bản sao lưu cũ trong thư mục dữ liệu (thư mục backups). Hãy đóng chương trình đang mở tệp đó rồi mở lại ứng dụng."                                                                                                                                                                               | `UPGRADE_BACKUP_NOT_REMOVED`                 | Đóng chương trình đang mở tệp trong `backups\` rồi mở lại.                                                                                                                                                                                                                                                                                                                                                                                                 |
| "Máy chưa có Microsoft Edge WebView2 Runtime, thành phần Windows mà ứng dụng dùng để hiển thị. Cài bản Evergreen từ trang WebView2 của Microsoft rồi mở lại ứng dụng."                                                                                                                                           | `WEBVIEW2_MISSING`                           | Cài WebView2 Runtime bản Evergreen từ trang của Microsoft rồi mở lại.                                                                                                                                                                                                                                                                                                                                                                                      |
| "Ứng dụng vẫn đang đóng lại sau lần dùng trước. Chờ một lát rồi mở lại."                                                                                                                                                                                                                                         | `STILL_CLOSING`                              | Lần dùng trước chưa đóng xong sau 3 phút chờ. Chờ thêm một lát rồi mở lại.                                                                                                                                                                                                                                                                                                                                                                                 |
| "Bản cài thiếu tệp. Hãy cài lại ứng dụng."                                                                                                                                                                                                                                                                       | `PAYLOAD_INCOMPLETE`, `RUNTIME_START_FAILED` | Cài lại bằng bộ cài đã so mã SHA-256. Cài lại không xóa thư mục dữ liệu.                                                                                                                                                                                                                                                                                                                                                                                   |
| "Không khởi động được các dịch vụ của ứng dụng."                                                                                                                                                                                                                                                                 | Mọi mã khác                                  | Xem phần dưới.                                                                                                                                                                                                                                                                                                                                                                                                                                             |

Khi thư mục cài thiếu hẳn `payload\release.json`, hộp báo lỗi ghi "Nhật ký: -": ứng dụng dừng
trước khi chạy phần nào, nên không có nhật ký. Cài lại ứng dụng.

### Với câu "Không khởi động được các dịch vụ của ứng dụng."

Câu này đi kèm nhiều mã khác nhau. Một số mã hay gặp:

- `START_TIMEOUT`: lần mở quá 10 phút mà chưa xong.
- `API_EXITED`, `API_FAILED`, `API_START_TIMEOUT`, `API_NOT_READY`: phần xử lý không chạy được hoặc
  tự dừng quá hai lần. Xem `api.log`.
- `DATABASE_STOPPED`, `CLUSTER_START_FAILED`, `CLUSTER_DAMAGED`, `CLUSTER_INITIALIZATION_FAILED`:
  cơ sở dữ liệu không chạy được hoặc tự dừng. Xem `postgresql.log`, `pg_ctl.log` và `initdb.log`.
- `CLUSTER_VERSION_UNSUPPORTED`: cơ sở dữ liệu trong `pg\` không phải của PostgreSQL 18.
- `RUNTIME_STOPPED`: phần chạy nền dừng mà không để lại mã. Xem `api.log` và `postgresql.log`.
- `JOB_OBJECT_UNAVAILABLE`, `WINDOW_UNAVAILABLE`: Windows không cho ứng dụng tạo nhóm tiến trình
  hoặc cửa sổ chính. Mở lại ứng dụng; vẫn lỗi thì gửi mã lỗi cho người phụ trách dự án.
- `DATABASE_MIGRATION_FAILED`: chuyển cơ sở dữ liệu sang cấu trúc mới thất bại (mục 6).
- `DATA_DIRECTORY_UNAVAILABLE`: không ghi được vào thư mục dữ liệu.
- `LOOPBACK_PORT_UNAVAILABLE`: không tìm được cổng mạng nội bộ còn trống.
- `INTERNAL_ERROR`: lỗi không lường trước. Chi tiết ở `standalone-error.log`.

Cách làm chung:

1. Ghi lại mã lỗi.
2. Đóng hộp báo lỗi, chờ khoảng một đến hai phút rồi mở lại ứng dụng. Ứng dụng được thiết kế để lần mở sau làm tiếp
   từ chỗ dở, không để lại gì ghi dở.
3. Vẫn lỗi thì mở thư mục log theo đường dẫn trong hộp báo lỗi, xem tệp liên quan, rồi gửi mã lỗi
   cùng tệp log cho người phụ trách dự án.

Nếu ứng dụng đang mở mà phần xử lý hay cơ sở dữ liệu dừng hẳn, cửa sổ đóng lại và hộp báo lỗi
cũng hiện như trên.

### Cổng mạng nội bộ và chạy một bản

- Cơ sở dữ liệu và phần xử lý mỗi thứ dùng một cổng trên địa chỉ 127.0.0.1, chọn trong khoảng
  20000–48999. Ứng dụng dùng lại cổng của lần trước nếu còn trống, nếu không thì chọn cổng trống
  khác và lưu vào `state.json`. Bạn không cần cấu hình gì.
- Cổng của phần xử lý được giữ độc quyền, nên chương trình khác không giả làm ứng dụng được. Nếu
  chương trình khác chiếm đúng cổng đó trước, ứng dụng không khởi động (hộp báo lỗi ghi mã
  `API_EXITED`, còn `api.log` ghi `OWNED_PORT_UNAVAILABLE`). Mở lại thì ứng dụng chọn cổng trống
  khác.
- Chỉ một bản ứng dụng chạy cho một thư mục dữ liệu. Mở lần hai thì cửa sổ cũ được đưa lên trước.
  Nếu bản cũ đang đóng, bản mới chờ tối đa 3 phút; quá thời gian thì báo `STILL_CLOSING`.

---

## 10. Giới hạn của phiên bản này

- **Chỉ chạy trên một máy, không cần mạng.** Không có bản web, không có máy chủ trung tâm, không
  chia sẻ dữ liệu giữa các máy. Ứng dụng chỉ gọi ra ngoài máy khi người dùng chủ động tải mô hình
  AI, bật kiểm tra cập nhật, hoặc khi nhân viên bấm **Lấy thông tin GitHub** cho một tài khoản
  GitHub có trong CV (chỉ gửi tên tài khoản và tên các kho công khai mà GitHub trả về, không gửi
  nội dung CV, không lưu và không tính điểm; AI tóm tắt chạy ngay trên máy).
- **Chỉ dùng dữ liệu tổng hợp.** Cấu hình chỉ chấp nhận dữ liệu tổng hợp (giả định). Không đưa hồ
  sơ ứng viên thật vào ứng dụng.
- **AI chưa kiểm định độc lập.** Dự án không công bố độ chính xác của AI. AI chỉ đề xuất; nhân viên
  quyết định.
- **Không tự lấy lại được mật khẩu đã quên:** người dùng còn nhớ mật khẩu hiện tại có thể tự đổi
  trong **Cài đặt → Tài khoản của bạn**, còn khi quên mật khẩu cần một quản trị viên khác đặt lại.
  Nếu chỉ có một quản trị viên và người này quên mật khẩu thì không có cách khôi phục trong ứng
  dụng (mục 2).
- Quản trị viên sao lưu và khôi phục trong **Cài đặt** → **Sao lưu và khôi phục**; khôi phục khi
  cơ sở dữ liệu hỏng hẳn, khôi phục bản sao trước nâng cấp và `recover-secrets` chỉ có bằng lệnh
  (mục 8).
- **Bản sao lưu không được mã hóa.** Nó chứa dữ liệu cá nhân dạng rõ; ai có thư mục sao lưu là đọc
  được. Ứng dụng nhắc những bản do nó tạo đã cũ hơn 30 ngày nhưng không tự xóa bản sao lưu; bạn tự
  xóa bản cũ.
- **Chỉ khôi phục tại chỗ.** Không khôi phục hay chuyển dữ liệu sang máy khác, kể cả sang tài khoản
  Windows khác trên cùng máy (mục 3).
- **Bản sao lưu cũ vẫn chứa người đã bị xóa sau thời điểm sao lưu.** Khôi phục bằng ứng dụng thì
  những người đó bị xóa lại; nạp bản sao lưu bằng công cụ khác thì không. Phần dữ liệu đã xóa có
  thể vẫn còn trên vùng trống của ổ đĩa.
- **Đưa cả thư mục dữ liệu về trạng thái cũ** bằng System Restore, Previous Versions hay chép đè
  thư mục thì ứng dụng không phát hiện được, và người đã bị xóa có thể quay lại. Chỉ khôi phục bằng
  lệnh `restore`.
- **Không có chữ ký số.** Windows SmartScreen cảnh báo khi cài (mục 2).
- **Chưa có bản portable** (bản chạy không cần cài). Chỉ có bộ cài.
- **Bản CUDA cho card NVIDIA phải đặt tay** nếu muốn dùng thay cho Vulkan; bộ cài đã kèm sẵn bản
  Vulkan và tự dùng khi máy có card phù hợp, đồng thời cho biết thiết bị đã dùng trong **Cài đặt >
  Mô hình AI** (mục 5).
- **Chưa kiểm định trên máy Windows sạch, ngắt mạng.** Nâng cấp mới được thử tự động trên máy ảo của
  GitHub (mục 6).
- **Ô xóa dữ liệu khi gỡ cài đặt** dùng chữ mặc định, không cảnh báo rằng nó xóa vĩnh viễn toàn bộ
  dữ liệu (mục 2).
