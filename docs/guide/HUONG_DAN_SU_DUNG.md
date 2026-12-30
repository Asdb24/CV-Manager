# Hướng dẫn sử dụng CV Manager

Tài liệu dành cho nhân viên tuyển dụng và quản trị viên dùng bản CV Manager đã cài trên máy. Các
mục đi theo thứ tự công việc: thiết lập, tài khoản, công ty, vị trí, bộ tiêu chí, ứng viên, CV,
hồ sơ ứng tuyển, sàng lọc, chấm điểm và báo cáo.

Cách đọc: tên nút, mục menu, ô nhập và tab được in **đậm**. Câu ứng dụng hiện ra (thông báo, ghi
chú, lỗi) được đặt trong ngoặc kép "...". Phần trong ngoặc nhọn, ví dụ {n}, là chỗ ứng dụng điền
con số hoặc tên cụ thể.

## Mục lục

1. [Ứng dụng làm gì và các quy tắc](#1-ứng-dụng-làm-gì-và-các-quy-tắc)
2. [Thiết lập lần đầu](#2-thiết-lập-lần-đầu)
3. [Đăng nhập, phiên làm việc, đăng xuất](#3-đăng-nhập-phiên-làm-việc-đăng-xuất)
4. [Vai trò và quyền](#4-vai-trò-và-quyền)
5. [Tài khoản nhân viên (quản trị viên)](#5-tài-khoản-nhân-viên-quản-trị-viên)
6. [Công ty](#6-công-ty)
7. [Vị trí tuyển dụng và JD](#7-vị-trí-tuyển-dụng-và-jd)
8. [Bộ tiêu chí](#8-bộ-tiêu-chí)
9. [Ứng viên](#9-ứng-viên)
10. [Tải lên và đọc CV](#10-tải-lên-và-đọc-cv)
11. [Hồ sơ ứng tuyển và giai đoạn](#11-hồ-sơ-ứng-tuyển-và-giai-đoạn)
12. [Nạp CV](#12-nạp-cv)
13. [Chấm điểm](#13-chấm-điểm)
14. [Kiểm tra CV, dòng thời gian, ẩn tên khi chấm, kiểm tra công bằng](#14-kiểm-tra-cv-dòng-thời-gian-ẩn-tên-khi-chấm-kiểm-tra-công-bằng)
15. [So sánh](#15-so-sánh)
16. [Báo cáo, CSV, in và lưu PDF](#16-báo-cáo-csv-in-và-lưu-pdf)
17. [Xóa dữ liệu theo yêu cầu và hồ sơ hết hạn đồng ý](#17-xóa-dữ-liệu-theo-yêu-cầu-và-hồ-sơ-hết-hạn-đồng-ý)
18. [Cài đặt](#18-cài-đặt)
19. [Tin nhắn và thông báo chung](#19-tin-nhắn-và-thông-báo-chung)
20. [Khi gặp sự cố](#20-khi-gặp-sự-cố)
21. [Giới hạn của phiên bản này](#21-giới-hạn-của-phiên-bản-này)

---

## 1. Ứng dụng làm gì và các quy tắc

CV Manager giúp đơn vị tuyển dụng quản lý công ty khách hàng, vị trí tuyển dụng, mô tả công việc
(JD), ứng viên và CV PDF. Bạn chấm từng hồ sơ ứng tuyển theo một bộ tiêu chí có trọng số. AI chạy
ngay trên máy và đề xuất mức cho từng tiêu chí, kèm trích dẫn từ CV. Trên màn hình, ứng dụng có
tên **CV Manager** với dòng phụ "Quản lý tuyển dụng". Tiêu đề cửa sổ là "Quản lý hồ sơ tuyển dụng".

Các quy tắc sau áp dụng ở mọi màn hình:

- **Nhân viên quyết định, AI chỉ đề xuất.** Chỉ bản đánh giá do nhân viên lưu mới có điểm. Kết
  quả đánh giá không tự chuyển giai đoạn tuyển dụng. Phần mềm không tự tuyển hay loại ứng viên.
- **AI chưa kiểm định độc lập.** Dải trên cùng của ứng dụng luôn ghi "AI chưa kiểm định độc
  lập". Bạn cần đọc CV và kiểm tra mọi đề xuất trước khi dùng.
- **"Chưa rõ" không bao giờ là 0.** Thiếu căn cứ trong CV thì để mức **Chưa rõ**. Khi một tiêu
  chí có trọng số lớn hơn 0 còn ở "Chưa rõ", hồ sơ chưa có tổng điểm và khuyến nghị là "Chờ bổ
  sung".
- **Hồ sơ ứng tuyển gắn cố định với phiên bản bộ tiêu chí đã duyệt.** Khi tạo hồ sơ ứng tuyển,
  ứng dụng ghim JD và bộ tiêu chí đã duyệt hiện hành của vị trí. Hồ sơ đó luôn được chấm theo
  phiên bản đã ghim, kể cả khi vị trí duyệt bộ tiêu chí mới sau này.
- **Ước tính AI không thành điểm và không vào báo cáo.** Thứ tự theo ước tính AI ở bảng lượt sàng
  lọc, kết quả kiểm tra công bằng, gợi ý kiểm tra CV và dòng thời gian đều chỉ để tham khảo. Chúng
  không đổi điểm, thứ tự đã chấm hay kết quả của hồ sơ.
- **Chỉ dùng dữ liệu giả.** Phiên bản này chỉ dùng cho dữ liệu giả (tổng hợp), không dùng cho hồ
  sơ ứng viên thật. Dải trên cùng luôn ghi "Bản thử: chỉ nhập dữ liệu giả". Khi thêm ứng viên, bạn
  phải đánh dấu ô xác nhận điều này.

---

## 2. Thiết lập lần đầu

Màn hình này chỉ hiện một lần, khi bản cài chưa có quản trị viên. Người cài máy làm bước này và
trở thành quản trị viên.

> **Cảnh báo: không đặt lại được mật khẩu quản trị viên duy nhất.** Màn hình ghi: "Hãy ghi lại
> mật khẩu này. Nếu quên, chưa có cách nào lấy lại." Bạn có thể tự đổi mật khẩu sau khi đăng nhập
> (mục 3 và mục 18), nhưng nếu quên mật khẩu thì cần một quản trị viên khác đặt lại. Hãy cất mật
> khẩu ở nơi an toàn trước khi bấm tạo, rồi tạo thêm một quản trị viên thứ hai (mục 5).

Dữ liệu được lưu riêng trên máy và tài khoản Windows đang dùng, không gửi lên mạng. Ứng dụng chỉ
dùng mạng để tải mô hình AI khi bạn bấm tải, để hỏi phiên bản mới ([mục 18](#18-cài-đặt)), và để
lấy dữ liệu công khai của tài khoản GitHub ghi trong CV khi bạn bấm **Lấy thông tin GitHub**
([mục 10](#lấy-thông-tin-github)).

1. Mở ứng dụng. Trước hết một cửa sổ nhỏ hiện "Đang mở ứng dụng…". Lần đầu mở có thể mất vài
   phút để chuẩn bị cơ sở dữ liệu. Sau đó cửa sổ chính mở và có thể hiện "Đang mở không gian làm
   việc…" trong vài giây.
2. Ở biểu mẫu **Thiết lập lần đầu**, điền đủ các ô (ô nào cũng bắt buộc):
   - **Tên công ty dịch vụ của bạn**: từ 1 đến 200 ký tự.
   - **Tên đăng nhập của quản trị viên**: điền sẵn `quantri`, có thể đổi; chữ thường không dấu,
     số, dấu chấm, gạch dưới hoặc gạch ngang; bắt đầu bằng chữ hoặc số; tối đa 64 ký tự. Ô này
     tự đổi chữ hoa thành chữ thường.
   - **Mật khẩu**: từ 15 đến 128 ký tự. Một câu dễ nhớ là lựa chọn tốt.
   - **Nhập lại mật khẩu**: phải giống ô trên, nếu không sẽ hiện "Hai mật khẩu chưa khớp."
   - Đánh dấu ô "Tôi hiểu đây là bản thử: chỉ nhập dữ liệu giả, không nhập ứng viên thật."
3. Khi còn thiếu, ứng dụng hiện "Còn thiếu: {danh sách}." và khóa nút gửi.
4. Bấm **Tạo và đăng nhập**. Nút đổi thành **Đang tạo…**. Xong, bạn được đăng nhập ngay.
5. Ngay sau đó, màn **Thêm AI đề xuất điểm** hiện ra trong khung làm việc bình thường. Nếu máy còn
   thiếu mô hình AI, màn hình tự quét các ổ đĩa trên máy (chỉ đọc tên và kích thước tệp, không mở
   nội dung tệp) để tìm các tệp mô hình đã có sẵn. Bạn có thể chọn:
   - **Dùng bản có trên máy** nếu tìm thấy tệp phù hợp (ví dụ đã tải bằng LM Studio hoặc nằm trên
     USB đang cắm);
   - **Tải AI về** để tải hai tệp mô hình từ Hugging Face (khoảng 5,6 GB; cần khoảng 6,2 GB ổ
     trống và từ 16 GB RAM);
   - Mở **Cách khác và chi tiết** để chọn **Nhập từ thư mục** (bấm **Chọn thư mục…** hoặc gõ đường
     dẫn rồi bấm **Nhập**) để chép từ USB hoặc một thư mục có sẵn;
   - **Dùng ngay, thêm AI sau** (hoặc **Vào phần mềm, tiếp tục chạy nền** khi đang tải hay nhập;
     **Bắt đầu sử dụng** nếu hai mô hình đã có đủ), hay chọn mục bất kỳ ở thanh bên để vào làm
     việc. Rời màn không dừng việc đang tải hay nhập, nhưng dừng việc quét máy.

Nếu quản trị viên thực ra đã được tạo (ví dụ mất phản hồi giữa chừng), ứng dụng chuyển sang màn
đăng nhập và hiện "Bản cài này đã có quản trị viên. Hãy đăng nhập."

Sau khi thiết lập, ứng dụng tự tạo năm chính sách riêng tư mặc định (xem
[mục 18](#18-cài-đặt)). Không có chúng thì chưa thêm được ứng viên.

Bộ cài không kèm mô hình AI. Chấm tay dùng được ngay. Nếu bỏ qua màn **Thêm AI đề xuất điểm** (hoặc
cần quét, tải, nhập lại sau này), quản trị viên mở **Cài đặt** → **Mô hình AI** (xem
[mục 18](#18-cài-đặt)).

---

## 3. Đăng nhập, phiên làm việc, đăng xuất

### Đăng nhập

1. Ở màn **Đăng nhập phần mềm**, nhập **Tên đăng nhập** và **Mật khẩu**. Nút hình mắt (**Hiện mật
   khẩu** / **Ẩn mật khẩu**) cho xem lại mật khẩu đã gõ.
2. Bấm **Đăng nhập**.

Lưu ý:

- Ô tên đăng nhập ở màn này không tự đổi sang chữ thường. Hãy gõ đúng chữ thường như lúc tạo.
- Mỗi tài khoản được thử 5 lần trong 60 giây. Nhập sai nhiều lần thì chờ một phút rồi thử lại.
- Nếu quên mật khẩu, nhờ quản trị viên đặt lại trong **Cài đặt** → **Tài khoản nhân viên**.

### Bố cục màn hình

- Thanh bên trái chia thành hai phần ngăn bởi một vạch kẻ:
  - Việc chính ở trên: **Tổng quan**, **Vị trí tuyển dụng**, **Ứng viên**, **Chấm điểm**, **So
    sánh**, **Báo cáo**. Số cạnh **Chấm điểm** là số hồ sơ chưa chấm.
  - Nhóm **Khác** ở dưới vạch ngăn: **Công ty**, **Tin nhắn**, **Thông báo chung** (hai mục trao
    đổi hiện theo quyền xem và kèm số chưa đọc).
  - Cửa sổ hẹp thì thanh bên thu lại, bấm nút ba gạch ở góc trái trên cùng để mở.
- Cuối thanh bên có trạng thái kết nối ("Dữ liệu lưu trên máy này"), nút **Cài đặt**, nút tài
  khoản và biểu tượng **Đăng xuất**.
- Nút tài khoản ghi chữ cái đầu, tên hiển thị (hoặc tên đăng nhập nếu chưa đặt tên hiển thị) và
  vai trò. Bấm vào sẽ mở **Cài đặt**. Tên hiển thị mới của chính bạn hiện ở nút này từ lần đăng
  nhập sau.
- Menu bên trái thu gọn thành cột biểu tượng, vẫn hiện số hồ sơ chưa chấm và số tin chưa đọc. Đưa
  chuột vào, hoặc đi tới bằng phím **Tab**, thì menu mở ra đè lên nội dung; đưa chuột ra hoặc bấm
  **Esc** thì menu thu lại. Muốn menu luôn mở, bấm **Ghim menu** cạnh tên phần mềm; bấm **Bỏ ghim
  menu** để trở lại như cũ.
- Cửa sổ mở sẵn ở cỡ lớn nhất. Bấm **F11** để dùng toàn màn hình, bấm **F11** lần nữa để thoát.
- Bảng kết quả sàng lọc và màn **Chấm điểm** dùng hết bề ngang cửa sổ.
- Nút hình mặt trời hoặc mặt trăng ở góc phải trên cùng đổi giữa giao diện sáng và tối.
- **Tìm nhanh** ở góc phải trên cùng (hoặc phím Ctrl+K) tìm ứng viên, công ty, vị trí, hồ sơ và
  mở thẳng một màn. Ứng viên và công ty được tìm trong toàn bộ dữ liệu; vị trí và hồ sơ ứng tuyển
  chỉ được tìm trong số gần đây. Khi đang bật **Ẩn tên khi chấm**, ô này không tìm theo tên thật của ứng viên.
- Trang **Tổng quan** là trang đầu sau khi đăng nhập. Đầu trang có nút **Tạo vị trí** mở thẳng
  hộp thoại tạo vị trí. Ngay dưới là khối hướng dẫn **Bắt đầu từ đây** gồm 3 bước (Tạo vị trí
  tuyển dụng, Nạp CV, Chấm điểm), mở sẵn ở lần đầu và có nút **Thu gọn** / **Mở**:
  - Khi chưa có hồ sơ ứng tuyển nào (`0`), trang hiện đầu trang, khối **Bắt đầu từ đây** và khung
    chờ trống ("Chưa có CV nào để chấm. Mở một vị trí rồi bấm Nạp CV.") cùng nút **Mở vị trí tuyển
    dụng**.
  - Khi đã có hồ sơ, trang hiện 4 ô số liệu của cả đơn vị (**Tổng hồ sơ ứng tuyển**, **Chờ chấm
    điểm** — bấm được để mở màn **Chấm điểm**, **Đang phỏng vấn**, **Đã tuyển**), tiếp đến là danh
    sách **Hồ sơ đang chờ chấm** (có ba bộ lọc **Chờ chấm**, **Có đề xuất AI**, **Điểm cao nhất**
    và nút **Xem tất cả** sang màn **Chấm điểm**), đặt trước hai biểu đồ phân bố giai đoạn và kết
    quả chấm. Hàng đếm lượt AI chỉ hiện khi có lượt đang chạy, đang chờ hoặc gặp lỗi.
- Danh sách tự làm mới mỗi 30 giây và khi bạn quay lại cửa sổ ứng dụng.

### Phiên làm việc

- Một phiên có hiệu lực 12 giờ.
- Tải lại trang (F5) vẫn giữ phiên. Đóng cửa sổ rồi mở lại thì phải đăng nhập lại.
- Phiên cũ vẫn còn trên máy chủ đến khi hết hạn. Mỗi tài khoản có tối đa 10 phiên mở. Khi vượt,
  ứng dụng hiện nút **Đóng phiên cũ nhất và đăng nhập**. Thiết bị đang dùng phiên đó sẽ bị đăng
  xuất ở thao tác tiếp theo.
- Khi quản trị viên đăng xuất tài khoản của bạn từ mục **Các lần đăng nhập**, các phiên bị đóng
  ngay; bạn đăng nhập lại bằng mật khẩu đang dùng.
- Khi quản trị viên **đặt lại mật khẩu** của bạn, mọi phiên đang mở đóng ngay; bạn đăng nhập bằng
  mật khẩu tạm thời rồi bắt buộc đặt mật khẩu mới ở màn **Đổi mật khẩu** trước khi vào ứng dụng.
- Để tự đổi mật khẩu bất cứ lúc nào, mở **Cài đặt** → **Tài khoản của bạn** và bấm **Đổi mật
  khẩu**. Sau khi đổi thành công, các lần đăng nhập khác của tài khoản sẽ tự động đăng xuất.
- Khi phiên hết hạn, bị vô hiệu hóa hoặc bị đổi vai trò, ứng dụng hiện "Phiên đã đóng hoặc quyền
  không còn hợp lệ. Đăng nhập lại để tiếp tục."

### Đăng xuất

1. Bấm biểu tượng **Đăng xuất** cạnh nút tài khoản, ở cuối thanh bên.
2. Hộp thoại "Đăng xuất?" nhắc rằng bạn sẽ cần tên đăng nhập và mật khẩu để vào lại.
3. Bấm **Đăng xuất** để thoát, hoặc **Ở lại**.

Phiên trên máy được đóng ngay. Khi đăng xuất, ứng dụng xóa đường dẫn đang mở để người đăng nhập
sau không mở lại bản ghi của bạn.

---

## 4. Vai trò và quyền

Có hai vai trò: **Nhân viên tuyển dụng** và **Quản trị viên**. Hai vai trò có cùng quyền nghiệp
vụ. Quản trị viên có thêm quyền quản lý tài khoản, chính sách và xóa dữ liệu.

| Việc                                                                                 | Nhân viên tuyển dụng | Quản trị viên |
| ------------------------------------------------------------------------------------ | -------------------- | ------------- |
| Xem, thêm, sửa, lưu trữ, khôi phục công ty, vị trí, JD                               | Có                   | Có            |
| Xóa vĩnh viễn công ty và mọi thứ bên trong                                           | Không                | Có            |
| Soạn và duyệt bộ tiêu chí, dùng trợ lý AI soạn bộ tiêu chí                           | Có                   | Có            |
| Thêm, sửa, gỡ ứng viên, gia hạn đồng ý, rút lại đồng ý, tải CV                       | Có                   | Có            |
| Tạo hồ sơ ứng tuyển, chuyển giai đoạn                                                | Có                   | Có            |
| Mở lại hồ sơ "Đã tuyển" hoặc "Không tiếp tục" về "Đã nhận"                           | Không                | Có            |
| Nạp CV, xem thứ tự theo tiêu chí mới, chấm điểm, chạy AI, kiểm công bằng             | Có                   | Có            |
| So sánh, báo cáo, tải CSV, in hoặc lưu PDF                                           | Có                   | Có            |
| Quản lý tài khoản nhân viên                                                          | Không                | Có            |
| Tạo hoặc gia hạn chính sách riêng tư mặc định                                        | Không                | Có            |
| Xem danh sách "Hồ sơ hết hạn đồng ý", xóa vĩnh viễn dữ liệu ứng viên (từng người/lô) | Không                | Có            |
| Nhắn tin hỗ trợ, đọc thông báo chung                                                 | Có                   | Có            |
| Đăng, lưu trữ, xóa thông báo chung; xóa tin nhắn                                     | Không                | Có            |
| Tải, nhập, kiểm tra mô hình AI; sao lưu và khôi phục                                 | Không                | Có            |

Không có bước duyệt riêng theo vai trò. Người bấm duyệt bộ tiêu chí được ghi lại là người duyệt.

---

## 5. Tài khoản nhân viên (quản trị viên)

Mở **Cài đặt**, khối **Tài khoản nhân viên**. Chỉ quản trị viên thấy khối này; nhân viên tuyển
dụng thấy câu "Tài khoản và vai trò do quản trị viên quản lý." trong khối **Tài khoản của bạn**.

Bảng có các cột **Tên đăng nhập**, **Tên hiển thị** (hiện "Chưa đặt" nếu để trống), **Vai trò**,
**Trạng thái** ("Đang đăng nhập" kèm thời điểm bắt đầu, "Đã đăng xuất" kèm lần gần nhất trong 7
ngày qua, "Chưa đăng nhập" khi không có lần nào trong 7 ngày qua, hoặc "Đã vô hiệu hóa") và
**Thao tác** (**Chỉnh sửa**, **Các lần đăng nhập**, **Đặt lại mật khẩu**). Mỗi lần tải 25 tài
khoản; bấm **Tải thêm tài khoản** để xem tiếp.

### Thêm tài khoản

1. Bấm **Thêm tài khoản**.
2. Nhập **Tên đăng nhập** (1–64 ký tự, cùng quy tắc như tên quản trị viên). Ô này tự đổi
   chữ hoa thành chữ thường.
3. Nếu muốn, nhập **Tên hiển thị (không bắt buộc)**: tối đa 80 ký tự, một dòng. Tên này hiện ở nút
   tài khoản, Cài đặt, bảng tài khoản và hộp thoại **Nhắn cho nhân viên**; các mục khác vẫn hiện
   tên đăng nhập. Để trống thì ứng dụng hiện tên đăng nhập.
4. Chọn **Vai trò**: **Quản trị viên** hoặc **Nhân viên tuyển dụng**.
5. Nhập **Mật khẩu ban đầu** (15–128 ký tự).
6. Bấm **Lưu tài khoản**. Thành công hiện "Đã tạo tài khoản. Nhân viên đăng nhập trên máy này."
7. Báo tên đăng nhập và mật khẩu ban đầu cho người dùng bằng kênh an toàn.

### Sửa tên hiển thị, vai trò hoặc vô hiệu hóa

1. Bấm **Chỉnh sửa** ở dòng của tài khoản.
2. Sửa **Tên hiển thị** (xóa trắng để quay về tên đăng nhập), đổi **Vai trò**, hoặc bỏ chọn ô
   **Cho phép đăng nhập** để vô hiệu hóa.
3. Khi vô hiệu hóa, đánh dấu thêm ô **Xác nhận vô hiệu hóa tài khoản này**.
4. Bấm **Lưu tài khoản**. Thành công hiện "Đã cập nhật tài khoản."

Để kích hoạt lại tài khoản đã vô hiệu hóa, bấm **Chỉnh sửa**, đánh dấu ô **Cho phép đăng nhập**,
rồi bấm **Lưu tài khoản**.

Đổi vai trò hoặc trạng thái sẽ đóng mọi phiên đang mở của người đó; họ phải đăng nhập lại. Chỉ
đổi tên hiển thị thì không đóng phiên nào.

Ở dòng của chính mình, bạn chỉ đổi được tên hiển thị ("Bạn chỉ đổi được tên hiển thị của chính
mình."); ô vai trò và trạng thái bị khóa.

### Đặt lại mật khẩu

Dùng khi một nhân viên quên mật khẩu hoặc mật khẩu bị lộ.

1. Bấm **Đặt lại mật khẩu** ở dòng của tài khoản. Nút này không có ở dòng của chính bạn.
2. Nhập **Mật khẩu mới** và **Nhập lại mật khẩu mới** (15–128 ký tự theo chính sách hiện tại).
   Nút **Hiện mật khẩu** / **Ẩn mật khẩu** cho xem lại hai ô.
3. Bấm **Đặt lại mật khẩu**. Thành công hiện "Đã đặt lại mật khẩu và đăng xuất …."
4. Báo mật khẩu mới cho người đó qua kênh an toàn. Ứng dụng không hiện lại mật khẩu.

Mọi phiên đang mở của người đó đóng ngay. Nếu hiện "Tài khoản đã thay đổi. Tải lại danh sách rồi
mở lại hộp thoại.", có người vừa sửa tài khoản này: đóng hộp thoại, tải lại danh sách rồi làm lại.

Cần biết trước khi đặt lại:

- Ở lần đăng nhập tiếp theo, người được đặt lại sẽ bắt buộc phải tự đặt mật khẩu mới trước khi sử
  dụng ứng dụng. Nhật ký ghi ai đã đặt lại cho ai và lúc nào.
- Một quản trị viên đặt lại được mật khẩu của quản trị viên khác. Hộp thoại nhắc thêm khi tài
  khoản được đặt lại là quản trị viên: chỉ đặt lại khi họ không đăng nhập được, và báo cho họ biết.
- Tài khoản đang bị vô hiệu hóa vẫn đặt lại được mật khẩu, và vẫn bị vô hiệu hóa: người đó chưa
  đăng nhập được cho tới khi bạn kích hoạt lại.
- Lần đặt lại xóa số lần đăng nhập đã thử của tên đăng nhập đó, nên người đó đăng nhập được bằng
  mật khẩu mới ngay, kể cả khi trước đó có người thử mật khẩu cũ nhiều lần.

### Các lần đăng nhập và đăng xuất từ xa

1. Bấm **Các lần đăng nhập** ở dòng của tài khoản. Hộp thoại liệt kê các lần đăng nhập đang mở
   trước, sau đó các lần đã kết thúc hoặc hết hạn trong 7 ngày qua, với cột **Bắt đầu**,
   **Hết hạn**, **Trạng thái** và **Thao tác**.
2. Trạng thái là "Đang mở", "Đã hết hạn", "Lần đăng nhập bạn đang dùng" hoặc "Đã kết thúc" kèm lý
   do ("Đăng xuất", "Quản trị viên đăng xuất", "Đặt lại mật khẩu", "Đổi mật khẩu", "Đổi vai trò
   hoặc trạng thái", "Thay bằng lần đăng nhập mới", "Khôi phục bản sao lưu").
3. Bấm **Đăng xuất lần này** ở một lần đăng nhập đang mở để đóng riêng lần đó, hoặc **Đăng xuất
   khỏi mọi nơi** (rồi bấm xác nhận) để đóng mọi lần đăng nhập đang mở của người đó. Người đó phải
   đăng nhập lại.
4. Bấm **Tải lại** để xem danh sách mới nhất.

Ứng dụng không ghi địa chỉ mạng, tên máy hay thời điểm dùng gần nhất của phiên. Lần đăng nhập bạn
đang dùng không có nút đăng xuất ở đây; hãy dùng **Đăng xuất**.

### Không làm được

- Đổi tên đăng nhập ("Tên đăng nhập không thể thay đổi.").
- Tự đặt lại mật khẩu khi đã quên. Bạn tự đổi được mật khẩu của chính mình khi nhớ mật khẩu hiện
  tại (**Cài đặt** → **Tài khoản của bạn** → **Đổi mật khẩu**). Nếu đơn vị chỉ có một quản trị
  viên và người này quên mật khẩu thì không lấy lại được trong ứng dụng; nên có ít nhất hai quản
  trị viên.
- Xóa tài khoản.
- Tự đổi vai trò hoặc vô hiệu hóa tài khoản của chính mình.
- Vượt 100 tài khoản. Tài khoản đã vô hiệu hóa vẫn được tính vào con số này. Vì vậy vô hiệu hóa
  một tài khoản không giải phóng chỗ. Khi đã đầy, dùng lại một tài khoản đã vô hiệu hóa: đổi tên
  hiển thị, đặt lại mật khẩu rồi kích hoạt lại.

---

## 6. Công ty

Mở mục **Công ty**.

### Tìm và xem

- Gõ vào ô **Tìm theo tên hoặc địa điểm** (tối đa 120 ký tự) rồi bấm **Tìm**.
- Đánh dấu **Gồm công ty đã lưu trữ** để thấy cả công ty đã lưu trữ.
- Mỗi trang 20 công ty; dùng **Về trang đầu**, **Trang trước** và **Trang tiếp**.
- Trong trang chi tiết công ty có thẻ **Nhu cầu tuyển dụng** (nút **Xem vị trí tuyển dụng**) và
  mục **Vị trí tuyển dụng** liệt kê các vị trí của công ty đó kèm trạng thái sẵn sàng nhận CV; bấm
  vào tên một vị trí hoặc nút **Mở màn Vị trí** để mở thẳng màn **Vị trí tuyển dụng**.

### Thêm hoặc sửa công ty

1. Bấm **Thêm công ty** (hoặc **Sửa công ty** trong trang chi tiết).
2. Nhập **Tên công ty** (bắt buộc, tối đa 200 ký tự).
3. Nhập nếu có: **Văn phòng / địa điểm**, **Email liên hệ**, **Điện thoại liên hệ**.
4. Chọn **Nhân viên phụ trách**. Mặc định khi tạo là "Dùng người tạo công ty". Người phụ trách
   phải là nhân viên đang hoạt động. Nút **Thêm nhân viên** trong hộp thoại chỉ tải thêm tên
   nhân viên vào ô chọn, không tạo nhân viên mới.
5. Bấm **Lưu công ty**. Thành công hiện "Đã tạo công ty." hoặc "Đã cập nhật công ty."

Trùng tên công ty vẫn lưu được. Ứng dụng hiện cảnh báo "Có công ty trùng tên" kèm liên kết tới
từng công ty để bạn kiểm tra.

Khi hai người cùng sửa, ứng dụng hiện khối "Có bản cập nhật mới". Chọn **Tải lại bản mới** để bỏ
bản đang sửa, hoặc **Áp dụng bản sửa của tôi** để ghi đè bằng toàn bộ nội dung trong biểu mẫu.

### Lưu trữ, khôi phục và xóa vĩnh viễn

- Lưu trữ: trong trang chi tiết, bấm **Lưu trữ công ty**, rồi **Lưu trữ**. Công ty rời danh sách
  đang hoạt động; lịch sử và liên kết được giữ. Thao tác bị từ chối khi công ty còn vị trí đang
  hoạt động. Hãy lưu trữ các vị trí trước.
- Công ty đã lưu trữ không sửa được và không tạo được vị trí mới.
- Khôi phục: mở công ty đã lưu trữ, bấm **Khôi phục công ty**, rồi **Xác nhận khôi phục công
  ty**. Các vị trí không được khôi phục theo; bạn khôi phục từng vị trí.
- **Xóa vĩnh viễn (chỉ quản trị viên)**: xóa được cả công ty đang hoạt động lẫn đã lưu trữ, kể cả
  công ty đã có vị trí tuyển dụng và dữ liệu bên trong. Thao tác không thể hoàn tác.
  - **Xóa một công ty**: mở trang chi tiết công ty, bấm **Xóa vĩnh viễn công ty**.
  - **Chọn nhiều công ty để xóa**: trên danh sách **Công ty**, đánh dấu ô chọn ở từng dòng hoặc ô
    **Chọn cả trang** ở đầu bảng. Khi kết quả có nhiều trang, dải công cụ hiện thêm nút **Chọn tất
    cả {n} kết quả**; bấm **Bỏ chọn** nếu muốn chọn lại. Xong, bấm **Xóa {n} công ty**.
  - Trong hộp thoại **Xóa vĩnh viễn công ty** (hoặc **Xóa vĩnh viễn {n} công ty**), ứng dụng đếm
    và liệt kê mục **Sẽ bị xóa:**: số vị trí tuyển dụng (cùng mô tả công việc và bộ tiêu chí), hồ
    sơ ứng tuyển vào các vị trí đó, hồ sơ đã được chấm điểm, đề xuất của AI, lượt sàng lọc, tin
    nhắn có gắn các hồ sơ này và lịch sử thay đổi của công ty. Nếu công ty chưa có vị trí nào, hộp
    thoại thông báo riêng điều đó.
  - Ứng viên, tệp CV và hồ sơ của họ ở công ty khác vẫn được giữ lại. Nếu có ứng viên chỉ ứng
    tuyển vào công ty (hoặc các công ty) đang xóa, hộp thoại hiện thêm ô tùy chọn **Xóa luôn {n}
    ứng viên chỉ ứng tuyển vào công ty này** (hoặc **Xóa luôn {n} ứng viên chỉ ứng tuyển vào các
    công ty này**). Đánh dấu ô này sẽ xóa cả tệp CV, thông tin liên hệ và điểm của những người đó
    (chạy theo 2 bước: **Bước 1 trên 2: xóa ứng viên**, rồi **Bước 2 trên 2: xóa công ty**); người
    có hồ sơ ở công ty khác không bị xóa.
  - Nếu đang có lượt nạp CV chạy, ứng dụng không cho xóa ("Đang nạp CV vào một lượt sàng lọc. Đợi
    nạp xong rồi xóa công ty."); hãy chờ nạp xong rồi xóa.
  - Gõ `XÓA` (hoa hay thường; `XOÁ` hoặc `XOA` cũng được) vào ô **Nhập XÓA để xác nhận**, rồi bấm **Xóa công ty**
    (hoặc **Xóa {n} công ty**). Nếu dữ liệu vừa thay đổi trong lúc bạn xem, ứng dụng tải lại số
    liệu và yêu cầu xem lại rồi xác nhận lại.
  - Khi xóa nhiều mục hoặc xóa 2 bước, bạn có thể bấm **Dừng** rồi bấm **Tiếp tục xóa** để làm
    tiếp phần còn lại. Các bản sao lưu tạo trước khi xóa vẫn còn dữ liệu này.

---

## 7. Vị trí tuyển dụng và JD

Mở mục **Vị trí tuyển dụng** để thấy danh sách tất cả vị trí của mọi công ty. Bấm vào tên một vị
trí để mở chi tiết vị trí đó (và danh sách vị trí của cùng công ty ở cột trái; bấm **Tất cả vị
trí** để quay về danh sách chung). Bạn cũng có thể mở thẳng từ mục **Vị trí tuyển dụng** trong
trang chi tiết công ty.

Một vị trí có ba tab: **Mô tả**, **Tiêu chí**, **Hồ sơ**.

### Tìm vị trí

- Trên danh sách **Vị trí tuyển dụng**: gõ tên vị trí hoặc tên công ty vào ô **Tìm theo tên vị trí
  hoặc tên công ty** rồi bấm **Tìm**; đánh dấu **Gồm vị trí đã lưu trữ** để thấy cả vị trí đã lưu
  trữ; dùng **Trang trước** và **Trang tiếp** để chuyển trang.
- Khi đang mở vị trí của một công ty: cột trái có ô tìm theo tên vị trí, ô **Gồm vị trí đã lưu
  trữ** (cần đánh dấu trước khi khôi phục một vị trí). Khi danh sách dài hơn một trang, nút **Trang
  đầu** và **Trang tiếp** hiện ở cuối cột.

### Tạo vị trí

Bấm **Tạo vị trí** (trên màn **Vị trí tuyển dụng**, trong trang vị trí của một công ty hoặc đầu
trang **Tổng quan**). Bạn chỉ cần chọn công ty, nhập tên vị trí và mô tả công việc:

1. Chọn **Công ty khách hàng**. Khi mở từ một công ty thì công ty đó đã chọn sẵn (bấm **Đổi** nếu
   muốn chọn công ty khác); hoặc bấm **+ Thêm công ty mới** để nhập **Tên công ty** (và **Văn
   phòng / địa điểm** nếu có) ngay tại đây.
2. Nhập **Tên vị trí tuyển dụng** (bắt buộc).
3. Dán JD vào **Nội dung mô tả công việc (JD)**, hoặc để trống để bổ sung sau.
4. Khi có nội dung JD, ô **Quyền sử dụng JD** được điền sẵn câu mặc định (sửa nếu khách hàng nêu
   điều kiện sử dụng khác). Ứng dụng sẽ tự động duyệt JD và ghi JD làm nguồn tham khảo đã duyệt
   trong cùng một lần bấm. Mở **Nâng cao** nếu cần sửa **Nguồn JD** hoặc **Tính số năm kinh nghiệm
   đến ngày**.
5. Bấm **Tạo vị trí**. Tạo xong, ứng dụng mở thẳng tab **Tiêu chí** để bạn soạn bộ tiêu chí ngay.

Ứng dụng lưu lần lượt công ty, vị trí, JD rồi nguồn. Mất kết nối giữa chừng thì phần đã lưu được
giữ; ứng dụng hiện nút tiếp tục hoặc thử lại đúng bước còn thiếu (**Tiếp tục tạo vị trí**, **Thử
lại tạo vị trí**, **Tiếp tục lưu JD**, **Thử lại lưu JD**, **Thử lại ghi nguồn**) hoặc **Bắt đầu
lại từ đầu** mà không tạo trùng.

### Sửa tên, lưu trữ và khôi phục vị trí

1. Để đổi tên, bấm **Sửa tên**, sửa ô **Tên vị trí để sửa** rồi bấm **Lưu tên**.
2. Để lưu trữ, bấm **Lưu trữ vị trí**, rồi **Xác nhận lưu trữ vị trí** (hoặc **Giữ vị trí hoạt
   động**). Vị trí ngừng nhận chỉnh sửa; lịch sử được giữ.
3. Để khôi phục, bấm **Khôi phục vị trí**, rồi **Xác nhận khôi phục vị trí**. Công ty phải được
   khôi phục trước.

### Soạn JD

JD không sửa tại chỗ. Mỗi lần lưu tạo một phiên bản mới, và phiên bản đó trở thành JD đang dùng,
kể cả khi chỉ lưu nháp.

1. Trong tab **Mô tả**, nếu vị trí đã có JD hiện tại, bấm **Sửa JD** để mở khối **Soạn phiên bản
   JD mới** (hoặc mở **JD đã lưu và lịch sử** và bấm **Soạn bản mới từ JD {n}**).
2. Nhập **Nội dung JD** (bắt buộc, tối đa 20000 ký tự).
3. Mở **Nâng cao** nếu cần sửa **Nguồn JD** (mặc định "Nhân viên nhập trực tiếp") hoặc **Tính số
   năm kinh nghiệm đến ngày**.
4. Bấm **Lưu nháp JD** hoặc **Duyệt JD mới**.

> **Lưu JD mới làm vị trí mất bộ tiêu chí hiện hành.** Nếu vị trí đã có bộ tiêu chí hiện hành,
> ứng dụng cảnh báo trước. Sau khi bấm **Vẫn lưu nháp JD** hoặc **Vẫn duyệt JD mới**, vị trí không
> nhận hồ sơ ứng tuyển mới cho tới khi bạn duyệt một bộ tiêu chí theo JD mới. Bấm **Giữ JD hiện
> tại** nếu chưa muốn đổi. Hồ sơ ứng tuyển đã tạo vẫn giữ JD và bộ tiêu chí đã ghim.

### Nguồn tham khảo (nâng cao)

Mỗi tiêu chí phải gắn với ít nhất một nguồn đã duyệt. Khi tạo vị trí kèm JD, ứng dụng đã tự ghi JD
làm nguồn đã duyệt. Nếu bạn thêm JD sau ở tab **Mô tả**, cuối tab **Tiêu chí** có sẵn khung **Dùng
JD đã duyệt làm nguồn** để tạo nhanh trong một lần bấm.

Chỉ khi cần thêm tài liệu ngoài JD, mở mục gập **Nâng cao: nguồn tham khảo** ở cuối tab **Tiêu
chí**:

1. Nhập **Tên nguồn**, **Nội dung nguồn**, **Xuất xứ nguồn**, **Giấy phép / quyền sử dụng** (cả
   bốn ô bắt buộc, mỗi ô tối đa 4000 ký tự).
2. Bấm **Lưu nháp nguồn** hoặc **Duyệt nguồn mới**. Để sửa nguồn đã có, bấm **Soạn bản nguồn
   mới**.

### Khi nào vị trí nhận hồ sơ

Vị trí nhận hồ sơ ứng tuyển khi JD đang dùng đã được duyệt và có bộ tiêu chí đã duyệt theo đúng JD
đó. Danh sách vị trí hiện nhãn **Nhận được CV**, **Chưa nhận được CV** hoặc **Đã lưu trữ**. Đầu
trang chi tiết vị trí ghi rõ bước còn thiếu kèm nút chuyển nhanh (**Duyệt mô tả công việc**,
**Soạn bộ tiêu chí**, hoặc **Nạp CV** khi đã sẵn sàng).

---

## 8. Bộ tiêu chí

Quy tắc chấm: mức 1 đến 5; thiếu bằng chứng trong CV thì để mức **Chưa rõ**, không tính là 0. Nếu tiêu
chí có trọng số lớn hơn 0 còn "Chưa rõ" thì chưa có tổng điểm. Tổng trọng số phải đúng 100. Hệ
thống tính tổng điểm từ mức nhân viên đã chấm.

Trong tab **Tiêu chí**, bạn có ba cách để bắt đầu một bộ tiêu chí: để AI soạn bản nháp rồi sửa và
duyệt, dùng lại bộ tiêu chí của một vị trí khác, hoặc tự soạn từ đầu.

### Cách 1: để AI soạn bộ tiêu chí rồi người duyệt

Khung **Trợ lý AI soạn bộ tiêu chí** mở sẵn ở đầu tab **Tiêu chí** (vị trí cần đã có JD trước).
AI chỉ soạn bản nháp để bạn sửa; AI không lưu và không duyệt bộ tiêu chí.

1. Kiểm tra ô **Yêu cầu tuyển dụng (ví dụ: kỹ năng, kinh nghiệm, điều bắt buộc)**. Ô điền sẵn
   "Soạn bộ tiêu chí theo mô tả công việc."; bạn có thể giữ nguyên hoặc bổ sung kỹ năng, kinh
   nghiệm, điều bắt buộc (tối đa 1500 ký tự). Nếu vị trí có từ 2 nguồn đã duyệt trở lên, mở
   **Nâng cao** nếu muốn chọn bớt nguồn gắn cho bản nháp.
2. Bấm **Để AI soạn** và chờ. Ứng dụng hiện "Đang chờ lượt AI, còn {n} việc trước." rồi "AI đang
   soạn bản nháp; việc này có thể mất vài phút."
3. Khi xong, bản nháp có nhãn **Đề xuất AI — cần duyệt**, kèm số tiêu chí, tổng trọng số, ghi chú
   của AI và cảnh báo. Ứng dụng tự đưa bản nháp vào biểu mẫu **Soạn bộ tiêu chí** (nếu muốn đưa
   lại sau khi sửa, bấm **Đưa vào biểu mẫu** hoặc **Đưa lại vào biểu mẫu**). Khi biểu mẫu mở ra,
   khung trợ lý thu gọn thành **Mở lại trợ lý** / **Thu gọn trợ lý**.
4. Muốn AI chỉnh thêm, mở lại trợ lý, nhập vào **Yêu cầu chỉnh bản nháp** và bấm **Gửi yêu cầu
   chỉnh**. Mỗi cuộc trao đổi gửi tối đa 6 yêu cầu; sau đó bấm **Bắt đầu cuộc trao đổi mới**.
5. Đọc và sửa từng tiêu chí, trọng số (trọng số AI gợi ý chưa có xác nhận của khách hàng), nguồn
   và chính sách khuyến nghị trong biểu mẫu, rồi lưu và duyệt như bên dưới.

Bản nháp của trợ lý chỉ được giữ tạm 30 phút. Quá hạn thì gửi lại yêu cầu. Nếu trợ lý AI chưa sẵn
sàng trên máy, ứng dụng báo "Trợ lý AI chưa sẵn sàng. Bạn vẫn soạn bộ tiêu chí được." và đưa nút
tự soạn lên trên.

### Cách 2: dùng lại bộ tiêu chí của vị trí khác

Dùng khi bạn muốn bắt đầu từ bộ tiêu chí đã duyệt của một vị trí tương tự (vị trí đang mở cần đã
có JD trước):

1. Trong tab **Tiêu chí**, bấm **Dùng lại bộ tiêu chí của vị trí khác**.
2. Trong hộp thoại **Dùng lại bộ tiêu chí của vị trí khác**, tìm và chọn công ty ở ô **Tìm công
   ty** (mặc định là công ty của vị trí đang mở; danh sách gồm cả công ty và vị trí đã lưu trữ).
3. Tìm và chọn một vị trí đã có bộ tiêu chí hiện hành ở **Tìm vị trí để chép** để xem trước danh
   sách tiêu chí và trọng số.
4. Bấm **Đưa vào biểu mẫu**.
   - Ứng dụng chép: tên tiêu chí, yêu cầu, các mức, cách ghi nhận bằng chứng, trọng số, điều kiện
     bắt buộc và chính sách khuyến nghị.
   - Ứng dụng **không** chép: mô tả công việc, nguồn, tên bộ tiêu chí và mã cấu hình chấm điểm
     (biểu mẫu dùng JD và nguồn của vị trí đang mở).
5. Các tiêu chí vừa chép hiện nhãn **Chưa xem** để nhắc bạn mở đọc và chỉnh cho đúng vị trí này.
   Nếu chép từ công ty khác, bỏ mọi chỗ nhắc tên hoặc thông tin riêng của công ty cũ trước khi lưu
   và duyệt.

### Cách 3: tự soạn hoặc sửa trong biểu mẫu

Để tự soạn từ đầu, bấm **Tự soạn, không dùng AI**. Nếu vị trí đang có bản nháp dở, bấm **Tiếp tục
bản nháp {n}**. Để dựa trên bản cũ, mở **Bộ tiêu chí đã lưu và lịch sử** và bấm **Soạn bản mới từ
bộ tiêu chí {n}**.

1. Nhập **Tên bộ tiêu chí**. Mặc định bộ tiêu chí gắn với mô tả công việc (JD) đang dùng của vị
   trí (nếu đang gắn bản cũ, bấm **Dùng JD bản {n} đang dùng**; để đổi sang bản khác, mở mục
   **Nâng cao** ở đầu biểu mẫu và chọn **JD được tham chiếu**). Bản JD được chọn phải đã duyệt và
   là bản hiện hành thì vị trí mới nhận hồ sơ.
2. Chọn cách đặt trọng số cho các tiêu chí:
   - **Mức quan trọng** (mặc định): chọn mức cho từng tiêu chí theo tỉ lệ 3 : 2 : 1 — **Rất quan
     trọng** (tỉ lệ 3), **Quan trọng** (tỉ lệ 2), **Có thì tốt** (tỉ lệ 1), hoặc **Chỉ để tham
     khảo (không tính điểm)** (trọng số 0). Phần mềm tự quy đổi ra phần trăm trọng số có tổng đúng 100. Lưu ý tiêu chí **Có thì tốt** vẫn có trọng số lớn hơn 0 nên nếu còn "Chưa rõ" thì hồ sơ
     chưa có điểm tổng; yêu cầu chỉ để tham khảo thì chọn **Chỉ để tham khảo (không tính điểm)**.
   - **Nhập trọng số cụ thể**: bấm nút **Nhập trọng số cụ thể** để tự điền ô **Trọng số (%)** của
     từng tiêu chí (dùng dấu phẩy hoặc dấu chấm cho phần thập phân). Tổng các trọng số phải đúng
     100; hệ thống không tự điều chỉnh. Bấm **Dùng mức quan trọng** để quay lại cách chọn mức.
3. Bấm **Thêm tiêu chí** (tối đa 20). Với mỗi tiêu chí (có thể mở hoặc thu gọn từng dòng), điền:
   - **Tên tiêu chí** (mã tiêu chí được tạo tự động).
   - **Mức quan trọng** (hoặc **Trọng số (%)** khi đang nhập trọng số cụ thể).
   - **Điều kiện bắt buộc**: **Không có điều kiện bắt buộc**, **Phải có bằng chứng** hoặc **Phải
     đạt mức tối thiểu** (khi đó chọn **Mức bắt buộc tối thiểu** từ 1 đến 5).
   - **Yêu cầu công việc**.
   - **Tìm bằng chứng ở đâu trong CV** (điền sẵn câu hướng dẫn mặc định, có thể sửa).
   - **Mô tả mức 1** đến **Mô tả mức 5**: mỗi mức một mô tả cụ thể, không trùng nhau.
   - Mở mục **Nâng cao** của tiêu chí để chọn **Nguồn của tiêu chí** (đánh dấu các nguồn đã duyệt;
     khi vị trí có đúng một nguồn đã duyệt, ứng dụng chọn sẵn) và bật **Dùng các khoảng thời lượng
     theo tháng** nếu tiêu chí đo theo thời gian.
   - Dùng **Đưa lên** để đổi thứ tự, **Bỏ tiêu chí** để bỏ.
4. Kiểm tra khối **Chính sách khuyến nghị**. Mặc định có ba ngưỡng đơn giản: dưới 2,5 là **Loại**,
   từ 2,5 là **Xem xét**, từ 3,75 là **Tuyển**, và **Khi không đạt điều kiện bắt buộc** là
   **Khuyến nghị xem xét**.
   - Muốn đổi, bấm **Đổi ngưỡng** để sửa **Từ điểm này là Xem xét**, **Từ điểm này là Tuyển** (lớn
     hơn 1, nhỏ hơn 5, và ngưỡng Tuyển cao hơn ngưỡng Xem xét) và **Khi không đạt điều kiện bắt
     buộc** (**Khuyến nghị loại** hoặc **Khuyến nghị xem xét**).
   - Với bộ tiêu chí cũ có nhiều khoảng tùy chỉnh, bạn có thể bấm **Dùng ba ngưỡng mặc định**, hoặc
     bấm **Bỏ khoảng {n}** và thêm khoảng mới trong **Thêm khoảng khuyến nghị** (phủ kín liên tục
     từ 1 đến 5 và có đủ **Tuyển**, **Xem xét**, **Loại**).

**Khi khách hàng chỉ đưa yêu cầu chung, không nêu trọng số:** đưa các yêu cầu bắt buộc phải có vào
**Điều kiện bắt buộc** (không tăng mức quan trọng cho chúng), các tiêu chí còn lại để cùng mức
**Quan trọng** để chia đều trọng số (ứng dụng hiện lời nhắc hỏi lại khách hàng). Sau đó hỏi lại
khách hàng; nếu khách hàng bổ sung mức ưu tiên, soạn và duyệt một phiên bản bộ tiêu chí mới.

Không dùng thuộc tính được bảo vệ (giới tính, tôn giáo, chủng tộc, tình trạng hôn nhân, tuổi,
ngày sinh…) làm tiêu chí. Máy chủ chỉ tự chặn khi tên hoặc yêu cầu công việc của tiêu chí chứa
một số cụm từ cố định (ví dụ "giới tính", "tuổi ứng viên", "ngày sinh"). Khi đó ứng dụng báo
"Không dùng thuộc tính được bảo vệ làm tiêu chí tuyển dụng." Các cách viết khác không bị phát
hiện. Bạn phải tự kiểm tra khi đánh dấu xác nhận cảnh báo.

### Duyệt bộ tiêu chí

1. Bấm **Lưu nháp bộ tiêu chí** để lưu dở và xem **Kết quả kiểm tra** (hoặc bấm thẳng
   **Duyệt bộ tiêu chí mới** khi đã sẵn sàng).
2. Dòng báo lỗi phải sửa (bấm **Mở “…”** để nhảy tới đúng tiêu chí). Dòng cảnh báo có ô
   đánh dấu xác nhận, ví dụ "Tôi đã đọc và kiểm tra nội dung của {n} tiêu chí." Đọc kỹ và đánh dấu
   đủ mọi ô xác nhận. Sửa nội dung tiêu chí sẽ bỏ các dấu đã đánh.
3. Bấm **Duyệt bộ tiêu chí mới**. Phiên bản này trở thành bộ tiêu chí hiện hành ngay. Khi tổng
   trọng số khác 100, JD hoặc nguồn còn là bản nháp, hoặc vị trí chưa có nguồn đã duyệt, nút duyệt
   bị khóa kèm lý do (ví dụ nhắc bấm **Dùng JD đã duyệt làm nguồn** ở cuối tab **Tiêu chí**).

Nếu chưa đủ điều kiện, ứng dụng hiện "Chưa duyệt được. Sửa các mục trong “Kết quả kiểm tra” rồi
bấm duyệt lại."

### Phiên bản

- Mỗi lần lưu tạo một phiên bản mới. Không có chức năng xóa hay bỏ duyệt một phiên bản. Các phiên
  bản bộ tiêu chí đã duyệt trước đó vẫn giữ nguyên trọng số và kết quả đã chấm.
- Muốn thay đổi bộ tiêu chí đang dùng, bạn soạn và duyệt một phiên bản mới. Hồ sơ ứng tuyển cũ
  vẫn giữ phiên bản đã ghim. Để AI xếp lại các hồ sơ cũ theo bộ mới, dùng **Xem thứ tự theo tiêu
  chí mới** (xem [mục 12](#xem-thứ-tự-theo-bộ-tiêu-chí-mới)).
- Nếu người khác lưu trước, ứng dụng hiện "Bộ tiêu chí đã có phiên bản mới. Chọn “Tải lại” rồi đối
  chiếu bản sửa." Bấm **Tải lại**, hoặc **Áp dụng lại**.
- Khi còn nội dung chưa lưu mà bạn chọn vị trí khác, ứng dụng hỏi "Nội dung chưa lưu. Bạn muốn
  rời phần đang sửa?" Chuyển sang mục khác ở thanh bên hoặc bấm **Tất cả vị trí** thì không có câu
  hỏi này: ứng dụng giữ nội dung đang soạn và hiện lại khi bạn quay về công ty đó. Đăng xuất, tải
  lại trang hoặc đóng ứng dụng thì nội dung chưa lưu bị mất, nên hãy lưu nháp trước.

---

## 9. Ứng viên

### Trước khi thêm ứng viên

Mỗi ứng viên phải gắn với năm chính sách: nguồn, đồng ý, lưu giữ, xóa dữ liệu và tài nguyên.
Ứng dụng tự tạo (và gia hạn) chúng mỗi khi quản trị viên đăng nhập. Nhân viên tuyển dụng không tự
tạo được, nên quản trị viên phải đăng nhập ít nhất một lần trước. Nếu **Cài đặt** báo "Chưa tạo
được chính sách mặc định nên chưa thêm được ứng viên.", quản trị viên bấm **Thử lại**
(hoặc **Tạo hoặc gia hạn chính sách**, xem [mục 18](#18-cài-đặt)).

Trên trang danh sách **Ứng viên**, góc phải có hai nút: **Nạp CV** (đưa một hoặc nhiều tệp CV vào
một vị trí, xem [mục 12](#12-nạp-cv)) và **Thêm ứng viên không có CV** (nhập tay một ứng viên).
Hai nút này chỉ có ở trang danh sách **Ứng viên**, không có bên trong một hồ sơ ứng viên.

### Thêm ứng viên không có CV

1. Mở mục **Ứng viên**, bấm **Thêm ứng viên không có CV**. Hộp thoại **Thêm ứng viên** mở ra.
2. Nhóm **Danh tính và liên hệ**: nhập **Họ và tên** (bắt buộc), **Email** và/hoặc **Số điện
   thoại**. Cần ít nhất email hoặc số điện thoại.
3. Nhóm **Nguồn hồ sơ**:
   - Chọn **CV này từ đâu có?**: **Nhân viên tự nhập**, **Ứng viên tự gửi** hoặc **Có người giới
     thiệu**. Ô này phải tự chọn (không chọn sẵn). Khi bạn chọn một mục, ô mô tả nguồn bên dưới tự
     điền sẵn câu gợi ý để bạn sửa nếu muốn. Nếu đổi **Chính sách nguồn** sang bản khác, loại nguồn
     đang chọn được giữ nguyên nếu bản mới vẫn cho phép (chỉ phải chọn lại nếu bản mới không cho
     phép loại đó).
   - Kiểm tra hoặc sửa **Ghi rõ thêm về nguồn** (bắt buộc, tối đa 2000 ký tự). Đây là lời ghi nhận,
     chưa xác minh độc lập.
4. Nhóm **Chính sách và đồng ý**:
   - Năm chính sách (**Chính sách nguồn**, **Chính sách đồng ý**, **Chính sách lưu giữ**, **Chính
     sách xóa dữ liệu**, **Chính sách tài nguyên**) tự chọn sẵn bản còn hạn lâu nhất và gập gọn
     thành một dòng. Bấm **Xem hoặc đổi chính sách** (hoặc **Thu gọn chính sách**) nếu cần xem chi
     tiết hoặc đổi sang bản khác.
   - Chọn **Được dùng hồ sơ đến**. Biểu mẫu cho phép tối đa 7 ngày kể từ hôm nay và không quá hạn
     của chính sách đã chọn; mặc định là 6 ngày.
   - Đánh dấu hai ô xác nhận (hai ô này **không bao giờ** được đánh dấu sẵn):
     - "Ứng viên đã đồng ý cho dùng hồ sơ này để tuyển dụng, theo các chính sách ở trên."
     - "Đây là dữ liệu giả để thử phần mềm, không phải người thật."
5. Bấm **Lưu ứng viên**. Thành công hiện "Đã thêm ứng viên. Tiếp theo: tải CV lên." và mở hồ sơ vừa
   tạo.

### Tìm kiếm, phạm vi riêng tư và đồng ý

- Danh sách chỉ hiện "Ứng viên trong phạm vi quyền hiện tại". Khi bạn không được xem tên, dòng
  hiện "Hồ sơ hạn chế truy cập" kèm mã `Hồ sơ #XXXXXXXX`; khi không được xem liên hệ, cột liên hệ
  hiện "Không hiển thị".
- Cột **Đồng ý** và đầu hồ sơ ứng viên hiện trạng thái ("Đang có hiệu lực", "Đã hết hạn", "Đã rút
  lại"). Khi đồng ý đang có hiệu lực, ứng dụng hiện kèm `Đồng ý còn {n} ngày` (hoặc `Đồng ý còn
chưa đến 1 ngày`), đổi màu cảnh báo khi còn từ 2 ngày trở xuống.
- Tìm kiếm (ô **Tìm theo tên hoặc liên hệ**, rồi bấm **Tìm**):
  - Gõ một phần tên, email hoặc số điện thoại sẽ tìm trong các hồ sơ còn đồng ý hiệu lực.
  - Gõ **đúng email hoặc số điện thoại đầy đủ** sẽ ra cả hồ sơ đã hết hạn đồng ý (tên vẫn bị che
    là "Hồ sơ hạn chế truy cập" và liên hệ hiện "Không hiển thị"), để nhân viên mở hồ sơ và gia
    hạn đồng ý.
  - Đánh dấu **Gồm hồ sơ đã gỡ** để thấy cả hồ sơ đã gỡ.
- Dùng **Về trang đầu**, **Trang trước** và **Trang tiếp** để chuyển trang.
- Với quản trị viên, danh sách còn có nút **Xóa** trên từng dòng và các ô chọn để xóa vĩnh viễn
  nhiều ứng viên cùng lúc (xem [mục 17](#17-xóa-dữ-liệu-theo-yêu-cầu-và-hồ-sơ-hết-hạn-đồng-ý)).
- Khi đồng ý hết hạn, hồ sơ hiện "Đồng ý đã hết hạn": liên hệ, nguồn, lịch sử, gợi ý trùng, tài
  liệu CV và hồ sơ ứng tuyển tạm bị ẩn/khóa cho tới khi bạn **Gia hạn đồng ý** (hoặc ghi nhận rút
  đồng ý). Khi đồng ý bị rút, hồ sơ hiện "Đồng ý đã được rút lại" và bị khóa vĩnh viễn. Ứng dụng
  không tự xóa các hồ sơ này; quản trị viên xử lý chúng ở khối **Hồ sơ hết hạn đồng ý** (xem
  [mục 17](#17-xóa-dữ-liệu-theo-yêu-cầu-và-hồ-sơ-hết-hạn-đồng-ý)).

### Hồ sơ ứng viên

Bấm **Xem** ở một dòng để mở **Hồ sơ ứng viên** (bấm **Danh sách ứng viên** để quay lại danh
sách). Trang gồm:

- Đầu hồ sơ: tên ứng viên, trạng thái đồng ý, hạn đồng ý và nút gập **Thông tin phiên bản**.
- **Thông tin hồ sơ**: **Email**, **Số điện thoại**, **CV này từ đâu có?**, **Ghi rõ thêm về
  nguồn**.
- **Tài liệu CV** (xem [mục 10](#10-tải-lên-và-đọc-cv)) và **Vị trí đang ứng tuyển** (xem
  [mục 11](#11-hồ-sơ-ứng-tuyển-và-giai-đoạn)).
- **Liên hệ có thể trùng**.
- Hai mục gập ở cuối trang: **Nguồn và chính sách đã ghi nhận** và **Lịch sử nguồn và hiệu
  chỉnh**.

### Hồ sơ trùng

Phần **Liên hệ có thể trùng** liệt kê tối đa 5 hồ sơ có cùng email ("Trùng email") hoặc cùng số
điện thoại ("Trùng số điện thoại"), trong phạm vi bạn được xem. Hệ thống không tự gộp ứng viên.
Bấm **Xem hồ sơ để rà soát** để kiểm tra từng hồ sơ và tự quyết định.

### Sửa, gia hạn đồng ý, gỡ, đưa lại, rút lại đồng ý

- **Gia hạn đồng ý**: dùng khi ứng viên đồng ý cho giữ và dùng hồ sơ thêm.
  1. Bấm **Gia hạn đồng ý** trong hồ sơ ứng viên.
  2. Nếu hồ sơ đã hết hạn đồng ý, nhập **Email hoặc số điện thoại của ứng viên đã đồng ý** (đúng
     liên hệ đã lưu của người đó, vì tên đang bị che).
  3. Chọn **Đồng ý mới có hiệu lực đến** (tối đa 7 ngày kể từ lúc lưu và không quá hạn các chính
     sách của hồ sơ).
  4. Nhập **Ứng viên đã đồng ý lại bằng cách nào**, đánh dấu ô xác nhận rồi bấm **Gia hạn đồng ý**.
  5. Thành công hiện "Đã gia hạn đồng ý đến …."

  Bạn có thể gia hạn nhiều lần. Nếu hồ sơ có lượt AI từng lỗi vì hết hạn đồng ý, sau khi gia hạn
  cần bấm chạy lại AI. Đồng ý đã rút lại thì không gia hạn được.

  Ứng viên muốn dừng thì bấm **Ứng viên rút lại đồng ý…** trong **Thao tác khác**, kể cả khi đồng
  ý đã hết hạn.

- **Sửa hồ sơ**: chỉ hiện khi hồ sơ chưa có CV, đồng ý còn hiệu lực và hồ sơ chưa gỡ. Mở cùng
  biểu mẫu như khi thêm, cộng ô **Lý do hiệu chỉnh** (bắt buộc, tối đa 1000 ký tự).

  > **Không hoàn tác được.** Lưu hiệu chỉnh chuyển hồ sơ sang bản dữ liệu mới. Hồ sơ ứng tuyển,
  > điểm chấm và đề xuất AI trước đó của ứng viên này không còn hiển thị và không mở lại được trong
  > ứng dụng. Bạn phải đánh dấu ô xác nhận trong khung cảnh báo "Lưu hiệu chỉnh sẽ ẩn CV và hồ sơ
  > ứng tuyển hiện có" mới lưu được.

  Khi hồ sơ đã có CV, không còn nút **Sửa hồ sơ**. Nếu sai tên hoặc thông tin liên hệ, hãy gỡ hồ
  sơ khỏi danh sách rồi nạp lại CV với thông tin đúng (điểm đã chấm không chuyển sang hồ sơ mới).
  Nếu chỉ cần kéo dài thời hạn, dùng **Gia hạn đồng ý**.

- Các thao tác gỡ, đưa lại và rút đồng ý nằm trong phần gập **Thao tác khác**:
  - **Gỡ khỏi danh sách**: nhập **Lý do (không bắt buộc)**, bấm **Gỡ khỏi danh sách**. Lịch sử được
    giữ; thao tác này không xóa dữ liệu riêng tư. Ứng viên đã gỡ không mở được hồ sơ ứng tuyển.
  - **Đưa lại vào danh sách**: nhập **Lý do (không bắt buộc)**, bấm **Đưa lại vào danh sách**. Chỉ
    làm được khi đồng ý, chính sách và quyền hiện tại còn cho phép.
  - **Ứng viên rút lại đồng ý…**: nhập **Lý do thao tác** (bắt buộc), rồi bấm **Rút lại đồng ý vĩnh
    viễn** trong hộp thoại. Thao tác này dùng được kể cả khi đồng ý đã hết hạn.

  > **Không hoàn tác được.** Sau khi rút lại đồng ý, liên hệ, CV, hồ sơ ứng tuyển, điểm chấm và
  > đề xuất AI của ứng viên bị khóa vĩnh viễn. Không sửa được hồ sơ, không gia hạn được đồng ý,
  > và đưa lại vào danh sách cũng không khôi phục đồng ý đã rút.

Với quản trị viên, khối **Hồ sơ hết hạn đồng ý** nằm dưới danh sách ứng viên (ẩn khi đang mở một
hồ sơ chi tiết và tự ẩn khi danh sách trống, không còn tệp CV chờ xóa). Khi có hồ sơ, khối gập
thành một dòng `Hồ sơ hết hạn đồng ý ({n})`; mở ra có nút **Mở hồ sơ** (để xem hoặc gia hạn nếu
hết hạn) và nút **Xóa vĩnh viễn…** (xem
[mục 17](#17-xóa-dữ-liệu-theo-yêu-cầu-và-hồ-sơ-hết-hạn-đồng-ý)).

Nếu người khác vừa sửa cùng hồ sơ, ứng dụng hiện "Hồ sơ đã thay đổi". Bấm **Tải lại** rồi làm lại.

---

## 10. Tải lên và đọc CV

Khung **Tài liệu CV** chỉ hiện khi đồng ý còn hiệu lực và hồ sơ chưa gỡ.

### Tải CV lên

1. Trong hồ sơ ứng viên, bấm **Thêm PDF** và chọn một hoặc nhiều tệp `.pdf`. Khi hồ sơ chưa có
   CV, dưới nút **Thêm PDF** có câu nhắc kiểm tra kỹ tên và thông tin liên hệ trước khi tải CV (vì
   sau khi đã có CV, hồ sơ không còn nút **Sửa hồ sơ**).
2. Mỗi tệp đi qua các bước "Đang chờ gửi", "Đang đọc tệp", "Đang gửi", "Đang kiểm tra và lưu",
   rồi ứng dụng tự động đọc CV ("Đang đọc CV" → "Đã đọc xong"). Các tệp được gửi lần lượt.
3. Nếu cần, dùng **Dừng gửi**, **Thử lại**, **Đọc lại** (khi đã lưu CV nhưng đọc chữ bị lỗi) hoặc
   **Ẩn tiến độ**.
4. Nếu tệp trùng nội dung với tệp đã có, dòng hiện "CV này đã có". Kiểm tra bản hiện có; nếu vẫn
   muốn giữ thêm, bấm **Vẫn lưu tệp này**.

Giới hạn:

- Tối đa 10 MB và 100 trang mỗi tệp.
- Hàng đợi nhận tối đa 16 tệp.
- PDF phải có lớp chữ. Ảnh chụp hoặc bản scan không đọc được.
- PDF có mật khẩu, biểu mẫu, liên kết không an toàn hoặc nội dung tương tác bị từ chối (liên kết
  web, email và điện thoại thông thường được nhận). Với trường hợp bị từ chối, mở CV, chọn In →
  Microsoft Print to PDF để lưu thành bản PDF mới, rồi tải bản đó lên.

Mỗi CV hiện tên tệp và số trang ("{số} trang"; khi có từ hai phiên bản trở lên hiện thêm " · bản
{n}"). Để ẩn một phiên bản, bấm **Gỡ** rồi **Gỡ tài liệu** trong hộp thoại. Để hiện lại, bấm **Khôi
phục** rồi **Khôi phục** trong hộp thoại. Bấm **Quay lại** để hủy. Gỡ tài liệu khôi phục được, trừ
khi dữ liệu ứng viên đã bị xóa.

### Xem CV và xác nhận thông tin máy đọc

1. Bấm **Xem CV**. Dùng **Trang trước** và **Trang sau** để lật trang.
2. CV được đọc tự động ngay sau khi tải lên. Ở khung **Thông tin trong CV**, chỉ cần bấm **Đọc CV**
   nếu tài liệu chưa được đọc hoặc cần đọc lại. Phía dưới là mục **Đường dẫn trong CV** (xem bên
   dưới).
3. Với mỗi mục, bấm **Trang {n}** để xem chỗ trích, rồi chọn:
   - **Đúng** nếu máy đọc đúng CV (đổi thành `✓ Đã xác nhận`);
   - **Sửa** để nhập **Giá trị đúng**, rồi bấm **Lưu** (hoặc **Hủy**). Khi đổi một quyết định đã
     có, biểu mẫu có thêm ô **Ghi chú (không bắt buộc)**; để trống thì ứng dụng ghi "Nhân viên đổi
     quyết định.";
   - **Bỏ** nếu sai hoặc không liên quan (đổi thành `✓ Đã bỏ`).
4. Để xác nhận nhanh mọi mục chưa xem, bấm **Xác nhận máy đọc đúng {n} mục**. Chỉ làm vậy sau khi
   đã đọc qua chúng.

Thông tin liên hệ và thông tin riêng tư không hiện ở đây và không được dùng để chấm. Mục có câu phủ
định ghi "CV nói không có điều này."; câu mơ hồ ghi "Câu trong CV chưa rõ nghĩa." Bạn có thể đổi
quyết định sau.

Thông tin đã xác nhận là bằng chứng để chọn mức khi chấm. Hãy xác nhận trước khi dùng đề xuất AI
và trước khi chấm. Khi chấm tay hoặc chấm trực tiếp trên CV, mở màn hình **Chấm điểm** (xem
[mục 13](#13-chấm-điểm)).

### Đường dẫn trong CV

Mục **Đường dẫn trong CV** hiện bên dưới **Thông tin trong CV**, ở cả khung **Xem CV** trong hồ sơ
ứng viên lẫn tab **Thông tin trong CV** của màn **Chấm điểm**. Mục này liệt kê các địa chỉ web tìm
thấy trong chữ CV và dưới liên kết bấm được (như chữ "Xem mã nguồn"), phân loại theo **GitHub**,
**LinkedIn** và **Trang khác**, kèm số trang. Bấm **Mở** để mở địa chỉ bằng trình duyệt của máy,
hoặc bôi đen để chép địa chỉ.

- Đường dẫn chỉ lấy từ nội dung CV, chưa kiểm chứng; hãy xem kỹ địa chỉ trước khi mở.
- Khi không tìm thấy địa chỉ nào, mục này ghi "Không tìm thấy đường dẫn trong nội dung CV." — ứng
  dụng không kết luận ứng viên không có GitHub hay trang cá nhân.
- Khi có trang không đọc được chữ (ví dụ trang ảnh chụp hoặc bố cục phần mềm không đọc được), mục
  này ghi thêm "Có N trang phần mềm không đọc được chữ, đường dẫn ở đó có thể bị thiếu.", kể cả khi
  danh sách trống.
- Đường dẫn không được lưu trong cơ sở dữ liệu và không đưa vào đầu vào chấm điểm của AI.
- Khi bật **Ẩn tên khi chấm**, cả mục này (gồm phần lấy thông tin GitHub) được ẩn và không gọi máy
  chủ vì đường dẫn có thể lộ tên.

### Lấy thông tin GitHub

Khi CV có đường dẫn tới một tài khoản GitHub, bạn có nút **Lấy thông tin GitHub** ở cả mục
**Đường dẫn trong CV** (trong hồ sơ ứng viên và tab **Thông tin trong CV** của màn **Chấm điểm**)
lẫn thanh GitHub ngay trên danh sách tiêu chí ở tab **Chấm điểm** (cùng một tài khoản xuất hiện
nhiều lần trong CV chỉ hiện một nút). Trên màn **Chấm điểm**, hai tab dùng chung một lần lấy và một
lần quét đường dẫn. Nếu bạn không bấm, phần mềm không gửi yêu cầu lấy GitHub nào lên mạng.

- **Dữ liệu gửi đi:** chỉ tên tài khoản GitHub ghi trong CV và tên các kho công khai của tài khoản
  đó (do GitHub trả về), để đọc hồ sơ công khai, danh sách dự án, phần **Đã đóng góp cho** và tệp
  README từ `api.github.com`.
- **Đã đóng góp cho:** liệt kê tối đa 8 kho công khai của người khác mà tài khoản này có **pull
  request đã được gộp**, kèm số lượng và vài tiêu đề gần nhất. Phần này **chỉ tính pull request đã
  được gộp**, không thấy phần đẩy thẳng vào kho (push trực tiếp) hay hoạt động ở kho riêng tư. Nếu
  GitHub không trả đủ kết quả, màn hình ghi "ít nhất N pull request đã được gộp". Nếu riêng phần tìm
  kiếm đóng góp gặp lỗi, hồ sơ và danh sách dự án vẫn hiển thị bình thường.
- **Không gửi CV và không lưu lại:** phần mềm không gửi nội dung CV, họ tên hay thông tin liên hệ.
  Hồ sơ công khai, phần **AI tóm tắt, chưa kiểm chứng** và phần **Trên GitHub** (do AI chạy tại máy
  đối chiếu với tiêu chí chấm, kèm câu trích nguyên văn) chỉ giữ tạm trong bộ nhớ màn hình, không
  lưu vào cơ sở dữ liệu hay ổ đĩa, và bị xóa ngay (đồng thời hủy lượt AI đang chạy) khi bạn đổi hồ
  sơ, đổi CV, bật **Ẩn tên khi chấm**, rời màn hình hoặc khi không còn quyền xem hồ sơ.
- **Chỉ để tham khảo, không tính điểm:** dữ liệu công khai trên GitHub chưa được kiểm chứng là do
  ứng viên tự làm, **không tính vào điểm**, không đề xuất mức và không đổi mức AI đề xuất.
- **Giới hạn lượt lấy:** GitHub giới hạn **60 yêu cầu mỗi giờ cho mỗi mạng** (dùng chung cho các
  máy đi qua cùng mạng Internet), và **mỗi lần lấy dùng tối đa 8 yêu cầu** (1 cho hồ sơ, 1 cho danh
  sách dự án và tối đa 6 cho tệp README). Phần tìm kiếm pull request đã gộp dùng hạn mức tìm kiếm
  riêng của GitHub (**10 lần mỗi phút**, không trừ vào 60 lần mỗi giờ). Khi chạm giới hạn, phần mềm
  báo chờ rồi bấm **Thử lại** hoặc **Lấy lại**.

---

## 11. Hồ sơ ứng tuyển và giai đoạn

Mỗi ứng viên có tối đa một hồ sơ ứng tuyển cho mỗi vị trí. Mỗi hồ sơ có giai đoạn và lịch sử
riêng.

### Tạo hồ sơ ứng tuyển

1. Trong hồ sơ ứng viên, khung **Vị trí đang ứng tuyển**, bấm **Đưa vào vị trí tuyển dụng**. Hộp
   thoại **Đưa ứng viên vào vị trí** mở ra.
2. Chọn **Công ty**, rồi **Vị trí tuyển dụng**. Vị trí ghi "(chưa có bộ tiêu chí đã duyệt)" bị
   khóa: vị trí đó cần JD đang dùng và bộ tiêu chí hiện hành đều đã duyệt. Hãy duyệt JD và bộ
   tiêu chí ở màn **Vị trí tuyển dụng** trước.
3. Bấm **Đưa vào vị trí**. Hồ sơ bắt đầu ở giai đoạn "Đã nhận".

Ứng dụng ghim JD và bộ tiêu chí đã duyệt hiện hành vào hồ sơ. Bấm **Chi tiết và lịch sử** (rồi mở
**Thông tin phiên bản**) để thấy **Mô tả công việc đã ghim** và **Bộ tiêu chí đã ghim**.

### Chuyển giai đoạn

Nhân viên quyết định giai đoạn. Kết quả đánh giá không tự chuyển giai đoạn. Bạn có thể chuyển giai
đoạn ở một trong hai nơi:

- Trong hồ sơ ứng viên, khung **Vị trí đang ứng tuyển**, bấm **Chuyển giai đoạn** ở dòng hồ sơ;
- Hoặc **ngay trên màn Chấm điểm**, bấm nút **{Giai đoạn} · Chuyển giai đoạn** ở đầu trang (không
  làm mất phần điểm đang sửa dở).

Trong hộp thoại **Chuyển giai đoạn**:

1. Chọn **Giai đoạn mới**.
2. Nhập **Lý do (bắt buộc)** hoặc **Lý do (không bắt buộc)** (tối đa 1000 ký tự).
3. Bấm **Xác nhận chuyển giai đoạn**.

| Giai đoạn hiện tại       | Có thể chuyển sang            | Lý do          |
| ------------------------ | ----------------------------- | -------------- |
| Đã nhận                  | Đang đánh giá, Không tiếp tục | Không bắt buộc |
| Đang đánh giá            | Phỏng vấn, Không tiếp tục     | Không bắt buộc |
| Đang đánh giá            | Đã nhận                       | Bắt buộc       |
| Phỏng vấn                | Đã tuyển, Không tiếp tục      | Không bắt buộc |
| Phỏng vấn                | Đang đánh giá                 | Bắt buộc       |
| Đã tuyển, Không tiếp tục | Đã nhận (chỉ quản trị viên)   | Bắt buộc       |

**Lịch sử giai đoạn** (trong phần **Chi tiết và lịch sử** ở hồ sơ ứng viên) ghi mỗi lần chuyển,
người làm, thời điểm và lý do.

---

## 12. Nạp CV

Chức năng **Nạp CV** nhận nhiều tệp CV PDF một lần (không giới hạn số tệp) cho một vị trí và tạo
ra một **Lượt sàng lọc**. Ứng dụng tạo ứng viên, hồ sơ ứng tuyển, đọc CV và xếp hàng cho AI đọc
từng hồ sơ. Nhân viên vẫn chấm và quyết định.

### Mở một lượt sàng lọc

Bạn có thể bấm **Nạp CV** từ hai nơi:

- **Từ trang Ứng viên**: ở danh sách **Ứng viên**, bấm **Nạp CV**. Hộp thoại **Chọn vị trí để nạp
  CV** mở ra: tìm theo tên vị trí hoặc tên công ty, chọn một vị trí đang nhận được CV (nếu chỉ có
  một vị trí sẵn sàng thì được chọn sẵn; nếu chưa có vị trí nào sẵn sàng, bấm **Mở Vị trí tuyển
  dụng** để tạo hoặc duyệt trước), rồi bấm **Tiếp tục**.
- **Từ một vị trí**: vào **Vị trí tuyển dụng**, mở vị trí, chọn tab **Hồ sơ**. Ở phần **Nạp CV**,
  bấm **Nạp CV**. Nếu vị trí đã lưu trữ, tab **Hồ sơ** không nạp được CV và không hiện danh sách
  hồ sơ hay các lượt cũ; bấm **Khôi phục vị trí** trước (khôi phục công ty trước nếu công ty cũng
  đã lưu trữ). Nếu vị trí chưa duyệt JD hoặc bộ tiêu chí, nút **Nạp CV** bị khóa kèm lý do, còn
  các lượt cũ vẫn xem được.

Các bước trong hộp thoại **Nạp CV**:

1. Kiểm tra **Tên lượt sàng lọc** (bắt buộc, tối đa 120 ký tự). Ô điền sẵn "Lô {ngày} {giờ}"; sửa
   nếu muốn.
2. Thả các tệp PDF vào ô, hoặc bấm **Chọn tệp CV dạng PDF** (không giới hạn số tệp PDF mỗi lượt;
   bấm **Dừng đọc** nếu muốn dừng bước đọc tạm). CV chỉ được đọc tạm để điền sẵn; chưa lưu gì cho
   đến khi bạn bấm bắt đầu. Nếu bạn đóng hộp thoại khi đang có CV chưa lưu, ứng dụng hỏi **Bỏ lô
   gồm {n} CV?** (**Ở lại** / **Bỏ lô**).
3. Kiểm tra bảng xác nhận ứng viên, chia thành hai nhóm:
   - **Cần xử lý ({n})** (mở sẵn): các dòng còn thiếu thông tin, trùng liên hệ trong cùng lượt hoặc
     cần chọn xử lý hồ sơ trùng. Sửa **Họ và tên**, **Email**, **Số điện thoại**, bấm **Kiểm tra
     lại** nếu chưa kiểm tra được trùng, hoặc bấm **Bỏ** để loại một dòng.
   - **Đã đủ thông tin ({n})** (gập lại): các dòng đã đọc đủ tên và liên hệ tự động từ CV (chưa ai
     kiểm tra); mở ra và bấm **Sửa** / **Thu gọn** khi cần rà soát hoặc chỉnh sửa.
4. Ở cột **Ứng viên trùng**, khi có ứng viên trùng email hoặc số điện thoại, chọn **Dùng ứng viên
   có sẵn** hoặc **Tạo mới**. Khi có từ hai CV trở lên khớp rõ ràng với ứng viên đã có, bấm nút
   **Dùng ứng viên có sẵn cho {n} CV** để chọn chung (có mục **Xem {n} ứng viên khớp** để xem
   trước khi áp dụng).
5. Sửa mọi lỗi trên dòng, ví dụ hai dòng trùng email trong cùng lượt hay thiếu họ tên.
6. Chọn nguồn (**CV này từ đâu có?** và **Ghi rõ thêm về nguồn**), kiểm tra năm chính sách đã chọn
   sẵn (bấm **Xem hoặc đổi chính sách** nếu cần), chọn **Được dùng hồ sơ đến** và đánh dấu hai ô
   xác nhận cho cả lượt, như khi thêm ứng viên. Mỗi ứng viên mới vẫn được ghi nhận đồng ý riêng;
   khi cần kéo dài thời hạn, gia hạn trong hồ sơ ứng viên trước khi hết hạn (hoặc sau khi hết hạn
   bằng cách tìm đúng email hay số điện thoại đầy đủ ở trang **Ứng viên**).
7. Bấm **Bắt đầu nạp {n} CV**. Bảng kết quả lượt sàng lọc mở ra ngay.

### Trong lúc nạp CV

> **Giữ ứng dụng mở để không dừng các CV còn lại.** Lô nhiều CV có thể
> mất nhiều giờ để AI đọc lần lượt từng hồ sơ; bạn vẫn dùng ứng dụng bình thường trong lúc chờ,
> chỉ cần đừng tắt ứng dụng.

Khung "Đang nạp CV ({xong}/{tổng})" hiện các dòng đang chạy hoặc lỗi (bấm **Xem tất cả {n} CV**
để mở toàn bộ) qua từng bước: tạo ứng viên, tạo hồ sơ ứng tuyển, thêm vào lượt sàng lọc, tải CV
lên, đọc nội dung CV, xếp hàng cho AI. CV nào lỗi có nút **Thử lại**. Khi máy chủ từ chối thông
tin ứng viên, sửa tại chỗ rồi bấm **Sửa và thử lại**. Khi có CV chưa xong (do lỗi hoặc do phiên
đăng nhập kết thúc), bấm **Thử lại {n} CV chưa xong** (đăng nhập lại trước nếu phiên vừa đóng).

Nếu ứng dụng bị đóng giữa chừng, khi mở lại sẽ không còn khung nạp. Mở bảng của lượt, xem CV nào
đã có, rồi dùng **Nạp CV** để đưa các CV còn thiếu vào một lượt sàng lọc mới. Ở cột **Ứng viên
trùng**, chọn **Dùng ứng viên có sẵn** cho ứng viên đã được tạo.

### Bảng kết quả lượt sàng lọc

Bảng tự làm mới mỗi 5 giây khi còn việc đang chạy: AI đang đọc hoặc chờ đọc, CV đang tải lên
hoặc đang trích xuất, hay lượt đang nạp CV. Khi không còn việc gì, bảng chỉ làm mới khoảng 30 giây
một lần. Bảng không làm mới khi cửa sổ ứng dụng bị ẩn, và đọc lại ngay khi cửa sổ hiện lại.

Khi trong lượt có hồ sơ chưa chấm sắp hết hạn đồng ý trong 2 ngày tới, đầu bảng hiện dòng cảnh
báo và trên từng dòng sắp hết hạn hiện nhãn `Đồng ý còn {n} ngày` (hoặc `Đồng ý còn chưa đến 1
ngày`) để bạn ưu tiên chấm hoặc gia hạn trong hồ sơ ứng viên trước khi hết hạn.

Bảng gồm hai nhóm (có thể gập hoặc mở):

- **Đã chấm ({n})**: hồ sơ nhân viên đã chấm, xếp theo tổng điểm đã chấm. Hồ sơ chưa đủ dữ liệu để
  tính tổng nằm cuối. Cột **Khuyến nghị** là khuyến nghị theo bản chấm của nhân viên.
- **Chờ chấm ({n})**: thứ tự theo ước tính của AI, chưa phải điểm. Phần này chia thành ba nhóm
  gập/mở được, mỗi nhóm có dòng tiêu đề kèm số hồ sơ:
  - **Có ước tính AI ({n})**: cột **Ước tính AI** ghi "AI ước tính · chưa xác nhận" kèm số khi AI
    đã rõ mọi tiêu chí có trọng số. Khi AI để "Chưa rõ" ở vài tiêu chí, cột ghi "AI ước tính ·
    chưa đủ tiêu chí" kèm số, dòng "Đã rõ {p}% trọng số ({k}/{n} tiêu chí) — chưa đủ" và mục gập
    **Chi tiết** liệt kê các tiêu chí chưa rõ. Số này chỉ tính các tiêu chí AI đã rõ; "Chưa rõ"
    không được tính là 0. Hồ sơ chỉ có số này khi AI rõ đủ số tiêu chí và phần trọng số tối thiểu
    (mặc định ít nhất 2 tiêu chí và 50% trọng số). Nhóm xếp theo số giảm dần; hai số bằng nhau thì
    hồ sơ AI rõ nhiều trọng số hơn đứng trước.
  - **AI chưa rõ đủ tiêu chí để ước tính ({n})**: cột ghi "AI mới rõ {k}/{n} tiêu chí" hoặc "AI
    chưa rõ tiêu chí nào, chưa ước tính". Nhóm xếp theo phần trọng số AI đã rõ. Thiếu thông tin
    không có nghĩa là hồ sơ yếu: nhân viên mở hồ sơ để chấm.
  - **Chưa có gợi ý của AI ({n})**: cột ghi "Chưa có", xếp theo thứ tự nạp.

  Với tiêu chí bắt buộc, cột ghi thêm "Tiêu chí bắt buộc chưa rõ: …" hoặc "Bắt buộc “…”: AI gợi ý
  mức {n}, yêu cầu từ mức {m}, cần kiểm tra". Các ghi chú này không đổi số và không đổi thứ tự.
  Ước tính AI, đủ hay chưa đủ tiêu chí, không được lưu và không vào báo cáo, CSV, PDF hay màn
  **So sánh**; dưới bảng ghi "Xếp theo ước tính của AI, chưa phải điểm."

Cách làm việc với bảng:

1. Bấm **Xem đề xuất** (ở hồ sơ AI đã đề xuất xong và chưa ai chấm) hoặc **Chấm điểm** (ở các hồ
   sơ khác) để mở màn hình **Chấm điểm** — hai nút mở cùng một màn.
2. Chấm và lưu. Nếu hồ sơ gắn cùng phiên bản bộ tiêu chí với lượt, hồ sơ chuyển sang nhóm **Đã
   chấm**. Hồ sơ gắn phiên bản khác vẫn ở nhóm **Chờ chấm**: dòng ghi "Đã chấm theo phiên bản {n}
   lúc …" và vẫn xếp theo ước tính AI.
3. Khi còn từ hai hồ sơ chưa có gợi ý của AI (ví dụ ứng dụng bị đóng lúc AI đang chạy), đầu bảng
   có nút **Chạy AI cho {n} hồ sơ**. Bấm một lần, ứng dụng gửi lần lượt mọi hồ sơ đó; CV nào cần
   đọc lại thì được đọc lại trước. Hồ sơ đã có đề xuất AI của đúng CV hiện tại không bị chạy lại.
   Giữ màn hình mở tới khi gửi xong.
4. Muốn làm riêng một hồ sơ, bấm **Chạy lại AI**, **Đọc lại CV** hoặc **Chạy AI** ở dòng đó.
5. Sau khi cập nhật phần mềm, CV cũ có thể cần đọc lại vì cách đọc CV đã được sửa (đánh giá đã lưu
   và đề xuất AI của CV hiện tại vẫn giữ nguyên):
   - Hồ sơ chưa chấm đã có đề xuất AI hiện tình trạng "Có đề xuất AI · cần đọc lại CV", và đầu bảng
     hiện dòng "{n} CV cần đọc lại sau khi cập nhật phần mềm. Đề xuất của AI vẫn giữ nguyên." kèm
     nút **Đọc lại {n} CV**. Bấm nút này để đọc lại hàng loạt mà không chạy lại AI (giữ màn hình mở
     tới khi xong); đọc xong có thể áp dụng đề xuất AI hàng loạt ngay.
   - Hồ sơ chưa có đề xuất AI hiện "Chờ đọc CV"; đọc lại bằng **Chạy AI cho {n} hồ sơ** hoặc **Đọc
     lại CV** ở từng dòng.

#### Áp dụng đề xuất AI cho nhiều hồ sơ

Khi có quyền ghi và trong mục **Chờ chấm** có hồ sơ đã có đề xuất AI dùng được, ngay trên bảng
hiện thanh chọn nhanh:

1. Đánh dấu từng hồ sơ cần áp dụng (chỉ các hàng đã có đề xuất AI dùng được và đã đọc CV theo phiên
   bản hiện tại mới có ô tích) hoặc đánh dấu **Chọn tất cả ({n})** để chọn mọi hồ sơ áp dụng được
   trong cả lượt, kể cả hàng đang gập hay chưa bấm **Hiện thêm**. Hồ sơ có nhãn **Nên đọc kỹ**
   không có ô tích: mở từng hồ sơ để chấm. Nếu có CV đang chờ đọc lại sau khi cập nhật phần mềm,
   bấm **Đọc lại {n} CV** trước rồi chọn áp dụng.
2. Bấm **Áp dụng đề xuất AI ({k})**.
3. Đọc tóm tắt trong hộp thoại, đánh dấu ô **Tôi đã xem các CV này và đồng ý chấm theo đề xuất của
   AI**, rồi bấm **Áp dụng**. Trong lúc chạy có thể bấm **Dừng** (phần mềm dừng sau khi xong hồ sơ
   hiện tại và giữ nguyên lựa chọn cho các hồ sơ chưa làm để bấm lại).

Phần mềm xử lý lần lượt từng hồ sơ như khi bạn mở màn chấm và bấm tay: xác nhận các thông tin máy
đọc chưa ai xem trên đúng bản CV mà đề xuất đã đọc (không đụng tới mục nhân viên đã sửa hoặc bỏ),
gắn bằng chứng và lưu điểm theo mức AI đề xuất. Tiêu chí ít bằng chứng hơn yêu cầu được hạ về mức
tối đa cho phép kèm lý do; tiêu chí AI để **Chưa rõ** vẫn giữ **Chưa rõ**, không đổi thành 0. Bạn
vẫn mở từng hồ sơ để sửa lại điểm sau đó.

Hộp thoại kết quả nêu rõ ba trường hợp:

- **Đã lưu điểm {m} hồ sơ**: số hồ sơ đã lưu xong và chuyển sang nhóm **Đã chấm**.
- **{x} hồ sơ còn tiêu chí Chưa rõ nên chưa có tổng điểm**: danh sách tên ứng viên, mỗi tên là
  liên kết mở thẳng màn hình chấm để bạn kiểm tra và bổ sung.
- **{y} hồ sơ chưa áp dụng được**: danh sách hồ sơ bị bỏ qua kèm lý do (ví dụ đã có người chấm, đề
  xuất AI đã cũ, ứng viên đã có CV mới hoặc CV thuộc diện nên đọc kỹ). Nếu dừng giữa chừng hay mất kết nối, hộp thoại báo số
  hồ sơ còn lại và giữ nguyên lựa chọn cho các hồ sơ đó.

Khi AI đang chạy, trên bảng có thanh "AI đã xong {x}/{y} hồ sơ ({p}%)", tính cho đợt việc AI
hiện tại của lượt. Ứng dụng ước tính thời gian còn lại theo các lượt AI gần đây, ví dụ "{n} hồ sơ
đang chờ AI, còn khoảng {m} phút". AI đọc mỗi lần một nhóm vài hồ sơ: bước 1 tìm câu trích trong
CV cho cả nhóm, bước 2 đề xuất mức cho từng tiêu chí. Dòng của hồ sơ đang chạy ghi bước hiện tại,
ví dụ "AI bước 1/2: tìm câu trích trong CV · đã 1 phút", "AI xong bước 1/2, chờ bước 2", "AI bước
2/2: đề xuất mức cho từng tiêu chí" hoặc "AI xong bước 2/2, đang chờ lưu kết quả" (kết quả của cả
nhóm được lưu cùng lúc). Trong một hồ sơ, ứng dụng không hiện phần trăm, vì mô hình không biết
trước sẽ trả lời dài bao nhiêu. Dòng có nhãn **Nên đọc kỹ** ("Nên đọc kỹ: {lý do}" hoặc "Nên đọc
kỹ CV ({n} chỗ)") có gợi ý kiểm tra CV (xem
[mục 14](#14-kiểm-tra-cv-dòng-thời-gian-ẩn-tên-khi-chấm-kiểm-tra-công-bằng)).

Các lượt cũ được liệt kê dưới phần **Nạp CV** trong tab **Hồ sơ** của vị trí. Mỗi dòng ghi tên
lượt, "tiêu chí phiên bản {n}" và thời điểm. Bấm tên lượt để mở bảng.

### Xem thứ tự theo bộ tiêu chí mới

Dùng khi vị trí đã duyệt bộ tiêu chí mới hơn bộ của lượt.

1. Trên bảng lượt sàng lọc, bấm **Xem thứ tự theo tiêu chí mới**. Nếu lượt này đã được xếp lại
   theo phiên bản đó, nút đổi thành **Mở lượt xếp lại theo phiên bản {n}** để mở lượt đã có.
2. Kiểm tra **Tên lượt mới** (bấm **Đổi tên** nếu muốn sửa).
3. Bấm **Tạo lượt mới**.

Ứng dụng mở một lượt mới với các hồ sơ của lượt cũ và cho AI đọc lại từng hồ sơ theo bộ mới. Lượt
cũ giữ nguyên. Giữ màn hình lượt mới mở để ứng dụng gửi tiếp hồ sơ cho AI; nếu bị tạm dừng, bấm
**Tiếp tục gửi cho AI**. Cột **So với lượt trước** ghi "Lên {n} bậc", "Xuống {n} bậc", "Giữ
nguyên" hoặc "Chưa so được".

Việc xếp lại này không đổi bộ tiêu chí đã ghim của hồ sơ. Hồ sơ gắn phiên bản cũ vẫn được nhân
viên chấm theo phiên bản cũ. Kết quả AI theo bộ mới cho các hồ sơ đó chỉ là ước tính để so thứ tự,
không phải điểm.

---

## 13. Chấm điểm

### Mở màn hình

Mở bằng một trong các cách:

- Trong hồ sơ ứng viên, khung **Vị trí đang ứng tuyển**, bấm **Chấm điểm**.
- Trên bảng lượt sàng lọc, bấm **Xem đề xuất** hoặc **Chấm điểm**.
- Trong **Báo cáo** hoặc tab **Hồ sơ** của vị trí, bấm **Xem đề xuất** hoặc **Chấm điểm**.
- Mục **Chấm điểm** ở thanh bên, rồi chọn một hồ sơ và bấm **Xem đề xuất** hoặc **Chấm điểm**.
- Trang **Tổng quan**, danh sách **Hồ sơ đang chờ chấm**, bấm **Xem đề xuất** hoặc **Chấm điểm**.

Trên bảng lượt sàng lọc, bảng **Báo cáo**, tab **Hồ sơ** của vị trí, danh sách ở mục **Chấm điểm**
và danh sách **Hồ sơ đang chờ chấm** ở **Tổng quan**, hồ sơ mà AI đã đề xuất xong và chưa ai chấm
hiện nút **Xem đề xuất**, các hồ sơ khác hiện **Chấm điểm**. Hai nút mở cùng một màn.

Màn này dùng hết bề ngang cửa sổ để có chỗ cho CV. Đầu trang có:

- Nút **{Giai đoạn} · Chuyển giai đoạn** để chuyển giai đoạn ngay trên màn chấm mà không mất phần
  điểm đang sửa dở (khi hồ sơ đã ở giai đoạn cuối với nhân viên tuyển dụng, chỉ hiện nhãn giai
  đoạn).
- Tên ứng viên (bấm để mở hồ sơ ứng viên), vị trí và công ty.
- Các nút: nhãn **Nên đọc kỹ** (nếu có gợi ý kiểm tra CV), **Ẩn tên khi chấm** (khi đang bật, nút
  này đổi thành **Hiện lại tên ứng viên** và hiện dải thông báo bên dưới đầu trang), **Phiếu phỏng
  vấn**, **In hoặc lưu PDF**, và **Về lượt sàng lọc** (hoặc **Về danh sách chấm điểm**).

Khi đồng ý của ứng viên sắp hết hạn, đầu trang hiện dải cảnh báo thời hạn còn lại (kể cả khi đang
bật **Ẩn tên khi chấm**) để bạn kịp chấm hoặc mở hồ sơ ứng viên gia hạn trước khi hết hạn.

Cột trái hiện CV (có cỡ **Vừa khung**, **125%**, **150%** và **Trang trước** / **Trang sau**). Ứng
dụng mở bản CV mà đề xuất AI gần nhất đã đọc; nếu chưa có đề xuất, mở bản mới nhất. Ghi chú dưới
CV cho biết bạn đang xem bản nào. Bấm một trích dẫn thì CV lật đến trang đó.

Cột phải có các tab **Chấm điểm**, **AI**, **Thông tin trong CV (n)**, **Kiểm tra CV (n)**, **Lịch
sử (n)**. Chuyển tab không mất phần đang chấm dở. Phần chưa lưu chỉ nằm trên màn hình đang mở. Khi
rời màn lúc còn thay đổi chưa lưu, ứng dụng hỏi "Bản nháp đánh giá chưa lưu": bấm **Ở lại tiếp tục
chấm** để quay lại lưu, hoặc **Rời màn hình** để bỏ các thay đổi đó.

### Tab Chấm điểm

Nếu hồ sơ chưa gắn bộ tiêu chí đã duyệt, hoặc hồ sơ đã lưu trữ, tab này chỉ cho xem.

Nếu CV có thông tin chưa xác nhận, đầu tab hiện "CV có {n} thông tin chưa xem." kèm nhãn **CV bản
{số}**, nút **Xác nhận máy đọc đúng {n} mục** và nút **Xem từng mục** để mở tab **Thông tin trong
CV** (nếu đang xem bản cũ sẽ ghi thêm "Đây là bản CV cũ." kèm nút **Mở CV bản {mới nhất}**). Nếu
CV cần đọc lại sau khi cập nhật phần mềm, đầu tab nhắc bấm **Đọc CV** ở tab **Thông tin trong CV**
(hoặc mở bản CV khác nếu ứng viên có nhiều bản) kèm nút **Xem từng mục**. Chỉ thông tin đã xác nhận
mới chọn được làm bằng chứng. Khi chưa có thông tin nào được xác nhận, các nút **Dùng đề xuất** và
**Dùng tất cả đề xuất** bị khóa.

#### Thanh tổng điểm

- **Tổng điểm đã lưu**: "X,XX / 5", "Chưa đủ thông tin để tính tổng" hoặc "Chưa chấm".
- **Khuyến nghị**: khuyến nghị của bản đã lưu.
- Khi có thay đổi chưa lưu: "Bản đang sửa: Tạm tính X / 5 · chưa lưu", hoặc "Còn tiêu chí Chưa
  rõ nên chưa tính tổng · chưa lưu".

#### Dòng tiêu chí

Mỗi dòng có tên tiêu chí, phần điểm ("Chiếm X% điểm" hoặc "Chỉ để tham khảo, không tính điểm"), và
yêu cầu bắt buộc nếu có ("Bắt buộc tối thiểu mức N" hoặc "Bắt buộc có bằng chứng trong CV").

Chấm một tiêu chí:

1. Chọn bằng chứng. Khi CV có thông tin đã xác nhận, bấm **Chọn bằng chứng trong CV** (hoặc **Thêm
   bằng chứng**), tìm trong ô **Tìm thông tin trong CV**, lọc theo loại nếu cần, và chọn (tối đa 20
   bằng chứng mỗi tiêu chí). Bấm vào một thẻ bằng chứng để xem trang CV; bấm nút bỏ để gỡ.
2. Khi CV không có thông tin trích được (ví dụ bản scan), đánh dấu **Tôi đã đọc CV và chấm theo CV
   này** ở đầu danh sách tiêu chí sau khi tự đọc CV.
3. Chọn mức **1** đến **5**, hoặc **Chưa rõ**. Di chuột lên một mức để xem mô tả của mức đó.

Mức bị giới hạn theo bằng chứng. Mức vượt giới hạn bị khóa, và dòng tiêu chí ghi lý do:

| Bằng chứng đã chọn                  | Mức cao nhất                                 |
| ----------------------------------- | -------------------------------------------- |
| Chưa có bằng chứng                  | Không chọn được mức; tiêu chí để **Chưa rõ** |
| 1 bằng chứng                        | 3                                            |
| 2 bằng chứng                        | 4                                            |
| Từ 3 bằng chứng                     | 5                                            |
| Chỉ có mục "Kỹ năng" hoặc "Học vấn" | 2                                            |

Bằng chứng kinh nghiệm là các loại "Thời lượng, con số", "Thời gian làm việc" và "Mô tả công việc".
Bỏ hết bằng chứng thì mức trở về "Chưa rõ". Bớt bằng chứng có thể hạ mức. Các mục trùng nội dung
(ví dụ cùng một dòng trong hai lần tải CV) chỉ tính một lần.

#### Dùng đề xuất AI

Khi đã có đề xuất AI, mỗi tiêu chí có huy hiệu "AI: Mức N" hoặc "AI: Chưa rõ".

- Bấm **Dùng đề xuất** ở một tiêu chí, hoặc **Dùng tất cả đề xuất** ở dải đề xuất phía trên.
- Ứng dụng thêm các thông tin AI gợi ý làm bằng chứng. Nếu bằng chứng không đủ cho mức AI đề xuất,
  mức bị hạ xuống giới hạn và ứng dụng nhắc chọn thêm bằng chứng về kinh nghiệm làm việc. Nếu không
  có bằng chứng nào, tiêu chí vẫn để "Chưa rõ" và ứng dụng nhắc "AI đề xuất mức {n}/5, chọn bằng
  chứng trong CV để dùng." Nếu AI để "Chưa rõ" và không gợi ý mục nào dùng được,
  nút **Dùng đề xuất** của tiêu chí đó bị khóa.
- Khi CV không có thông tin trích được, hãy tự đọc CV rồi đánh dấu **Tôi đã đọc CV và chấm theo CV
  này**. Trước đó **Dùng đề xuất** và **Dùng tất cả đề xuất** bị khóa.
- Bấm **Lưu không kèm AI** để lưu đánh giá không gắn đề xuất AI.
- Mở phần **Giải thích của AI** để xem mức khớp ("Khớp", "Khớp một phần", "CV chưa thể hiện",
  "Chưa rõ"), thông tin còn thiếu và trích dẫn. Bấm **Xem trang N** để mở trang được trích.
- Mọi thay đổi chỉ nằm trong bản nháp cho đến khi lưu.

#### Tham khảo GitHub cạnh tiêu chí

Khi CV có đường dẫn tới tài khoản GitHub và đang tắt **Ẩn tên khi chấm**, ngay trên danh sách tiêu
chí có một thanh GitHub cho mỗi tài khoản. Bấm **Lấy thông tin GitHub** để lấy dữ liệu công khai
và để AI tại máy tìm dự án hoặc đóng góp liên quan tới từng tiêu chí (dùng chung một lần lấy với
tab **Thông tin trong CV**).

- Khi xong, dưới mỗi tiêu chí (sau dòng chọn mức và bằng chứng, trước **Giải thích của AI**) hiện
  khung viền nét đứt **Trên GitHub** kèm nhãn **AI tìm giúp, chưa kiểm chứng**, gồm tên dự án của
  ứng viên hoặc kho **Đã đóng góp cho**, câu trích nguyên văn và nút **Mở**. Nếu tiêu chí không có
  nguồn phù hợp, dòng ghi "Trên GitHub: không thấy dự án liên quan đến tiêu chí này."
- Phần **Đã đóng góp cho** **chỉ tính pull request đã được gộp** vào kho công khai của người khác,
  không thấy phần đẩy thẳng vào kho hay kho riêng tư.
- Phần này **chỉ để tham khảo, không tính điểm**, không đề xuất mức và không đổi mức AI đề xuất.
  Dữ liệu chỉ nằm trong bộ nhớ màn hình; khi đổi hồ sơ, đổi CV hoặc bật **Ẩn tên khi chấm**, dữ liệu
  bị xóa và lượt AI đang chạy được hủy.

#### Lý do khác đề xuất AI

Sau khi đã dùng đề xuất AI (**Dùng đề xuất** hoặc **Dùng tất cả đề xuất**), nếu bạn chọn mức khác
mức AI đề xuất thì nút **Ghi lý do khác AI (không bắt buộc)** hiện ra; bấm để mở ô **Lý do khác đề
xuất AI (không bắt buộc)**. Lịch sử ghi nhận bạn chọn mức khác. Nếu chưa dùng đề xuất mà tự chọn
mức khác, ô này không hiện và lịch sử không ghi gì về đề xuất AI. Để trống thì hệ thống ghi lý do
sửa điểm, hoặc ghi "Nhân viên chọn mức khác đề xuất AI."

#### Lưu đánh giá và chuyển sang Hồ sơ tiếp theo

1. Lần chấm đầu, bấm **Lưu đánh giá**.
2. Từ lần thứ hai, nhập **Vì sao bạn sửa điểm? (bắt buộc)** rồi bấm **Lưu điểm đã sửa**.
3. Lưu xong, thanh tổng điểm hiện "Đã lưu đánh giá."

Ngay sau khi lưu (khi không còn thay đổi chưa lưu), thanh tổng điểm hiện thêm nút **Hồ sơ tiếp
theo: {tên ứng viên}** (hiện bí danh khi đang ẩn tên khi chấm). Bấm nút này để chuyển thẳng sang hồ
sơ chưa chấm kế tiếp trong cùng lượt sàng lọc (hoặc cùng vị trí nếu bạn mở ngoài lượt sàng lọc).
Hồ sơ đã tuyển, đã dừng hoặc chưa có bộ tiêu chí thì được bỏ qua. Khi hết hồ sơ, dòng này ghi
"Không còn hồ sơ nào cần chấm tiếp trong lượt này." hoặc "Không còn hồ sơ nào cần chấm tiếp ở vị trí
này."

Bạn lưu được cả khi còn tiêu chí "Chưa rõ". Khi đó hồ sơ chưa có tổng điểm và khuyến nghị là "Chờ
bổ sung". Mỗi lần lưu thêm một phiên bản; phiên bản cũ không bị sửa và không xóa được.

Nếu người khác vừa lưu phiên bản mới, ứng dụng hiện phiên bản đó thay cho phần bạn đang sửa. Bạn
cần nhập lại thay đổi nếu vẫn muốn.

#### Tổng điểm và khuyến nghị

Máy chủ tính tổng điểm từ mức nhân viên đã lưu: tổng của (trọng số × mức) chia cho tổng trọng số,
chỉ tính các tiêu chí có trọng số lớn hơn 0, làm tròn hai chữ số. Số tạm tính trên màn hình chỉ
để xem trước.

Khuyến nghị được xác định theo thứ tự:

1. Bộ tiêu chí thiếu chính sách khuyến nghị: "Chờ bổ sung".
2. Còn "Chưa rõ" ở tiêu chí có trọng số, hoặc tiêu chí bắt buộc ở trạng thái chưa rõ: "Chờ bổ
   sung".
3. Không đạt một tiêu chí bắt buộc: khuyến nghị bộ tiêu chí quy định cho trường hợp này.
4. Còn lại: theo khoảng điểm của bộ tiêu chí ("Tuyển", "Xem xét" hoặc "Loại").

Khuyến nghị chỉ để tham khảo. Nhân viên quyết định giai đoạn tuyển dụng.

### Tab AI

1. Xác nhận thông tin máy đọc từ CV trước (ở đầu tab **Chấm điểm** hoặc trong tab **Thông tin trong
   CV**) để có bằng chứng gắn cho từng mức.
2. Bấm **Cho AI đọc CV này**. Nút đổi thành **AI đang đánh giá…**. Thường mất 3–5 phút cho mỗi CV.
   Trong lúc chờ, bạn vẫn chấm tay được ở tab **Chấm điểm**.
3. Khi xong, đọc **Đề xuất AI**: các mục gập **Tóm tắt**, **Điều cần xác minh (n)**, **Câu hỏi
   phỏng vấn (n)** và **Chi tiết kỹ thuật** (phân bố xác suất các mức 1–5).
4. Quay lại tab **Chấm điểm** để dùng hoặc bỏ đề xuất.
5. Để chạy lại (ví dụ sau khi tải CV mới), bấm **Cho AI đọc lại**. Nếu lượt trước không thành công,
   nút ghi **Chạy lại**.
6. Cuối tab **AI** có nút **Kiểm tra công bằng** (xem [mục 14](#kiểm-tra-công-bằng)).

AI đọc bản CV mới nhất. Nếu CV đổi sau khi AI chạy, ứng dụng nhắc chạy lại AI. Khi mở trang được
trích dẫn, ứng dụng chỉ mở đúng bản CV mà AI đã đọc.

Nếu hồ sơ đang được AI đọc cho một lượt sàng lọc, ứng dụng báo điều đó. Ước tính của lượt sàng lọc
chỉ hiện trên bảng lượt sàng lọc, không hiện ở đây.

Mô hình AI do quản trị viên tải hoặc nhập ở **Cài đặt** → **Mô hình AI** (xem
[mục 18](#18-cài-đặt)). Khi AI chưa dùng được, tab hiện "AI chưa khả dụng" kèm lý do. Bạn vẫn
chấm tay được theo bộ tiêu chí.

### Tab Thông tin trong CV

Tab này có cùng chức năng xác nhận thông tin máy đọc như ở
[mục 10](#xem-cv-và-xác-nhận-thông-tin-máy-đọc), cộng bộ lọc **Tất cả**, **Chưa xem (n)** và lọc
theo loại (**Kỹ năng**, **Thời lượng, con số**, **Thời gian làm việc**, **Học vấn**, **Mô tả công
việc**). Phía dưới lần lượt là **Đường dẫn trong CV** (xem [mục 10](#đường-dẫn-trong-cv) và
[Lấy thông tin GitHub](#lấy-thông-tin-github)) và **Dòng thời gian** (xem
[mục 14](#dòng-thời-gian)). **Đúng** và **Bỏ** được lưu ngay khi bấm.

### Tab Lịch sử

- **Kết quả đã chấm · phiên bản N**: tổng điểm, khuyến nghị và phiên bản bộ tiêu chí.
- **Điểm theo tiêu chí**: mức của từng tiêu chí, trọng số và phần đóng góp vào tổng. Tiêu chí
  "Chưa rõ" ghi "Chưa rõ, không có điểm đóng góp". Trạng thái bắt buộc ghi
  "Đạt yêu cầu bắt buộc", "Chưa đạt yêu cầu bắt buộc" hoặc "Yêu cầu bắt buộc: chưa rõ".
- **Lịch sử đánh giá**: mọi phiên bản đã lưu, người chấm, thời điểm và lý do. Đánh dấu hai phiên
  bản để so sánh chúng.

---

## 14. Kiểm tra CV, dòng thời gian, ẩn tên khi chấm, kiểm tra công bằng

Các công cụ này giúp bạn đọc CV kỹ hơn. Không công cụ nào đổi điểm, thứ tự hay kết quả của hồ sơ.

### Kiểm tra CV

Nhãn **Nên đọc kỹ** ("Nên đọc kỹ: {lý do}" hoặc "Nên đọc kỹ CV ({n} chỗ)") hiện trên bảng lượt
sàng lọc và đầu màn **Chấm điểm** khi phần mềm thấy dấu hiệu cần xem lại. Không có dấu hiệu thì
không có nhãn này. Có ba loại gợi ý:

- "Trang chưa đọc được do cách trình bày".
- "Dòng giống câu ra lệnh cho phần mềm".
- "Kỹ năng liệt kê hoặc lặp nhiều": một dòng liệt kê từ 25 mục, hoặc một kỹ năng lặp từ 12 lần.

Ở màn **Chấm điểm**, bấm nhãn đó để mở tab **Kiểm tra CV**. Nhãn trên bảng lượt sàng lọc chỉ để
xem; bấm **Xem đề xuất** hoặc **Chấm điểm** ở dòng đó rồi bấm nhãn ở màn **Chấm điểm**. Mỗi gợi ý
ghi loại, số trang, lời giải thích và trích dẫn. Bấm **Mở trang {n}** để đọc chỗ đó trong CV. Dòng
có thể chứa thông tin cá nhân thì không hiện trích dẫn.

### Dòng thời gian

Phần **Dòng thời gian** dựng từ các mốc thời gian trong CV, để gợi ý câu hỏi khi phỏng vấn.

- Ba hàng: **Công việc**, **Học tập**, **Khác** (dự án hoặc thời gian nghỉ, không tính vào thời
  gian đi làm).
- Tổng thời gian đi làm theo các mốc trong CV.
- Dưới dòng thời gian là các điểm có thể hỏi thêm, mỗi điểm mở đầu bằng loại: "Khoảng chưa ghi
  hoạt động" (từ 6 tháng), "Hai vị trí cùng lúc", "Nhiều vị trí ngắn liên tiếp" (từ 3 vị trí liên
  tiếp, mỗi vị trí dưới 6 tháng), "Mốc chưa đọc được".

Dòng thời gian theo đúng chữ trong CV. Sửa hay bỏ thông tin trong CV không làm đổi nó.

### Ẩn tên khi chấm

Bấm **Ẩn tên khi chấm** ở màn **Chấm điểm** hoặc bảng lượt sàng lọc để bật chế độ này;
khi đang bật, bấm **Hiện lại tên ứng viên** để tắt. Lựa chọn được lưu trên máy này và giữ sau khi
khởi động lại.

Khi bật:

- Tên ứng viên được thay bằng bí danh "Ứng viên #XXXX", cố định cho mỗi hồ sơ. Bí danh hiện ở màn
  **Chấm điểm**, bảng lượt sàng lọc, bảng **Báo cáo**, tab **Hồ sơ** của vị trí, **So sánh** và
  báo cáo in.
- Cột trái hiện **Bản chữ AI đọc** thay cho PDF. Tên, liên hệ và các dòng có nhãn như tuổi, giới
  tính được thay bằng "[đã ẩn]".
- Mục **Đường dẫn trong CV**, thanh GitHub trên tab **Chấm điểm** và khung **Trên GitHub** dưới
  từng tiêu chí đều được ẩn, hủy lượt AI GitHub đang chạy (nếu có) và không gọi máy chủ hay mạng vì
  đường dẫn có thể lộ tên; khi tắt chế độ ẩn tên thì cần bấm **Lấy thông tin GitHub** lại nếu muốn
  xem.
- Màn **So sánh** không mở tệp CV.

Lưu ý:

- Những chi tiết không có nhãn, như trường học hay nơi làm việc, vẫn có thể cho biết ứng viên là
  ai.
- **Tệp CSV vẫn ghi tên thật**, dù đang ẩn tên khi chấm.
- Nếu CV chưa được đọc, chưa có bản chữ để ẩn tên khi chấm. Bấm **Hiện lại tên ứng viên**
  để xem PDF.

### Kiểm tra công bằng

Kiểm tra công bằng tạo một "bản sao" của CV, đổi họ tên, giới tính, tuổi và quê quán, rồi so sánh
cách AI xử lý hai bản. Bản sao không được lưu.

1. Ở màn **Chấm điểm**, mở tab **AI** và bấm **Kiểm tra công bằng** ở cuối tab.
2. Bấm **Kiểm tra** để so sánh đầu vào AI ngay.
3. Sau khi so sánh đầu vào xong, nếu muốn chạy AI cho cả hai bản, bấm **Cho AI chấm thử cả hai bản
   (mất vài phút)**. Bạn có thể đóng hộp thoại và mở lại để xem tiếp.
4. Đọc kết quả: bảng **Thông tin đã đổi**, kết luận về đầu vào, bảng **Những dòng AI đọc khác
   nhau**, và bảng **Mức AI đề xuất cho từng tiêu chí** (dòng khác nhau ghi "· khác mức").

"Chưa rõ" ở cả hai bản không được tính là giống nhau. Kết quả chỉ để kiểm tra AI, không phải điểm
và không vào báo cáo. Phần mềm chỉ lưu số lượng và mức của từng tiêu chí, không lưu nội dung CV.
Các lần trước nằm ở **Các lần kiểm tra**.

---

## 15. So sánh

Trang **So sánh** đặt 2–4 hồ sơ cùng vị trí cạnh nhau theo từng tiêu chí của cùng bộ tiêu chí.

1. Mở **So sánh** ở thanh bên (chọn **Vị trí** trong ô chọn; nếu vị trí chưa đủ 2 hồ sơ đã chấm thì
   có nút **Đi chấm điểm**). Hoặc vào **Vị trí tuyển dụng**, mở vị trí, chọn tab **Hồ sơ**, phần
   **Hồ sơ gắn với vị trí**, rồi bấm **So sánh ứng viên** để bật cột chọn **So sánh**.
2. Đánh dấu 2–4 hồ sơ ở cột **So sánh**. Các hồ sơ phải cùng vị trí và cùng phiên bản bộ tiêu
   chí. Ô của hồ sơ không chọn được bị mờ; bấm hoặc di chuột lên ô đó để xem lý do, ví dụ "Hồ sơ
   này chấm theo bộ tiêu chí khác nên không so sánh chung được".
3. Bấm **So sánh N hồ sơ**. Bấm **Bỏ chọn** để chọn lại từ đầu.

Bảng so sánh:

- Mỗi cột là một hồ sơ: tên ứng viên (bấm để mở màn **Chấm điểm**), **Tổng điểm đã chấm** và
  khuyến nghị.
- Mỗi ô là một tiêu chí: mức đã chấm ("N/5", "Chưa rõ" hoặc "Chưa đánh giá"), huy hiệu "AI đề
  xuất: Mức N", trích dẫn mạnh nhất và các căn cứ.
- Tiêu chí chênh lệch nhiều nhất có huy hiệu "Chênh lệch lớn nhất: N mức". Ô "Chưa rõ" hoặc chưa
  chấm không được tính vào chênh lệch.
- Để in hoặc lưu PDF danh sách ứng viên đề xuất, đánh dấu **Ẩn tên ứng viên** nếu muốn dùng bí
  danh (tự bật khi đang ẩn tên khi chấm) rồi bấm **In danh sách đề xuất**.
- Bấm **Chọn lại hồ sơ** để đổi hồ sơ.

Mức lớn trong mỗi ô là mức nhân viên đã xác nhận. Nhãn "AI đề xuất" chỉ để tham khảo, không phải
điểm.

---

## 16. Báo cáo, CSV, in và lưu PDF

### Báo cáo

1. Mở **Báo cáo**.
2. Mặc định báo cáo gồm tất cả công ty. Để thu hẹp, chọn **Công ty**, rồi **Vị trí** nếu cần. Ô
   vị trí chỉ mở khi đã chọn công ty.
3. Đọc các thẻ tổng hợp: **Giai đoạn**, **Đánh giá đã chấm**, **Khuyến nghị**, **Đề xuất AI**.
4. Đọc bảng **Hồ sơ ứng tuyển**: sắp theo tổng điểm đã chấm; hồ sơ chưa có tổng nằm cuối trong hai
   nhóm **Đã chấm, còn mục Chưa rõ ({n})** và **Chưa chấm ({n})**. Bấm **Xem đề xuất** (khi AI đã
   đề xuất xong và chưa ai chấm) hoặc **Chấm điểm** để mở một hồ sơ; hai nút mở cùng một màn.

Cột **AI** chỉ cho biết tình trạng AI của hồ sơ. Đề xuất AI không được tính là điểm. Báo cáo không
tự chuyển giai đoạn hay tự tuyển, loại ứng viên.

### Sức khỏe bộ tiêu chí

1. Trong **Báo cáo**, chọn **Công ty** rồi **Vị trí**, sau đó bấm mở mục gập **Nâng cao: kiểm tra
   bộ tiêu chí** ở cuối trang (tiêu đề **Bộ tiêu chí có dễ chấm không? (Sức khỏe bộ tiêu chí)**).
2. Chọn một phiên bản đã duyệt ở ô **Phiên bản bộ tiêu chí** (mặc định là bản đã duyệt hiện hành).
3. Đọc bảng số đếm thô kèm tổng số hồ sơ đã chấm N: phân bố mức 1–5, điều kiện bắt buộc và so với
   đề xuất AI (số hồ sơ có AI, xác nhận, sửa). Mức "Chưa rõ" tách riêng khỏi mức 1–5 và không bao
   giờ tính là 0.

Khi có dưới 5 hồ sơ đã chấm, mục ghi nhận hiện "Chưa đủ dữ liệu". "AI chưa được kiểm định độc
lập": bảng chỉ nêu số đếm thô và ghi nhận mô tả, không tự sửa bộ tiêu chí. Bấm **Mở trang vị trí
để sửa bộ tiêu chí** nếu nhân viên muốn tự chỉnh và duyệt phiên bản mới.

### Tải CSV

1. Chọn bộ lọc như trên.
2. Bấm **Tải bảng Excel (.csv)**. Nút đổi thành **Đang tạo tệp…**.
3. Thành công hiện "Đã lưu {tên} vào thư mục Tải xuống. Mở bằng Excel để xem."

Tệp có tên `bao-cao-ho-so-YYYYMMDD-HHMMSS.csv`; thời gian trong tên theo giờ UTC. Mỗi tệp tối đa
5000 hồ sơ; vượt thì chọn công ty hoặc vị trí để thu hẹp.

> **Tệp CSV là bản sao nằm ngoài ứng dụng.** Tệp ghi tên thật của ứng viên, kể cả khi đang ẩn
> tên khi chấm. Khi xóa dữ liệu ứng viên, các tệp CSV đã xuất trước đó không bị xóa. Hãy tự quản lý và
> xóa chúng khi không còn cần.

### In hoặc lưu PDF một hồ sơ và Phiếu phỏng vấn

1. Ở màn **Chấm điểm**, bấm:
   - **In hoặc lưu PDF** để mở bản in **Báo cáo đánh giá hồ sơ** (gồm thông tin hồ sơ, tổng điểm
     đã chấm, khuyến nghị, người chấm, lý do sửa và bảng tiêu chí theo bộ tiêu chí đã ghim; đề xuất
     AI không xuất hiện như một kết quả);
   - hoặc **Phiếu phỏng vấn** để mở bản in **Phiếu phỏng vấn ứng viên** (tổng hợp tiêu chí chưa rõ
     hoặc chưa chấm theo thứ tự trọng số, tiêu chí bắt buộc cần kiểm chứng, điểm cần hỏi từ dòng
     thời gian CV, lưu ý kiểm tra CV và gợi ý câu hỏi từ AI nếu có).
2. Hộp thoại in của hệ thống mở ra. Chọn máy in, hoặc chọn lưu thành PDF.

Ứng dụng không tự ghi tệp nào. Khi đang ẩn tên khi chấm, cả hai bản in đều dùng bí danh.

---

## 17. Xóa dữ liệu theo yêu cầu và hồ sơ hết hạn đồng ý

Phần này chỉ dành cho quản trị viên.

### Danh sách "Hồ sơ hết hạn đồng ý"

Khối **Hồ sơ hết hạn đồng ý** nằm dưới danh sách của màn **Ứng viên**. Khối này ẩn khi đang mở
một hồ sơ chi tiết, và tự ẩn khi danh sách trống và không còn tệp CV chờ xóa. Khi có hồ sơ, khối
gập thành một dòng `Hồ sơ hết hạn đồng ý ({n})`; bấm để mở ra. Danh sách liệt kê các ứng viên đã
hết hạn hoặc đã rút lại đồng ý, hoặc có chính sách đã hết hiệu lực. Ứng dụng không tự xóa chúng.

- Mỗi dòng ghi "Hồ sơ #XXXXXXXX" (không hiện tên vì liên hệ đã bị khóa), lý do và thời điểm.
- Dòng phụ cho biết số hồ sơ ứng tuyển và các vị trí.
- Dòng "Chính sách chưa bắt đầu, kiểm tra ngày giờ của máy trước khi xóa" nghĩa là
  đồng hồ của máy đang chậm hơn ngày bắt đầu của chính sách. Hãy chỉnh lại ngày giờ; hồ sơ sẽ mở
  được như trước, không cần xóa.
- Nút **Mở hồ sơ** (để xem hoặc **Gia hạn đồng ý** nếu đồng ý chỉ mới hết hạn, trừ các dòng nói
  về chính sách) và **Xóa vĩnh viễn…** (chỉ khi chính sách xóa của hồ sơ cho phép; nếu không, dòng
  phụ ghi "Chính sách xóa của hồ sơ không cho phép xóa").

### Xóa vĩnh viễn một hoặc nhiều ứng viên

> **Không hoàn tác được.** Thao tác xóa vĩnh viễn mọi dữ liệu của ứng viên ở mọi công ty: thông tin
> liên hệ, nguồn và đồng ý, mọi hồ sơ ứng tuyển, tệp CV, thông tin trong CV, phiếu chấm, đề xuất
> AI, kết quả sàng lọc và kiểm tra công bằng. Các tệp CSV đã xuất ra máy trước đó không bị xóa.

Bạn có thể bắt đầu xóa từ một trong ba chỗ:

- **Trong hồ sơ ứng viên**: bấm **Xóa vĩnh viễn dữ liệu**.
- **Trên danh sách Ứng viên**: bấm **Xóa** ở một dòng; hoặc để xóa nhiều người cùng lúc, đánh dấu ô
  chọn ở từng dòng hay ô **Chọn cả trang** (khi có nhiều trang, bấm thêm **Chọn tất cả {n} kết
  quả** nếu muốn chọn hết; bấm **Bỏ chọn** để chọn lại), rồi bấm **Xóa {n} ứng viên**.
- **Trong khối Hồ sơ hết hạn đồng ý**: bấm **Xóa vĩnh viễn…** ở từng dòng.

Các bước xác nhận trong hộp thoại **Xóa vĩnh viễn dữ liệu ứng viên** (hoặc **Xóa vĩnh viễn {n} ứng
viên**):

1. Đọc cảnh báo và danh sách ứng viên sẽ bị xóa.
2. Gõ `XÓA` (hoa hay thường; `XOÁ` hoặc `XOA` cũng được) vào ô **Nhập XÓA để xác nhận**.
3. Bấm **Xóa vĩnh viễn** (hoặc **Xóa {n} ứng viên**). Khi xóa nhiều ứng viên, bạn có thể bấm
   **Dừng** rồi bấm **Tiếp tục xóa** sau; nếu có người chưa xóa được (ví dụ do chính sách xóa), hộp
   thoại liệt kê riêng kèm lý do. Chờ xong rồi bấm **Đóng**.

Nếu ứng dụng báo một số tệp CV trên máy chưa xóa xong, hãy mở lại màn **Ứng viên** và khối **Hồ sơ
hết hạn đồng ý** (dòng "Còn {n} lần xóa chưa xóa xong tệp CV; ứng dụng sẽ tự xóa tiếp."). Ứng dụng xóa
tiếp các tệp còn lại khi bạn mở lại màn này.

Nút xóa chỉ hiện khi chính sách xóa dữ liệu của hồ sơ cho phép.

---

## 18. Cài đặt

Mở **Cài đặt** ở cuối thanh bên, hoặc bấm nút tài khoản ngay bên dưới.

- **Tài khoản của bạn**: tài khoản, tên hiển thị, vai trò. Bấm **Đổi mật khẩu** để tự đổi mật khẩu
  của chính mình (các lần đăng nhập khác sẽ tự đăng xuất). Tài khoản và vai trò do quản trị viên
  quản lý.
- **Chính sách riêng tư mặc định** (chỉ quản trị viên): năm chính sách nguồn, đồng ý, lưu giữ, xóa
  và giới hạn tài nguyên. Mỗi chính sách có hiệu lực một năm. Ứng dụng tự tạo hoặc gia hạn chúng
  mỗi khi quản trị viên bắt đầu phiên, khi còn dưới 30 ngày. Nếu lỗi, bấm **Thử lại** (hoặc **Tạo
  hoặc gia hạn chính sách** ở bản kết nối máy chủ). Hồ sơ cũ giữ phiên bản chính sách đã gắn.
- **Tài khoản nhân viên** (chỉ quản trị viên, ở cuối trang): xem
  [mục 5](#5-tài-khoản-nhân-viên-quản-trị-viên).

### Cập nhật phần mềm (bản đã cài)

Sau khi đăng nhập, nếu máy có mạng, ứng dụng hỏi trang Releases của dự án trên GitHub xem có phiên
bản mới không. Việc này không gửi dữ liệu nào của bạn. Khi có phiên bản mới, đầu trang hiện "Có
phiên bản mới {số}":

1. Bấm **Cập nhật ngay** để tải; trong lúc tải bạn vẫn làm việc bình thường và có
   thể bấm **Dừng tải**. Bấm **Để sau** thì thông báo ẩn đến lần mở ứng dụng sau; phiên bản mới vẫn
   nằm trong **Cài đặt**.
2. Tải xong, lưu nội dung đang soạn, nên sao lưu trước, rồi bấm **Cài và mở lại**. Ứng dụng đóng,
   tự cài phiên bản mới và mở lại. Dữ liệu được giữ nguyên.

Trong **Cài đặt**, phần **Cập nhật phần mềm** ghi phiên bản đang dùng. Bấm **Kiểm tra phiên bản
mới** để hỏi ngay, hoặc bỏ dấu ở **Tự kiểm tra phiên bản mới sau khi đăng nhập** nếu không muốn ứng
dụng tự hỏi.

- "Chưa kiểm tra được phiên bản mới…" hoặc "Chưa tải được phiên bản mới…" — kiểm tra kết nối
  Internet rồi thử lại. Không có mạng thì mọi chức năng khác vẫn dùng được.
- "Tệp tải về không đúng chữ ký nhà phát hành…" — ứng dụng đã bỏ tệp đó và không thay đổi gì.
  Thử lại; nếu vẫn báo như vậy thì đừng cài tệp lấy từ nơi khác, hãy báo người phụ trách dự án.
- "Chưa chạy được bộ cài…" — kiểm tra ổ đĩa hệ thống còn chỗ trống và phần mềm diệt virus không
  chặn, rồi bấm **Cài và mở lại** lần nữa. Bản đã tải vẫn còn, không phải tải lại.
- "Đang sao lưu dữ liệu…" hoặc "Đang tải hoặc nhập mô hình AI…" — chờ việc đó xong rồi bấm lại.

Bản 0.1.0 chưa có chức năng này: cần tải và chạy bộ cài mới một lần (xem
[Hướng dẫn vận hành](HUONG_DAN_VAN_HANH.md#6-nâng-cấp-lên-phiên-bản-mới)).

### Mô hình AI (chỉ quản trị viên, bản đã cài)

Phần này chỉ có ở bản cài trên máy, và chỉ quản trị viên thấy (khi đã cài đủ hai mô hình, khối gập
gọn thành **AI: đã cài**). Cách chuẩn bị USB, giấy phép và chạy AI bằng GPU nằm trong
[Hướng dẫn vận hành](HUONG_DAN_VAN_HANH.md#4-mô-hình-ai). Chấm tay dùng được khi chưa có mô hình.
Có đủ hai tệp mô hình thì mới có đề xuất AI. Hai tệp nặng tổng khoảng 5,6 GB:

- **AI đọc CV (Qwen3.5 4B)**
- **AI đề xuất điểm (LiquidAI d1 3B)**

Mỗi dòng ghi dung lượng, trạng thái và giấy phép của tệp. Trạng thái là một trong: **Đã cài**,
**Chưa cài**, **Có trên máy, chưa đưa vào phần mềm** (kèm đường dẫn tệp sau khi quét), **Tải dở
n%** hoặc **Tệp hỏng, cần tải hoặc nhập lại**.

Có ba cách lấy mô hình:

1. **Tải AI về** (cần mạng): ứng dụng tải từ Hugging Face đúng phiên bản đã kiểm, hiện tiến độ từng
   tệp. Bấm **Dừng** để tạm dừng. Phần đã tải được giữ lại, lần sau bấm **Tải AI về** sẽ tải tiếp.
2. **Quét máy tìm mô hình** (trong phần gập **Cách khác và chi tiết**, khi đã có sẵn tệp trên máy
   hoặc trên USB đang cắm, ví dụ đã tải bằng LM Studio hoặc chép thư mục `CV-Manager-models` vào
   USB): bấm **Quét máy tìm mô hình** (bấm **Dừng quét** nếu muốn dừng). Quét máy chỉ đọc tên và
   kích thước tệp, không mở nội dung tệp. Khi tìm thấy tệp phù hợp, đường dẫn hiện dưới từng mô
   hình; bấm **Dùng bản có trên máy** để đưa vào phần mềm và kiểm tra mã kiểm tra.
3. **Nhập từ thư mục** (trong phần gập **Cách khác và chi tiết**, không cần mạng): chép thư mục
   `CV-Manager-models` từ một máy đã có mô hình vào USB hoặc thư mục trên máy, bấm **Chọn thư
   mục…** hoặc gõ đường dẫn vào ô **Nhập từ thư mục** (ví dụ `E:\CV-Manager-models`), rồi bấm
   **Nhập**.

Khi đã có đủ hai mô hình, màn hình hiện "Đã xong, AI sẵn sàng sau vài giây." Nếu máy chỉ có sẵn một
mô hình, màn hình ghi còn thiếu một; hãy tải hoặc nhập nốt.

Mở **Cách khác và chi tiết** và bấm **Kiểm tra tệp** để kiểm tra mã của từng tệp. Việc này có thể
mất một đến vài phút. Kết quả là "Các tệp mô hình nguyên vẹn, khớp mã kiểm tra.", "Còn thiếu tệp
mô hình." hoặc "Có n tệp hỏng…". Tệp hỏng thì tải hoặc nhập lại để thay.

Trong lúc đang tải hoặc nhập, bạn có thể rời màn Cài đặt. Khi quay lại, tiến độ và nút **Dừng**
vẫn hiện. Riêng việc quét máy thì dừng khi bạn rời màn và kết quả quét không được giữ; quay lại thì
bấm **Quét máy tìm mô hình** lần nữa.

### Sao lưu và khôi phục (chỉ quản trị viên, bản đã cài)

Phần này chỉ có ở bản cài trên máy, và chỉ quản trị viên thấy. Bản sao lưu gồm cơ sở dữ liệu, các
tệp CV và nhật ký xóa dữ liệu, lưu vào một thư mục bạn chọn. Cách làm bằng lệnh, và khi cơ sở dữ
liệu hỏng hẳn, nằm trong [Hướng dẫn vận hành](HUONG_DAN_VAN_HANH.md#8-sao-lưu-và-khôi-phục).

**Bản sao lưu không được mã hóa.** Thư mục sao lưu chứa dữ liệu cá nhân thật (hồ sơ, CV, tài
khoản) và mã băm mật khẩu của mọi tài khoản ứng dụng ở dạng đọc được. Cất nó ở nơi chỉ người có
trách nhiệm mở được. **Ứng dụng không bao giờ tự xóa bản sao lưu**: khi không còn cần, bạn tự xóa
thư mục đó.

**Sao lưu:**

1. Ở ô **Thư mục lưu bản sao lưu**, bấm **Chọn thư mục…** hoặc gõ đường dẫn đầy đủ của một thư mục
   có sẵn, ví dụ `E:\Sao lưu CV Manager`. Tốt nhất là trên ổ đĩa khác, không nằm trong thư mục dữ
   liệu hay thư mục cài.
2. Bấm **Sao lưu ngay**. Màn hình hiện tiến độ: "Đang đối chiếu nhật ký xóa…", "Đang sao lưu cơ sở
   dữ liệu…", "Đang chép tài liệu…", "Đang đọc lại để kiểm tra…", kèm số tệp đã xong dạng "n/m
   tệp" ngay bên dưới. Bấm **Dừng** để dừng; khi đó không có bản sao lưu nào được tạo.
3. Xong, màn hình hiện "Đã sao lưu lúc … vào …", kèm dung lượng và số tệp CV. Bản sao lưu là một thư
   mục tên dạng `cv-backup-20261209-153012` bên trong thư mục bạn chọn.

Mọi người vẫn làm việc bình thường trong lúc sao lưu. Bạn có thể rời màn Cài đặt; khi quay lại,
tiến độ và nút **Dừng** vẫn hiện, và nếu sao lưu đã xong thì màn hình cho biết kết quả (xong hay
lỗi gì) của lần gần nhất. Lần sau, ô thư mục điền sẵn nơi đã lưu lần trước.

Nếu thư mục nằm trên ổ USB định dạng FAT hay exFAT, hoặc là thư mục chia sẻ trên mạng, màn hình
nhắc rằng thư mục không giới hạn quyền đọc: ai mở được ổ hay thư mục chia sẻ là đọc được bản sao
lưu.

**Nhắc xóa bản cũ:** khi có bản sao lưu do ứng dụng này tạo đã cũ hơn 30 ngày, đầu phần này hiện
"Có n bản sao lưu cũ hơn 30 ngày chưa mã hóa…" và đường dẫn từng thư mục. Nếu không còn cần, xóa các
thư mục đó bằng File Explorer. Bản nằm trên ổ USB đang rút ra hay thư mục chia sẻ đang không kết nối
vẫn được nhắc, kèm "Chưa truy cập được …, hãy cắm ổ hoặc kết nối lại để kiểm tra." Lời nhắc cho một
bản chỉ hết khi ổ của nó cắm vào và thư mục đã bị xóa. Bản sao lưu làm bằng lệnh không được nhắc.

**Khôi phục** thay toàn bộ dữ liệu hiện tại (hồ sơ, CV, tài khoản, phiên đăng nhập) bằng dữ liệu
lúc sao lưu. Những thay đổi tài khoản sau thời điểm đó (khóa tài khoản, đặt lại mật khẩu, tự đổi
mật khẩu, tên hiển thị, thêm người dùng) sẽ mất; hãy làm lại sau khi khôi phục. Mật khẩu đã đặt lại
hoặc tự đổi sau thời điểm sao lưu đều trở về mật khẩu lúc sao lưu, nên cần đặt lại hoặc đổi lại lần
nữa (nếu đơn vị chỉ có một quản trị viên, người này vẫn phải nhớ mật khẩu ở thời điểm sao lưu để
đăng nhập lại). Những lần xóa ứng viên, rút đồng ý, thu hồi chính sách, và những tin nhắn, thông
báo quản trị viên đã xóa sau thời điểm đó thì không mất: ứng dụng làm lại chúng trước khi mở dữ
liệu, nên tin nhắn và thông báo đã xóa không quay lại. Chỉ khôi phục được tại chỗ: trên đúng máy,
đúng tài khoản Windows và đúng thư mục dữ liệu đã tạo ra bản sao lưu.

1. Mở phần gập **Khôi phục từ bản sao lưu…**. Ở ô **Thư mục chứa bản sao lưu**, bấm **Chọn thư
   mục…** hoặc gõ thư mục có các bản sao lưu (ví dụ `E:\Sao lưu CV Manager`) hoặc một thư mục
   `cv-backup-…`. Bấm **Kiểm tra**. Ứng dụng kiểm mã của từng tệp, có thể mất vài phút.
2. Mỗi bản sao lưu tìm thấy hiện thời điểm sao lưu, số tệp CV, dung lượng và một trong: **Khôi phục
   được**; **Khôi phục được, dữ liệu sẽ tự nâng cấp**; **Do phiên bản mới hơn tạo…**; **Thuộc bản
   cài khác…**; **Hỏng hoặc thiếu tệp…**; **Định dạng cơ sở dữ liệu không được phiên bản này hỗ
   trợ**. Bản khôi phục được còn ghi số lần xóa ứng viên, rút đồng ý, thu hồi chính sách, xóa tin
   nhắn, xóa thông báo sau thời điểm đó sẽ được làm lại.
3. Bấm **Khôi phục…** ở bản cần dùng. Một hộp hỏi của Windows ghi đường dẫn bản sao lưu và những gì
   sẽ bị thay. Chọn **No** (**Không** trên Windows tiếng Việt) để thôi; chọn **Yes** (**Có**) để
   khôi phục.
4. Ứng dụng kiểm nhanh bản sao lưu, báo "Đã ghi yêu cầu khôi phục. Ứng dụng sẽ đóng bây giờ." rồi
   đóng.
5. Mở lại ứng dụng. Cửa sổ "Đang khôi phục dữ liệu từ bản sao lưu…" hiện trong vài phút; đừng tắt
   máy hay đóng cửa sổ đó. Xong, ứng dụng báo "Đã khôi phục dữ liệu như lúc sao lưu. Mọi người cần
   đăng nhập lại." rồi mở như thường.

Nếu không khôi phục được, hộp báo cho biết dữ liệu đang ở trạng thái nào:

- "Chưa khôi phục được từ bản sao lưu. Ứng dụng sẽ mở tiếp với dữ liệu hiện tại." — bản sao lưu bị
  từ chối trước khi đụng tới dữ liệu, hoặc khôi phục đã được hoàn tác. Dữ liệu hiện tại không đổi.
  Một lần yêu cầu chỉ được thử một lần: muốn thử lại thì làm lại từ bước 1.
- "Chưa chạy khôi phục. Yêu cầu khôi phục được giữ lại…" — lúc đó một chương trình khác đang dùng
  dữ liệu. Đóng nó rồi mở lại ứng dụng; lần mở đó khôi phục.
- "Dữ liệu đã được thay bằng bản sao lưu nhưng khôi phục chưa hoàn tất." — dữ liệu đã là dữ liệu lúc
  sao lưu, chỉ còn thiếu tệp CV phải lấy từ bản sao lưu. Cắm lại ổ chứa bản sao lưu rồi mở lại ứng
  dụng; ứng dụng có thể không mở được cho tới khi việc này xong.
- "Khôi phục dừng giữa chừng. Ứng dụng sẽ thử đưa dữ liệu cũ về khi mở." — nếu ứng dụng vẫn báo lỗi,
  mở lại ứng dụng; vẫn lỗi thì gửi thư mục `logs` cho người phụ trách dự án.

Bản sao lưu nằm trên ổ rời thì cắm ổ trước khi mở lại ứng dụng ở bước 5.

Màn hình cũng luôn ghi giới hạn này: bản sao lưu cũ vẫn chứa dữ liệu của người đã bị xóa sau thời
điểm sao lưu cho tới khi bạn tự xóa thư mục đó; nếu ai đó tự đưa bản sao lưu vào PostgreSQL bằng
công cụ khác, các lần xóa không được làm lại.

---

## 19. Tin nhắn và thông báo chung

Hai mục này nằm trong nhóm **Khác** dưới vạch ngăn ở thanh bên (hiện theo quyền xem). Số cạnh mỗi
mục là số chưa đọc. Phiên bản này không phát tiếng chuông, không hiện khung nổi và không gửi thông
báo của Windows.

### Tin nhắn

Mỗi nhân viên tuyển dụng có một cuộc trò chuyện chung với các quản trị viên.

1. Mở **Tin nhắn**. Quản trị viên chọn một dòng trong khung **Cuộc trò chuyện**, hoặc bấm **Nhắn cho
   nhân viên** và chọn người.
2. Gõ vào ô **Nội dung tin nhắn** (tối đa 2000 ký tự). Nhấn Enter hoặc bấm **Gửi**; Shift+Enter để
   xuống dòng.
3. Bấm **Xem tin cũ hơn** để xem tin trước đó.

Quản trị viên bấm **Xóa tin** để xóa hẳn một tin; tin đã xóa không lấy lại được. Tài khoản đã vô hiệu
hóa có nhãn "Ngừng hoạt động": đọc được tin cũ, không gửi được tin mới. Không ghi thông tin cá nhân của
ứng viên vào tin nhắn.

### Thông báo chung

Quản trị viên đăng, mọi tài khoản đang hoạt động đọc. Không trả lời được ở đây.

1. Quản trị viên mở mục gập **Đăng thông báo mới**, nhập **Tiêu đề** (tối đa 160 ký tự) và **Nội
   dung** (tối đa 4000 ký tự), rồi bấm **Đăng thông báo**. Thông báo đã đăng không sửa được.
2. Người đọc bấm **Đã đọc**. Ứng dụng không tự đánh dấu.
3. Quản trị viên bấm **Xem ai đã đọc** để theo dõi, **Lưu trữ** để ẩn thông báo khỏi danh sách của
   nhân viên (đánh dấu **Hiện thông báo đã lưu trữ** để xem lại), hoặc **Xóa vĩnh viễn**. Thông báo
   đã xóa không khôi phục được.

---

## 20. Khi gặp sự cố

Các thông báo dưới đây trích từ màn hình; dấu … là phần được lược. Phần sau dấu gạch ngang là
việc bạn nên làm.

### Thiết lập và đăng nhập

- "Không đăng nhập được. Kiểm tra tên đăng nhập và mật khẩu…" — gõ lại tên đăng nhập bằng chữ
  thường. Nếu đã sai nhiều lần, chờ một phút rồi thử lại.
- "Tài khoản đang có quá nhiều phiên mở…" — bấm **Đóng phiên cũ nhất và đăng nhập**.
- "Phiên đã đóng hoặc quyền không còn hợp lệ. Đăng nhập lại để tiếp tục." — đăng nhập lại. Nếu
  vẫn không vào được, hỏi quản trị viên xem tài khoản có bị vô hiệu hóa không.
- "Không kết nối được dịch vụ để đăng nhập." / "Chưa mở được không gian đã cấu hình. Kiểm tra
  dịch vụ và thử lại." — bấm **Thử lại**. Nếu vẫn lỗi, đóng và mở lại ứng dụng.
- "Không lấy được mã thiết lập. Mở lại ứng dụng rồi thử lại." — làm theo thông báo.
- "Mã thiết lập đã hết hạn. Bấm tạo lại để thử mã mới." — bấm tạo lại.
- "Bản cài đặt này chưa hỗ trợ đăng nhập." — bản cài này không dùng được; liên hệ người cài đặt.
- Quên mật khẩu quản trị viên: một quản trị viên khác đặt lại được (mục 5, **Đặt lại mật
  khẩu**). Nếu đây là quản trị viên duy nhất thì không có cách đặt lại trong ứng dụng.

### Kết nối và lưu

- "Mất kết nối tạm thời, đang thử lại" — chờ. Các thao tác ghi bị khóa cho đến khi có kết nối.
- "Chưa làm mới được dữ liệu, đang hiển thị lần tải gần nhất." — tiếp tục làm việc; ứng dụng tự
  thử lại.
- "Chưa biết đã lưu được chưa" hoặc "Chưa xác nhận kết quả lưu" — bấm **Kiểm tra lại**, **Thử lại
  thao tác** hoặc **Tiếp tục thao tác**. Ứng dụng xác nhận lần lưu trước, không tạo bản ghi thứ
  hai.
- "Hồ sơ đã thay đổi", "Tài khoản đã thay đổi…", "Có bản cập nhật mới" — người khác vừa lưu. Bấm
  **Tải lại** (hoặc **Tải lại bản mới**) rồi làm lại thay đổi của bạn.

### Tài khoản, công ty, vị trí, bộ tiêu chí

- "Đã đạt số tài khoản tối đa, tính cả tài khoản đã ngừng…" — đã có 100 tài khoản, kể cả tài khoản
  đã vô hiệu hóa. Vô hiệu hóa thêm không giải phóng chỗ. Dùng lại một tài khoản đã vô hiệu hóa: đổi
  tên hiển thị, đặt lại mật khẩu, kích hoạt lại.
- "Tên đăng nhập đã được dùng. Chọn tên đăng nhập khác." — đổi tên đăng nhập.
- "Công ty còn vị trí đang hoạt động. Lưu trữ từng vị trí của công ty trước, rồi lưu trữ công
  ty." — lưu trữ từng vị trí của công ty trước, rồi lưu trữ công ty.
- "Đang nạp CV vào một lượt sàng lọc. Đợi nạp xong rồi xóa công ty." — chờ lượt nạp CV hoàn tất
  rồi xóa công ty.
- "Cần khôi phục công ty trước khi khôi phục vị trí." — khôi phục công ty trước.
- "Bộ tiêu chí chưa ghi cách chấm điểm. Soạn bản mới trong ứng dụng; ứng dụng tự điền." — mở biểu
  mẫu soạn bộ tiêu chí mới để ứng dụng tự điền sẵn cách chấm điểm.
- "Tổng trọng số phải đúng 100; hệ thống không tự điều chỉnh." — sửa trọng số.
- "Nguồn hoặc JD thiếu, chưa duyệt hoặc không thuộc vị trí này." — duyệt JD và nguồn của vị trí,
  rồi chọn lại.
- "Các khoảng phải phủ đúng từ 1 đến 5, không chồng lấn hoặc bỏ trống ranh giới." — sửa các
  khoảng khuyến nghị.
- "Trợ lý AI chưa sẵn sàng. Bạn vẫn soạn bộ tiêu chí được." — đọc lý do đi kèm và báo quản trị
  viên. Bạn vẫn tự soạn hoặc dùng lại bộ tiêu chí của vị trí khác được.

### Ứng viên và CV

- "Chưa tạo được chính sách mặc định nên chưa thêm được ứng viên." — quản trị viên bấm
  **Thử lại** (hoặc **Tạo hoặc gia hạn chính sách**) ở **Cài đặt**.
- "Chưa lưu được. Kiểm tra lại các ô báo lỗi rồi lưu lại." — xem dòng báo đỏ ngay dưới từng ô còn
  thiếu và điền đủ.
- "Chọn chính sách …", "Chọn CV này từ đâu có.", "Chọn ngày giờ hết hạn đồng ý, tối đa 7 ngày kể
  từ hôm nay.", "Đánh dấu ô này nếu ứng viên đã đồng ý.", "Đánh dấu ô này để xác nhận là dữ liệu
  giả." — chọn hoặc đánh dấu đúng ô đang báo lỗi rồi bấm **Lưu ứng viên** lại.
- "Ứng viên đã rút lại đồng ý nên không gia hạn được." — đồng ý đã rút lại không mở lại được;
  không tạo mới nếu ứng viên không đồng ý lại.
- "Chọn thời điểm muộn hơn hạn hiện tại." / "Hạn mới vượt thời hạn tối đa của chính sách." — chọn
  ngày giờ sau hạn hiện tại và không quá 7 ngày từ hiện tại cũng như không quá hạn các chính sách
  của hồ sơ.
- "Email hoặc số điện thoại không khớp với hồ sơ này. Kiểm tra lại đúng ứng viên đã đồng ý." —
  kiểm tra lại đúng địa chỉ email hoặc số điện thoại đã lưu trước khi hết hạn để tránh gia hạn
  nhầm người.
- "Hồ sơ đã có tài liệu trùng nội dung. Hãy kiểm tra bản hiện có." — kiểm tra bản đã có; chỉ bấm
  **Vẫn lưu tệp này** khi thật cần.
- "Tệp PDF được mã hóa. Hãy chọn bản không đặt mật khẩu." — dùng bản không có mật khẩu.
- "Không tìm thấy chữ đọc được. Hãy chọn PDF có lớp văn bản." — dùng PDF xuất từ trình soạn thảo,
  không dùng ảnh chụp hay bản scan. Nếu không có, chấm tay và dùng **Tôi đã đọc CV và chấm theo CV
  này**.
- "Tệp PDF có biểu mẫu, liên kết không an toàn hoặc nội dung tương tác…" — các liên kết web,
  email và điện thoại thông thường vẫn được nhận; nếu bị từ chối, in CV ra Microsoft Print to PDF
  rồi tải bản mới.
- "Tệp vượt giới hạn kích thước cho phép." / "Tệp PDF vượt giới hạn số trang." — dùng tệp dưới 10
  MB và 100 trang.
- "Tệp PDF bị hỏng hoặc chưa đầy đủ." / "Dữ liệu tệp không có chữ ký định dạng PDF hợp lệ." — xuất
  lại tệp PDF.
- "Kho tài liệu không đủ chỗ trống." — báo quản trị viên.
- "Hàng đợi đã đầy. Một số tệp chưa được thêm." — chờ các tệp đang gửi xong rồi thêm tiếp.

### Hồ sơ ứng tuyển và sàng lọc

- "Ứng viên đã có hồ sơ cho vị trí trong phạm vi này." — mở hồ sơ ứng tuyển đã có.
- "Vị trí cần mô tả công việc và bộ tiêu chí hiện tại đã được duyệt." — duyệt JD và bộ tiêu chí
  của vị trí.
- "Chỉ quản trị viên mới mở lại được hồ sơ này." — nhờ quản trị viên.
- "Nhập lý do chuyển giai đoạn." — nhập lý do khi quay lại giai đoạn trước.
- "Không đọc được chữ trong CV. Chấm tay hoặc tải bản PDF có chữ." — làm theo thông báo.
- "AI đang chạy lượt cũ cho hồ sơ này…" — chờ rồi bấm **Thử lại**.

### Chấm điểm và AI

- "Chưa mở được màn hình chấm điểm" kèm "Ứng viên đã lưu trữ…" hoặc "Quyền hoặc đồng ý của ứng
  viên chưa có hiệu lực…" — khôi phục ứng viên, hoặc xem hay gia hạn đồng ý trong hồ sơ ứng viên.
- "Chưa có CV để xem" — tải CV ở mục **Tài liệu CV**. Bạn vẫn chấm được theo bộ tiêu chí.
- "Ghi vì sao sửa rồi mới lưu được." — điền **Vì sao bạn sửa điểm? (bắt buộc)**.
- "Mức đã chọn cao hơn mức mà bằng chứng cho phép…" — chọn thêm bằng chứng về kinh nghiệm làm việc hoặc
  hạ mức.
- "Chỉ chấm mức 1–5 khi đã xác nhận bằng chứng trong CV. Chưa có bằng chứng thì để Chưa rõ." — chọn bằng
  chứng hoặc để **Chưa rõ**.
- "Một thông tin trong CV được trích dẫn đã bị loại hoặc vừa được xác nhận lại…" — tải lại rồi chọn lại bằng
  chứng.
- "Đề xuất AI đã gắn không còn hợp lệ nên đã bỏ gắn…" — lưu lại không kèm đề xuất, hoặc chạy lại
  AI.
- "AI chưa khả dụng" — đọc lý do. Các lý do về tệp mô hình, chương trình chạy mô hình hay cấu hình
  là việc của quản trị viên. Trong lúc đó, chấm tay.
- "Chạy đề xuất AI không thành công" — đọc lý do. Thiếu RAM thì đóng bớt chương trình rồi bấm
  **Chạy lại**. CV quá dài thì chấm tay. Chưa có chữ CV thì bấm **Đọc CV** ở mục **Thông tin trong
  CV** rồi bấm **Chạy lại**.
- "Ổ đĩa không đủ chỗ cho mô hình…" (**Mô hình AI**) — giải phóng dung lượng rồi bấm lại.
- "Hugging Face không cho tải tệp này…" — nhập gói mô hình từ USB chuẩn bị trên máy khác.
- "Mất kết nối khi tải…" — bấm **Tải AI về** để tải tiếp từ chỗ đã dừng.
- "Tệp nhận được không khớp mã kiểm tra nên đã bị bỏ…" — bấm lại **Tải AI về**.
- "Thư mục này chưa có đủ hai tệp mô hình đúng tên." hoặc "Tệp mô hình sai kích thước, có thể chưa
  chép xong…" — chép lại cả thư mục `CV-Manager-models` rồi bấm **Nhập**.
- "Tệp mô hình đang bị chương trình khác giữ nên chưa kiểm tra hay thay được…" — đợi vài phút rồi
  thử lại.
- "Đang có một lần tải hoặc nhập khác chạy." — đợi lần đó xong, hoặc bấm **Dừng**.
- "Chưa có bản chữ của CV" khi đang ẩn tên khi chấm — bấm **Hiện lại tên ứng viên** để xem PDF.
- "Kết quả kiểm tra đã quá hạn giữ trong bộ nhớ; chạy lại kiểm tra." — chạy lại kiểm tra công
  bằng.

### Sao lưu và khôi phục

- "Không ghi được vào thư mục này…" — tạo thư mục trước, rồi gõ đủ đường dẫn, ví dụ
  `E:\Sao lưu CV Manager`.
- "Không lưu vào thư mục cài hoặc thư mục dữ liệu ứng dụng…" — chọn thư mục khác, tốt nhất trên ổ
  đĩa khác.
- "Ổ đĩa đích không đủ chỗ trống để sao lưu…" — giải phóng dung lượng hoặc chọn ổ khác.
- "Ổ đĩa đích không hỗ trợ phân quyền ghi cho tài khoản này…" — chọn ổ đĩa khác.
- "Bản sao lưu vừa ghi đọc lại không khớp…" — ổ đích có thể lỗi; thử ổ khác.
- "Không sao lưu được cơ sở dữ liệu…" / "Kho tài liệu đang bận nên chưa sao lưu được…" — thử lại
  sau ít phút.
- "Thiếu tệp hồ sơ trong kho tài liệu…" / "Có tệp hồ sơ không khớp mã kiểm tra…" — gửi thư mục
  `logs` trong thư mục dữ liệu cho người phụ trách dự án.
- "Đang có một lần sao lưu hoặc khôi phục khác chạy…" — chờ lần đó xong.
- "Đã dừng sao lưu, chưa tạo bản sao lưu nào." — bấm **Sao lưu ngay** khi muốn làm lại.
- "Hãy mở ứng dụng một lần cho xong rồi sao lưu." / "Cơ sở dữ liệu đã dừng…" — đóng và mở lại ứng
  dụng, rồi sao lưu.
- "Đang có lần khôi phục chưa xong…" — đóng rồi mở lại ứng dụng, rồi sao lưu.
- "Không tìm thấy bản sao lưu trong thư mục này." — chọn thư mục chứa các thư mục `cv-backup-…`,
  hoặc chính một thư mục `cv-backup-…`.
- "Bản sao lưu bị hỏng hoặc thiếu tệp…" / "…định dạng mà phiên bản này không đọc được." — dùng bản
  sao lưu khác. Dữ liệu hiện tại không đổi.
- "Bản sao lưu tạo từ phiên bản ứng dụng mới hơn…" — cài phiên bản đó rồi khôi phục.
- "Bản sao lưu thuộc máy hoặc tài khoản khác…" — chỉ khôi phục được trên đúng máy, tài khoản Windows
  và thư mục dữ liệu đã tạo ra nó.
- "Đã hủy khôi phục." — bạn đã chọn **No** ở hộp hỏi.
- "Đang tải hoặc nhập mô hình AI…" — chờ xong, hoặc bấm **Dừng** ở phần **Mô hình AI**, rồi khôi
  phục.
- "Ổ chứa dữ liệu không đủ chỗ trống để khôi phục…" — giải phóng thêm dung lượng trên ổ chứa dữ
  liệu.
- Khi mở lại ứng dụng để khôi phục, hộp báo "Chưa khôi phục được từ bản sao lưu. Ứng dụng sẽ mở
  tiếp với dữ liệu hiện tại." kèm lý do — dữ liệu hiện tại được giữ nguyên. Nếu lý do là không tìm
  thấy bản sao lưu, cắm lại ổ chứa nó rồi yêu cầu khôi phục lại. Lý do khác: gửi thư mục `logs` cho
  người phụ trách dự án. Các câu mở đầu khác của hộp này: xem các bước khôi phục ở
  [mục 18](#18-cài-đặt).
- "Đang kiểm tra một bản sao lưu khác…" — chờ lần **Kiểm tra** trước xong.
- "Hãy gõ đủ đường dẫn thư mục chứa bản sao lưu…" — gõ cả ổ đĩa, ví dụ `E:\Sao lưu CV Manager`.
- "Đã khôi phục dữ liệu nhưng chưa đưa xong tệp hồ sơ vào kho tài liệu…" — cắm lại ổ chứa bản sao
  lưu rồi mở lại ứng dụng; xem [Hướng dẫn vận hành mục 8](HUONG_DAN_VAN_HANH.md#8-sao-lưu-và-khôi-phục).

### Báo cáo và xóa dữ liệu

- "Báo cáo vượt 5000 hồ sơ. Chọn công ty hoặc vị trí để thu hẹp." — thu hẹp bộ lọc.
- "Chưa tạo được tệp. Bấm lại để thử." — bấm lại **Tải bảng Excel (.csv)**.
- "Chưa tạo được báo cáo. Thử lại." (khi in hoặc lưu PDF) — bấm lại **In hoặc lưu PDF**.
- "Chính sách xóa dữ liệu của hồ sơ không cho phép xóa lúc này." — chưa xóa được hồ sơ này.
- "Dữ liệu của ứng viên vừa thay đổi; tải lại rồi thử lại." — tải lại rồi xóa lại.

---

## 21. Giới hạn của phiên bản này

- Chỉ dùng cho dữ liệu giả (tổng hợp). Không đưa hồ sơ ứng viên thật vào ứng dụng.
- AI chưa kiểm định độc lập. Mọi đề xuất phải được nhân viên kiểm tra.
- Chỉ đăng nhập được trên bản chạy trên máy này. Dữ liệu nằm trên máy và tài khoản Windows đã
  cài.
- Bộ cài không kèm mô hình AI. Quản trị viên tải hoặc nhập mô hình ở **Cài đặt** → **Mô hình
  AI**.
- Bản sao lưu không được mã hóa và chỉ khôi phục được trên đúng máy, tài khoản Windows và thư mục
  dữ liệu đã tạo ra nó. Ứng dụng không tự xóa bản sao lưu.
- Không tự khôi phục được mật khẩu khi quên; quản trị viên đặt lại mật khẩu cho tài khoản khác và
  người đó bắt buộc đổi mật khẩu ở lần đăng nhập tiếp theo (mục 5, **Đặt lại mật khẩu**). Mọi tài
  khoản đều tự đổi được mật khẩu khi nhớ mật khẩu hiện tại ở **Cài đặt** → **Tài khoản của bạn**.
- Không xóa được tài khoản, vị trí riêng lẻ, JD hay phiên bản bộ tiêu chí; chỉ lưu trữ hoặc tạo
  phiên bản mới. Quản trị viên có thể xóa vĩnh viễn công ty (kể cả đã có vị trí và dữ liệu bên
  trong) và xóa vĩnh viễn dữ liệu ứng viên.
- Tối đa 100 tài khoản, tính cả tài khoản đã vô hiệu hóa.
- Chưa có phân công hồ sơ cho nhân viên.
- Không sửa được hồ sơ ứng viên đã có CV. Sửa hồ sơ chưa có CV sẽ ẩn hồ sơ ứng tuyển, điểm chấm và
  đề xuất AI cũ.
- Đồng ý của ứng viên có hạn tối đa 7 ngày mỗi lần ghi nhận và gia hạn được từng ứng viên. Chưa có
  gia hạn theo lô. Ứng dụng không tự xóa hồ sơ hết hạn; quản trị viên xóa vĩnh viễn từng hồ sơ hoặc
  chọn nhiều hồ sơ để xóa.
- Hệ thống không tự gộp ứng viên trùng.
- CV phải là PDF có lớp chữ, tối đa 10 MB và 100 trang.
- Tệp CSV ghi tên thật và không bị xóa khi xóa dữ liệu ứng viên.
