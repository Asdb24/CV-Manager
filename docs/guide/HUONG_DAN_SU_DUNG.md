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
12. [Sàng lọc lô](#12-sàng-lọc-lô)
13. [Màn hình đánh giá](#13-màn-hình-đánh-giá)
14. [Kiểm tra CV, dòng thời gian, chấm ẩn danh, kiểm tra công bằng](#14-kiểm-tra-cv-dòng-thời-gian-chấm-ẩn-danh-kiểm-tra-công-bằng)
15. [Đối chiếu](#15-đối-chiếu)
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
- **AI chưa qua kiểm định độc lập.** Dải trên cùng của ứng dụng luôn ghi "AI chưa qua kiểm định
  độc lập". Bạn cần đọc CV và kiểm tra mọi đề xuất trước khi dùng.
- **"Chưa rõ" không bao giờ là 0.** Thiếu căn cứ trong CV thì để mức **Chưa rõ**. Khi một tiêu
  chí có trọng số lớn hơn 0 còn ở "Chưa rõ", hồ sơ chưa có tổng điểm và khuyến nghị là "Chờ bổ
  sung".
- **Hồ sơ ứng tuyển gắn cố định với phiên bản bộ tiêu chí đã duyệt.** Khi tạo hồ sơ ứng tuyển,
  ứng dụng ghim JD và bộ tiêu chí đã duyệt hiện hành của vị trí. Hồ sơ đó luôn được chấm theo
  phiên bản đã ghim, kể cả khi vị trí duyệt bộ tiêu chí mới sau này.
- **Ước tính AI không thành điểm và không vào báo cáo.** Thứ tự theo ước tính AI ở bảng sàng
  lọc, kết quả kiểm tra công bằng, gợi ý kiểm tra CV và dòng thời gian đều chỉ để tham khảo. Chúng
  không đổi điểm, thứ tự đã chấm hay kết quả của hồ sơ.
- **Chỉ dùng dữ liệu tổng hợp.** Phiên bản này chỉ dùng cho dữ liệu tổng hợp (giả định), không
  dùng cho hồ sơ ứng viên thật. Dải trên cùng ghi "Chỉ dùng dữ liệu tổng hợp" khi cửa sổ đủ rộng.
  Khi thêm ứng viên, bạn phải đánh dấu ô xác nhận điều này.

---

## 2. Thiết lập lần đầu

Màn hình này chỉ hiện một lần, khi bản cài chưa có quản trị viên. Người cài máy làm bước này và
trở thành quản trị viên.

> **Cảnh báo: không đặt lại được mật khẩu quản trị viên duy nhất.** Màn hình ghi: "Hãy ghi nhớ mật
> khẩu: hiện chưa có cách đặt lại mật khẩu quản trị viên duy nhất." Bạn có thể tự đổi mật khẩu sau
> khi đăng nhập (mục 3 và mục 18), nhưng nếu quên mật khẩu thì cần một quản trị viên khác đặt lại.
> Hãy cất mật khẩu ở nơi an toàn trước khi bấm tạo, rồi tạo thêm một quản trị viên thứ hai (mục 5).

Dữ liệu được lưu riêng trên máy và tài khoản Windows đang dùng, không gửi lên mạng. Ứng dụng chỉ
dùng mạng để tải mô hình AI khi bạn bấm tải, và để hỏi phiên bản mới ([mục 18](#18-cài-đặt)).

1. Mở ứng dụng. Trước hết một cửa sổ nhỏ hiện "Đang mở ứng dụng…". Lần đầu mở có thể mất vài
   phút để chuẩn bị cơ sở dữ liệu. Sau đó cửa sổ chính mở và có thể hiện "Đang mở không gian làm
   việc…" trong vài giây.
2. Ở biểu mẫu **Thiết lập lần đầu**, điền đủ các ô (ô nào cũng bắt buộc):
   - **Tên cơ quan**: từ 1 đến 200 ký tự.
   - **Tên đăng nhập của quản trị viên**: chữ thường không dấu, số, dấu chấm, gạch dưới hoặc
     gạch ngang; bắt đầu bằng chữ hoặc số; tối đa 64 ký tự. Ô này tự đổi chữ hoa thành chữ
     thường.
   - **Mật khẩu**: từ 15 đến 128 ký tự. Một câu dễ nhớ là lựa chọn tốt.
   - **Nhập lại mật khẩu**: phải giống ô trên, nếu không sẽ hiện "Hai mật khẩu chưa khớp."
   - Đánh dấu ô "Tôi hiểu bản này chỉ dùng cho dữ liệu tổng hợp, không dùng cho hồ sơ ứng viên
     thật."
3. Khi còn thiếu, ứng dụng hiện "Còn thiếu: {danh sách}." và khóa nút gửi.
4. Bấm **Tạo và đăng nhập**. Nút đổi thành **Đang tạo…**. Xong, bạn được đăng nhập ngay.
5. Ngay sau đó, màn **Thêm AI đề xuất điểm** hiện ra trong khung làm việc bình thường. Nếu máy còn
   thiếu mô hình AI, màn hình tự quét các ổ đĩa trên máy (chỉ đọc tên và kích thước tệp, không mở
   nội dung tệp) để tìm các tệp mô hình đã có sẵn. Bạn có thể chọn:
   - **Dùng bản có trên máy** nếu tìm thấy tệp phù hợp (ví dụ đã tải bằng LM Studio hoặc nằm trên
     USB đang cắm);
   - **Tải về** để tải hai tệp mô hình từ Hugging Face (khoảng 5,6 GB; cần khoảng 6,2 GB ổ trống
     và từ 16 GB RAM);
   - **Nhập từ thư mục** rồi bấm **Nhập** để chép từ USB hoặc một thư mục có sẵn;
   - **Để sau** (hoặc **Vào phần mềm, tiếp tục chạy nền** khi đang tải hay nhập; **Bắt đầu sử
     dụng** nếu hai mô hình đã có đủ), hay chọn mục bất kỳ ở thanh bên để vào làm việc. Rời màn
     không dừng việc đang tải hay nhập, nhưng dừng việc quét máy.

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

1. Ở màn **Đăng nhập phần mềm**, mục **Không gian làm việc** chỉ hiện thông tin ("Cục bộ",
   "Dữ liệu độc lập trên máy này"). Bạn không cần chọn gì.
2. Nhập **Tên đăng nhập** và **Mật khẩu**. Nút hình mắt (**Hiện mật khẩu** / **Ẩn mật khẩu**)
   cho xem lại mật khẩu đã gõ.
3. Bấm **Đăng nhập**.

Lưu ý:

- Ô tên đăng nhập ở màn này không tự đổi sang chữ thường. Hãy gõ đúng chữ thường như lúc tạo.
- Mỗi tài khoản được thử 5 lần trong 60 giây. Nhập sai nhiều lần thì chờ một phút rồi thử lại.

### Bố cục màn hình

- Thanh bên trái chia theo nhóm: "Trang chủ" (**Tổng quan**), "Tuyển dụng" (**Công ty**,
  **Vị trí tuyển dụng**), "Xử lý hồ sơ" (**Ứng viên**, **Đánh giá hồ sơ**, **Đối chiếu**,
  **Báo cáo**) và "Trao đổi" (**Tin nhắn**, **Thông báo chung**, hiện theo quyền). Số cạnh
  **Đánh giá hồ sơ** là số hồ sơ chưa chấm. Cửa sổ hẹp thì thanh bên thu lại, bấm nút ba gạch ở
  góc trái trên cùng để mở.
- Cuối thanh bên có trạng thái kết nối ("Dữ liệu lưu trên máy này"), nút **Cài đặt**, nút tài
  khoản và biểu tượng **Đăng xuất**.
- Nút tài khoản ghi chữ cái đầu, tên hiển thị (hoặc tên đăng nhập nếu chưa đặt tên hiển thị) và
  vai trò. Bấm vào sẽ mở **Cài đặt**. Tên hiển thị mới của chính bạn hiện ở nút này từ lần đăng
  nhập sau.
- Nút **Thu gọn thanh điều hướng** đổi thanh bên thành cột biểu tượng. Nút hình mặt trời hoặc mặt
  trăng ở góc phải trên cùng đổi giữa giao diện sáng và tối.
- **Tìm nhanh** ở góc phải trên cùng (hoặc phím Ctrl+K) tìm ứng viên, công ty, vị trí, hồ sơ và
  mở thẳng một màn. Ứng viên và công ty được tìm trong toàn bộ dữ liệu; vị trí và hồ sơ ứng tuyển
  chỉ được tìm trong số gần đây. Khi đang bật chấm ẩn danh, ô này không tìm theo tên thật của ứng viên.
- Trang **Tổng quan** là trang đầu sau khi đăng nhập. Trang có "Các bước làm việc chính", số liệu
  của cả đơn vị ("Tổng hồ sơ ứng tuyển", "Chờ chấm điểm", "Đang phỏng vấn", "Đã tuyển"), hai biểu
  đồ và danh sách "Hồ sơ đang chờ chấm".
- Danh sách tự làm mới mỗi 30 giây và khi bạn quay lại cửa sổ ứng dụng.

### Phiên làm việc

- Một phiên có hiệu lực 12 giờ.
- Tải lại trang (F5) vẫn giữ phiên. Đóng cửa sổ rồi mở lại thì phải đăng nhập lại.
- Phiên cũ vẫn còn trên máy chủ đến khi hết hạn. Mỗi tài khoản có tối đa 10 phiên mở. Khi vượt,
  ứng dụng hiện nút **Đóng phiên cũ nhất và đăng nhập**. Thiết bị đang dùng phiên đó sẽ bị đăng
  xuất ở thao tác tiếp theo.
- Khi quản trị viên **thu hồi phiên** của bạn, các phiên bị thu hồi đóng ngay; bạn đăng nhập lại
  bằng mật khẩu đang dùng.
- Khi quản trị viên **đặt lại mật khẩu** của bạn, mọi phiên đang mở đóng ngay; bạn đăng nhập bằng
  mật khẩu tạm thời rồi bắt buộc đặt mật khẩu mới ở màn **Đổi mật khẩu** trước khi vào ứng dụng.
- Để tự đổi mật khẩu bất cứ lúc nào, mở **Cài đặt** → **Phiên làm việc** và bấm **Đổi mật khẩu**.
  Sau khi đổi thành công, các phiên đăng nhập khác của tài khoản sẽ tự động kết thúc.
- Khi phiên hết hạn, bị vô hiệu hóa hoặc bị đổi vai trò, ứng dụng hiện "Phiên đã đóng hoặc quyền
  không còn hợp lệ. Đăng nhập lại để tiếp tục."
- Để xem phiên còn hạn đến khi nào, mở **Cài đặt** và bấm **Kiểm tra lại phiên**.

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

| Việc                                                                 | Nhân viên tuyển dụng | Quản trị viên |
| -------------------------------------------------------------------- | -------------------- | ------------- |
| Xem, thêm, sửa, lưu trữ, khôi phục công ty, vị trí, JD               | Có                   | Có            |
| Xóa vĩnh viễn công ty chưa từng có vị trí tuyển dụng                 | Không                | Có            |
| Soạn và duyệt bộ tiêu chí, dùng trợ lý AI soạn bộ tiêu chí           | Có                   | Có            |
| Thêm, sửa, gỡ ứng viên, rút lại đồng ý, tải CV                       | Có                   | Có            |
| Tạo hồ sơ ứng tuyển, chuyển giai đoạn                                | Có                   | Có            |
| Mở lại hồ sơ "Đã tuyển" hoặc "Không tiếp tục" về "Đã nhận"           | Không                | Có            |
| Sàng lọc lô, chấm lại, chấm điểm, chạy AI, kiểm tra công bằng        | Có                   | Có            |
| Đối chiếu, báo cáo, tải CSV, in hoặc lưu PDF                         | Có                   | Có            |
| Quản lý tài khoản nhân viên                                          | Không                | Có            |
| Tạo hoặc gia hạn chính sách riêng tư mặc định                        | Không                | Có            |
| Xem danh sách "Hồ sơ hết hạn đồng ý", xóa vĩnh viễn dữ liệu ứng viên | Không                | Có            |
| Nhắn tin hỗ trợ, đọc thông báo chung                                 | Có                   | Có            |
| Đăng, lưu trữ, xóa thông báo chung; xóa tin nhắn                     | Không                | Có            |
| Tải, nhập, kiểm tra mô hình AI; sao lưu và khôi phục                 | Không                | Có            |

Không có bước duyệt riêng theo vai trò. Người bấm duyệt bộ tiêu chí được ghi lại là người duyệt.

---

## 5. Tài khoản nhân viên (quản trị viên)

Mở **Cài đặt**, khối **Tài khoản nhân viên**. Nhân viên tuyển dụng chỉ thấy câu "Bạn chưa có
quyền quản lý tài khoản nhân viên. Liên hệ quản trị viên nếu cần thay đổi quyền."

Bảng có các cột **Tên đăng nhập**, **Tên hiển thị** (hiện "Chưa đặt" nếu để trống), **Vai trò**,
**Trạng thái** ("Đang hoạt động" / "Đã vô hiệu hóa") và **Thao tác** (**Chỉnh sửa**, **Phiên đăng
nhập**, **Đặt lại mật khẩu**). Mỗi lần tải 25 tài khoản; bấm **Tải thêm tài khoản** để xem tiếp.

### Thêm tài khoản

1. Bấm **Thêm tài khoản**.
2. Nhập **Tên đăng nhập** (1–64 ký tự, cùng quy tắc như tên quản trị viên). Ô này không tự đổi
   sang chữ thường; hãy gõ chữ thường.
3. Nếu muốn, nhập **Tên hiển thị (không bắt buộc)**: tối đa 80 ký tự, một dòng. Tên này hiện ở nút
   tài khoản, Cài đặt, bảng tài khoản và hộp thoại **Nhắn cho nhân viên**; các mục khác vẫn hiện
   tên đăng nhập. Để trống thì ứng dụng hiện tên đăng nhập.
4. Chọn **Vai trò**: **Quản trị viên** hoặc **Nhân viên tuyển dụng**.
5. Nhập **Mật khẩu ban đầu** (15–128 ký tự).
6. Bấm **Lưu tài khoản**. Thành công hiện "Đã tạo tài khoản."
7. Báo tên đăng nhập và mật khẩu ban đầu cho người dùng bằng kênh an toàn.

### Sửa tên hiển thị, vai trò hoặc vô hiệu hóa

1. Bấm **Chỉnh sửa** ở dòng của tài khoản.
2. Sửa **Tên hiển thị** (xóa trắng để quay về tên đăng nhập), đổi **Vai trò**, hoặc bỏ chọn ô
   **Tài khoản hoạt động** để vô hiệu hóa.
3. Khi vô hiệu hóa, đánh dấu thêm ô **Xác nhận vô hiệu hóa tài khoản này**.
4. Bấm **Lưu tài khoản**. Thành công hiện "Đã cập nhật tài khoản."

Để kích hoạt lại tài khoản đã vô hiệu hóa, bấm **Chỉnh sửa**, đánh dấu ô **Tài khoản hoạt động**,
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
3. Bấm **Đặt lại mật khẩu**. Thành công hiện "Đã đặt lại mật khẩu cho … Mọi phiên của người này
   đã đóng."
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

### Phiên đăng nhập và thu hồi phiên

1. Bấm **Phiên đăng nhập** ở dòng của tài khoản. Hộp thoại liệt kê các phiên đang mở trước, sau
   đó các phiên đã kết thúc hoặc hết hạn trong 7 ngày qua, với cột **Bắt đầu**, **Hết hạn**,
   **Trạng thái** và **Thao tác**.
2. Trạng thái là "Đang mở", "Đã hết hạn", "Phiên bạn đang dùng" hoặc "Đã kết thúc" kèm lý do
   ("Đăng xuất", "Đã thu hồi", "Đặt lại mật khẩu", "Đổi mật khẩu", "Đổi vai trò hoặc trạng thái",
   "Thay bằng phiên mới", "Khôi phục bản sao lưu").
3. Bấm **Thu hồi phiên** ở một phiên đang mở để đóng riêng phiên đó, hoặc **Thu hồi mọi phiên**
   rồi **Xác nhận thu hồi** để đóng mọi phiên đang mở của người đó. Người đó phải đăng nhập lại.
4. Bấm **Tải lại** để xem danh sách mới nhất.

Ứng dụng không ghi địa chỉ mạng, tên máy hay thời điểm dùng gần nhất của phiên. Phiên bạn đang
dùng không có nút thu hồi; hãy dùng **Đăng xuất**.

### Không làm được

- Đổi tên đăng nhập ("Tên đăng nhập không thể thay đổi.").
- Tự đặt lại mật khẩu khi đã quên. Bạn tự đổi được mật khẩu của chính mình khi nhớ mật khẩu hiện
  tại (**Cài đặt** → **Phiên làm việc** → **Đổi mật khẩu**). Nếu đơn vị chỉ có một quản trị viên và
  người này quên mật khẩu thì không lấy lại được trong ứng dụng; nên có ít nhất hai quản trị viên.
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
- Mỗi trang 20 công ty; dùng **Trang tiếp** và **Về trang đầu**.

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
- Xóa vĩnh viễn (chỉ quản trị viên): mở công ty đang hoạt động hoặc đã lưu trữ chưa từng có vị trí
  tuyển dụng nào (kể cả vị trí đã lưu trữ), bấm **Xóa vĩnh viễn**, nhập `XÓA` và xác nhận. Thao
  tác không thể hoàn tác và xóa luôn lịch sử thay đổi của công ty; các bản sao lưu tạo trước khi
  xóa vẫn còn công ty này. Nếu công ty đã từng có vị trí tuyển dụng, hệ thống từ chối xóa — hãy
  dùng **Lưu trữ công ty**.

---

## 7. Vị trí tuyển dụng và JD

Mở mục **Vị trí tuyển dụng**, chọn một công ty trong bảng. Bấm **Đổi công ty** để chọn công ty
khác.

Một vị trí có bốn tab: **Mô tả**, **Nguồn**, **Tiêu chí**, **Hồ sơ**. Phần soạn JD, nguồn và bộ
tiêu chí nằm ngay trong tab tương ứng.

Trang chi tiết công ty cũng có phần **Vị trí và tiêu chí đánh giá** để đổi tên, lưu trữ, khôi
phục vị trí và soạn JD, nguồn, bộ tiêu chí. Bốn tab và danh sách hồ sơ ứng tuyển chỉ có ở mục
**Vị trí tuyển dụng**.

### Tìm vị trí

- Gõ tên vị trí vào ô tìm (tối đa 120 ký tự) rồi bấm **Tìm**.
- Đánh dấu **Gồm vị trí đã lưu trữ** để thấy cả vị trí đã lưu trữ. Cần làm vậy trước khi khôi
  phục một vị trí.
- Mỗi trang 20 vị trí; dùng **Trang tiếp** và **Trang đầu**.

### Tạo vị trí nhanh

Bấm **Tạo vị trí nhanh** để tạo vị trí kèm JD trong một hộp thoại:

1. Chọn công ty ở **Công ty khách hàng**, hoặc bấm **Tạo công ty mới** và nhập **Tên công ty**.
2. Nhập **Tên vị trí tuyển dụng**.
3. Dán JD vào **Nội dung mô tả công việc (JD)**, hoặc để trống và thêm sau.
4. Chọn **Duyệt JD ngay** (chọn sẵn) hoặc **Lưu nháp JD**. Mở **Tùy chọn nâng cao (Nguồn JD, ngày
   tham chiếu)** nếu cần.
5. Bấm **Tạo vị trí**.

Ứng dụng lưu lần lượt công ty, vị trí rồi JD. Mất kết nối giữa chừng thì phần đã lưu được giữ; ứng
dụng làm tiếp từ bước còn thiếu và không tạo trùng. Nếu đã đóng hộp thoại, bấm **Tiếp tục tạo vị trí
nhanh** ở màn vị trí.

### Tạo, sửa tên, lưu trữ vị trí

1. Bấm **Tạo vị trí mới** để mở khối nhập. Nhập **Tên vị trí mới** (bắt buộc, tối đa 200 ký tự),
   bấm **Tạo vị trí**.
2. Để đổi tên, bấm **Sửa tên**, sửa ô **Tên vị trí để sửa** rồi bấm **Lưu tên**.
3. Để lưu trữ, bấm **Lưu trữ vị trí**, rồi **Xác nhận lưu trữ vị trí**. Vị trí ngừng nhận chỉnh
   sửa; lịch sử được giữ.
4. Để khôi phục, bấm **Khôi phục vị trí**, rồi **Xác nhận khôi phục vị trí**. Công ty phải được
   khôi phục trước.

### Soạn JD

JD không sửa tại chỗ. Mỗi lần lưu tạo một phiên bản mới, và phiên bản đó trở thành JD đang dùng,
kể cả khi chỉ lưu nháp.

1. Trong tab **Mô tả**, tìm khối **Soạn phiên bản JD mới**. Để dựa trên bản cũ, mở **JD đã lưu và lịch sử** và bấm
   **Soạn bản mới từ JD {n}**.
2. Nhập **Nội dung JD** (bắt buộc, tối đa 20000 ký tự).
3. Nhập **Nguồn JD** (bắt buộc, tối đa 500 ký tự).
4. Nhập **Ngày tham chiếu cố định** theo dạng YYYY-MM-DD, hoặc để trống.
5. Bấm **Lưu nháp JD** hoặc **Duyệt JD mới**.

> **Lưu JD mới làm vị trí mất bộ tiêu chí hiện hành.** Nếu vị trí đã có bộ tiêu chí hiện hành,
> ứng dụng cảnh báo trước. Sau khi lưu JD mới, vị trí không nhận hồ sơ ứng tuyển mới cho tới khi
> bạn duyệt một bộ tiêu chí theo JD mới. Bấm **Giữ JD hiện tại** nếu chưa muốn đổi. Hồ sơ ứng
> tuyển đã tạo vẫn giữ JD và bộ tiêu chí đã ghim.

### Nguồn năng lực và kiến thức

Mỗi tiêu chí phải gắn với ít nhất một nguồn đã duyệt. Mở tab **Nguồn**, phần
**Nguồn năng lực và kiến thức của vị trí**:

1. Nhập **Tên nguồn**, **Nội dung nguồn**, **Xuất xứ nguồn**, **Giấy phép / quyền sử dụng**. Cả
   bốn ô bắt buộc, mỗi ô tối đa 4000 ký tự.
2. Bấm **Lưu nháp nguồn** hoặc **Duyệt nguồn mới**. Để sửa nguồn đã có, bấm **Soạn bản nguồn
   mới**.

### Khi nào vị trí nhận hồ sơ

Vị trí nhận hồ sơ ứng tuyển khi JD đang dùng đã được duyệt và có bộ tiêu chí đã duyệt theo đúng
JD đó. Danh sách vị trí ghi "Đã có bộ tiêu chí hiện hành" hoặc "Chưa có bộ tiêu chí hiện hành".

---

## 8. Bộ tiêu chí

Quy tắc chấm, như ứng dụng ghi: "Mức 1 đến 5; thiếu căn cứ thì để mức Chưa rõ, không tính là 0.
Nếu tiêu chí có trọng số lớn hơn 0 chưa có mức đánh giá thì chưa có điểm tổng. Tổng trọng số
phải đúng 100. Hệ thống tính tổng điểm từ mức nhân viên đã chấm."

### Soạn bộ tiêu chí

1. Trong tab **Tiêu chí**, bấm **Soạn bộ tiêu chí mới**. Để dựa trên bản cũ, mở **Bộ tiêu chí đã lưu và
   lịch sử** và bấm **Soạn bản mới từ bộ tiêu chí {n}**.
2. Nhập **Tên bộ tiêu chí** và chọn **JD được tham chiếu**. Chọn đúng bản JD đang dùng (số JD
   có ghi "(đang dùng)" trong **JD đã lưu và lịch sử**, danh sách chọn ghi "hiện hành"), và bản
   đó phải đã duyệt. Bộ tiêu chí duyệt theo một JD cũ vẫn được duyệt, nhưng không làm vị trí nhận
   hồ sơ.
3. Nhập **Mã cấu hình chấm điểm dự kiến**. Ô này chỉ để tham chiếu nhưng bắt buộc để duyệt.
4. Bấm **Thêm tiêu chí** (tối đa 20). Với mỗi tiêu chí, điền:
   - **Mã tiêu chí ổn định**: chữ thường không dấu, số và dấu gạch dưới; bắt đầu bằng chữ; không
     trùng trong bộ.
   - **Tên tiêu chí**.
   - **Trọng số chính xác**: dùng dấu chấm cho phần thập phân. Tổng các trọng số phải đúng 100;
     hệ thống không tự điều chỉnh.
   - **Yêu cầu công việc**.
   - **Bằng chứng và cách xử lý thiếu dữ liệu**.
   - **Điều kiện bắt buộc**: **Không có điều kiện bắt buộc**, **Phải có bằng chứng** hoặc **Phải
     đạt mức tối thiểu** (khi đó chọn **Mức bắt buộc tối thiểu** từ 1 đến 5).
   - **Nguồn của tiêu chí**: đánh dấu các nguồn đã duyệt.
   - **Mô tả mức 1** đến **Mô tả mức 5**: mỗi mức một mô tả cụ thể, không trùng nhau.
   - Nếu tiêu chí đo theo thời gian, bật **Dùng các khoảng thời lượng theo tháng** và nhập khoảng
     tháng cho từng mức.
   - Dùng **Đưa lên** để đổi thứ tự, **Bỏ tiêu chí** để bỏ.
5. Điền khối **Chính sách khuyến nghị do nhân viên khai báo**:
   - **Khi không đạt điều kiện bắt buộc**: **Khuyến nghị loại** hoặc **Khuyến nghị xem xét**.
   - Khung **Thêm khoảng khuyến nghị** chỉ hiện sau khi đã chọn **Khi không đạt điều kiện bắt
     buộc**.
   - Với mỗi khoảng, nhập **Cận dưới chính xác**, **Cận trên chính xác**, chọn **Cận dưới có
     thuộc khoảng** và **Cận trên có thuộc khoảng** (**Có**/**Không**), chọn **Khuyến nghị của
     khoảng** (**Loại**, **Xem xét** hoặc **Tuyển**), rồi bấm **Thêm khoảng** (tối đa 12 khoảng).
   - Thêm các khoảng theo thứ tự từ thấp đến cao. Khoảng đầu bắt đầu từ 1 và có cận dưới thuộc
     khoảng. Mỗi khoảng sau bắt đầu đúng ở cận trên của khoảng trước, và chỉ một trong hai khoảng
     chứa điểm chung đó. Khoảng cuối kết thúc ở 5 và có cận trên thuộc khoảng.
   - Phải có đủ **Tuyển**, **Xem xét** và **Loại**.
   - Biểu mẫu không đổi được thứ tự khoảng. Thêm sai thứ tự thì bấm **Bỏ khoảng {n}** rồi thêm
     lại.

Không dùng thuộc tính được bảo vệ (giới tính, tôn giáo, chủng tộc, tình trạng hôn nhân, tuổi,
ngày sinh…) làm tiêu chí. Máy chủ chỉ tự chặn khi tên hoặc yêu cầu công việc của tiêu chí chứa
một số cụm từ cố định (ví dụ "giới tính", "tuổi ứng viên", "ngày sinh"). Khi đó ứng dụng báo
"Không dùng thuộc tính được bảo vệ làm tiêu chí tuyển dụng." Các cách viết khác không bị phát
hiện. Bạn phải tự kiểm tra khi đánh dấu cảnh báo của từng tiêu chí.

### Duyệt bộ tiêu chí

1. Bấm **Lưu nháp bộ tiêu chí**.
2. Đọc khối **Kết quả kiểm tra từ máy chủ**. Dòng báo lỗi phải sửa. Dòng cảnh báo có ô đánh dấu.
   Mỗi tiêu chí luôn có một cảnh báo yêu cầu tác giả kiểm tra mức mô tả, tính liên quan công việc
   và thuộc tính được bảo vệ.
3. Đọc từng cảnh báo và đánh dấu đủ mọi ô. Sửa bất kỳ ô nào trong biểu mẫu sẽ bỏ các dấu đã
   đánh; khi đó lưu nháp lại và đánh dấu lại.
4. Bấm **Duyệt bộ tiêu chí mới**. Phiên bản này trở thành bộ tiêu chí hiện hành ngay. Khi JD
   được chọn hoặc một nguồn được trích còn là bản nháp, nút này bị khóa kèm lý do. Duyệt bản
   nháp luôn tạo ra phiên bản mới, nên duyệt xong hãy chọn lại: bản JD ghi "đã duyệt, hiện hành" ở ô
   **JD được tham chiếu**, hoặc bản nguồn đã duyệt ở từng tiêu chí.

Nếu chưa đủ điều kiện, ứng dụng hiện "Bộ tiêu chí chưa đủ điều kiện duyệt. Kiểm tra các mục
được báo bên dưới."

### Phiên bản

- Mỗi lần lưu tạo một phiên bản mới. Không có chức năng xóa hay bỏ duyệt một phiên bản.
- Muốn thay đổi bộ tiêu chí đang dùng, bạn soạn và duyệt một phiên bản mới. Hồ sơ ứng tuyển cũ
  vẫn giữ phiên bản đã ghim. Để AI xếp lại các hồ sơ cũ theo bộ mới, dùng chấm lại (xem
  [mục 12](#chấm-lại-theo-bộ-tiêu-chí-mới)).
- Nếu người khác lưu trước, ứng dụng hiện "Bộ tiêu chí đã có phiên bản mới. Chọn “Đọc bản mới”
  rồi đối chiếu bản sửa." Bấm **Đọc bản mới**, hoặc **Áp dụng lại**.
- Khi còn nội dung chưa lưu mà bạn chọn vị trí khác (hoặc bấm **Tạo vị
  trí mới**), ứng dụng hỏi "Nội dung chưa lưu. Bạn muốn rời phần đang sửa?" Chuyển sang mục khác ở
  thanh bên hoặc bấm **Đổi công ty** thì không có câu hỏi này: ứng dụng giữ nội dung đang soạn và
  hiện lại khi bạn quay về công ty đó. Đăng xuất, tải lại trang hoặc đóng ứng dụng thì nội dung chưa
  lưu bị mất, nên hãy lưu nháp trước. Cuộc trao đổi với trợ lý AI cũng mất khi rời màn.

### Trợ lý AI soạn bộ tiêu chí

Khung **Trợ lý AI soạn bộ tiêu chí** soạn một bản nháp để bạn sửa và tự duyệt. AI không lưu và
không duyệt bộ tiêu chí.

1. Chọn **JD cho trợ lý đọc** (mặc định là JD đang dùng; bị khóa sau lượt đầu).
2. Chọn **Nguồn gắn cho các tiêu chí của bản nháp** (mặc định là các nguồn đã duyệt).
3. Nhập yêu cầu tuyển dụng: kỹ năng, kinh nghiệm, điều bắt buộc (tối đa 1500 ký tự). Bấm **Gửi
   cho AI soạn**.
4. Chờ. Ứng dụng hiện vị trí trong hàng đợi, rồi "AI đang soạn bản nháp; việc này có thể mất vài
   phút."
5. Đọc bản nháp: số tiêu chí, tổng trọng số, ghi chú của AI, các điểm cần bổ sung và số cảnh
   báo. AI không tự điền chính sách khuyến nghị và mã cấu hình chấm điểm, nên bản nháp nào cũng
   nhắc hai mục này; bạn điền chúng trong biểu mẫu ở bước 8.
6. Muốn chỉnh, nhập vào **Yêu cầu chỉnh bản nháp** và bấm **Gửi yêu cầu chỉnh**. Mỗi cuộc trao
   đổi gửi tối đa 6 yêu cầu; sau đó bấm **Bắt đầu cuộc trao đổi mới**.
7. Bấm **Đưa vào biểu mẫu**. Thao tác này thay toàn bộ nội dung đang soạn trong biểu mẫu.
8. Đọc và sửa từng tiêu chí, trọng số, nguồn và chính sách khuyến nghị, rồi lưu và duyệt như
   trên.

Bản nháp của trợ lý chỉ được giữ tạm 30 phút. Quá hạn thì gửi lại yêu cầu.

---

## 9. Ứng viên

### Trước khi thêm ứng viên

Mỗi ứng viên phải gắn với năm chính sách: nguồn, đồng ý, lưu giữ, xóa dữ liệu và tài nguyên.
Ứng dụng tự tạo (và gia hạn) chúng mỗi khi quản trị viên đăng nhập. Nhân viên tuyển dụng không tự
tạo được, nên quản trị viên phải đăng nhập ít nhất một lần trước. Nếu **Cài đặt** báo "Chưa tạo
được chính sách mặc định…", quản trị viên bấm **Tạo hoặc gia hạn chính sách** (xem
[mục 18](#18-cài-đặt)).

### Thêm ứng viên

1. Mở mục **Ứng viên**, bấm **Thêm ứng viên**.
2. Nhóm **Danh tính và liên hệ**: nhập **Họ và tên** (bắt buộc), **Email** và/hoặc **Số điện
   thoại**. Cần ít nhất email hoặc số điện thoại.
3. Nhóm **Nguồn và chính sách áp dụng**: chọn **Chính sách nguồn**, **Chính sách đồng ý**,
   **Chính sách lưu giữ**, **Chính sách xóa dữ liệu**, **Chính sách tài nguyên**. Khi mỗi loại
   chỉ có một chính sách hợp lệ, ứng dụng chọn sẵn.
4. Chọn **Loại nguồn**: **Nhân viên ghi nhận**, **Ứng viên cung cấp** hoặc **Được giới thiệu**.
   Đổi chính sách nguồn thì phải chọn lại loại nguồn.
5. Nhập **Nội dung ghi nhận nguồn** (bắt buộc, tối đa 2000 ký tự). Đây là lời ghi nhận, chưa
   xác minh độc lập.
6. Nhóm **Đồng ý cho hoạt động tuyển dụng**: chọn **Đồng ý có hiệu lực đến**. Biểu mẫu cho phép
   tối đa 7 ngày kể từ hôm nay và không quá hạn của chính sách đã chọn; mặc định là 6 ngày.
7. Đánh dấu hai ô xác nhận: ghi nhận sự đồng ý rõ ràng, và xác nhận đây là dữ liệu tổng hợp.
8. Bấm **Lưu ứng viên**. Thành công hiện "Đã tạo ứng viên." và mở hồ sơ vừa tạo.

### Phạm vi riêng tư và đồng ý

- Danh sách chỉ hiện "Ứng viên trong phạm vi quyền hiện tại". Khi bạn không được xem tên, dòng
  hiện "Hồ sơ hạn chế truy cập"; khi không được xem liên hệ, cột liên hệ hiện "Không hiển thị".
- Cột **Đồng ý** có ba giá trị: "Đang có hiệu lực", "Đã hết hạn", "Đã rút lại".
- Tìm kiếm (ô **Tìm theo tên hoặc liên hệ**) tìm theo một phần tên, email hoặc số điện thoại, và
  chỉ thấy hồ sơ còn đồng ý hiệu lực. Đánh dấu **Gồm hồ sơ đã gỡ** để thấy cả hồ sơ đã gỡ.
- Khi đồng ý hết hạn hoặc bị rút, hồ sơ hiện "Đồng ý đã hết hạn" hoặc "Đồng ý đã được rút lại".
  Liên hệ, nguồn, lịch sử, gợi ý trùng, tài liệu CV và hồ sơ ứng tuyển bị khóa. Ứng dụng không tự
  xóa các hồ sơ này; quản trị viên xử lý chúng (xem
  [mục 17](#17-xóa-dữ-liệu-theo-yêu-cầu-và-hồ-sơ-hết-hạn-đồng-ý)).

### Hồ sơ ứng viên

Bấm **Xem** ở một dòng để mở **Hồ sơ ứng viên**. Trang gồm:

- **Thông tin hồ sơ**: email, số điện thoại, loại nguồn, ghi nhận nguồn.
- **Theo dõi xử lý**: phiên bản hồ sơ, trạng thái đồng ý và hạn đồng ý.
- **Tài liệu CV** (xem [mục 10](#10-tải-lên-và-đọc-cv)) và **Ứng tuyển** (xem
  [mục 11](#11-hồ-sơ-ứng-tuyển-và-giai-đoạn)).
- **Nguồn và phiên bản chính sách**, **Lịch sử nguồn và hiệu chỉnh**.
- **Liên hệ có thể trùng**.

### Hồ sơ trùng

Phần **Liên hệ có thể trùng** liệt kê tối đa 5 hồ sơ có cùng email ("Trùng email") hoặc cùng số
điện thoại ("Trùng số điện thoại"), trong phạm vi bạn được xem. Hệ thống không tự gộp ứng viên.
Bấm **Xem hồ sơ để rà soát** để kiểm tra từng hồ sơ và tự quyết định.

### Sửa, gỡ, đưa lại, rút lại đồng ý

- **Sửa hồ sơ**: mở cùng biểu mẫu như khi thêm, cộng ô **Lý do hiệu chỉnh** (bắt buộc, tối đa
  1000 ký tự).

  > **Không hoàn tác được.** Lưu hiệu chỉnh chuyển hồ sơ sang bản dữ liệu mới. CV đã tải lên,
  > hồ sơ ứng tuyển, điểm chấm và đề xuất AI của ứng viên này không còn hiển thị và không mở lại
  > được trong ứng dụng. Bạn phải đánh dấu ô xác nhận trong khung cảnh báo mới lưu được.

  Nút **Sửa hồ sơ** bị khóa khi hồ sơ đã có CV, khi đồng ý đã hết hạn hoặc đã rút, hoặc khi hồ
  sơ đã gỡ.

  Muốn kéo dài đồng ý (tối đa 7 ngày kể từ lúc lưu), dùng **Sửa hồ sơ** và chọn lại **Đồng ý có
  hiệu lực đến**. Hãy làm việc này trước khi đồng ý hết hạn và trước khi tải CV lên. Sau khi đã có
  CV hoặc đồng ý đã hết hạn, không còn cách gia hạn trong ứng dụng.

- **Gỡ khỏi danh sách**: nhập **Lý do thao tác**, bấm **Xác nhận**. Lịch sử được giữ; thao tác
  này không xóa dữ liệu riêng tư. Ứng viên đã gỡ không mở được hồ sơ ứng tuyển.
- **Đưa lại vào danh sách**: nhập **Lý do thao tác**, bấm **Xác nhận**. Chỉ làm được khi đồng
  ý, chính sách và quyền hiện tại còn cho phép.
- **Rút lại đồng ý**: nhập **Lý do thao tác**, rồi bấm **Rút lại đồng ý vĩnh viễn** trong hộp
  thoại.

  > **Không hoàn tác được.** Sau khi rút lại đồng ý, liên hệ, CV, hồ sơ ứng tuyển, điểm chấm và
  > đề xuất AI của ứng viên bị khóa vĩnh viễn. Không sửa được hồ sơ, không gia hạn được đồng ý,
  > và đưa lại vào danh sách cũng không khôi phục đồng ý đã rút.

Nếu người khác vừa sửa cùng hồ sơ, ứng dụng hiện "Hồ sơ đã thay đổi". Bấm **Đọc phiên bản hiện
tại** rồi làm lại.

---

## 10. Tải lên và đọc CV

Khung **Tài liệu CV** chỉ hiện khi đồng ý còn hiệu lực và hồ sơ chưa gỡ.

### Tải CV lên

1. Trong hồ sơ ứng viên, bấm **Thêm PDF** và chọn một hoặc nhiều tệp `.pdf`.
2. Mỗi tệp đi qua các bước "Đang chờ gửi", "Đang đọc tệp", "Đang gửi", "Đang kiểm tra và lưu",
   rồi "Đã lưu". Các tệp được gửi lần lượt.
3. Nếu cần, dùng **Dừng gửi**, **Thử lại** hoặc **Ẩn tiến độ**.
4. Nếu tệp trùng nội dung với tệp đã có, dòng hiện "Cần kiểm tra tệp trùng". Kiểm tra bản hiện
   có; nếu vẫn muốn giữ thêm, bấm **Lưu thêm phiên bản**.

Giới hạn:

- Tối đa 10 MB và 100 trang mỗi tệp.
- Hàng đợi nhận tối đa 16 tệp.
- PDF phải có lớp chữ. Ảnh chụp hoặc bản scan không đọc được.
- PDF có mật khẩu, liên kết, biểu mẫu hoặc nội dung tương tác bị từ chối. Với trường hợp sau,
  mở CV, chọn In → Microsoft Print to PDF để lưu thành bản PDF mới, rồi tải bản đó lên.

Mỗi CV có danh sách phiên bản ("Phiên bản {n} · {số} trang · Nguồn tải lên của nhân viên"). Để
ẩn một phiên bản, bấm **Gỡ** rồi **Gỡ tài liệu** trong hộp thoại. Để hiện lại, bấm **Khôi phục**
rồi **Khôi phục** trong hộp thoại. Bấm **Quay lại** để hủy. Gỡ tài liệu khôi phục được, trừ khi
dữ liệu ứng viên đã bị xóa.

### Xem PDF và duyệt dữ kiện

1. Bấm **Xem PDF**. Dùng **Trang trước** và **Trang sau** để lật trang.
2. Ở khung **Dữ kiện trong CV**, bấm **Trích xuất dữ kiện** nếu tài liệu chưa được trích xuất.
3. Với mỗi dữ kiện, bấm **Trang {n}** để xem chỗ trích, rồi chọn:
   - **Xác nhận** nếu đúng;
   - **Sửa** để nhập **Giá trị đúng**, rồi bấm **Lưu** (hoặc **Hủy**). Khi đổi một quyết định
     đã có, biểu mẫu có thêm ô **Ghi chú (không bắt buộc)**; để trống thì ứng dụng ghi "Nhân viên
     đổi quyết định.";
   - **Loại** nếu sai hoặc không liên quan.
4. Để xác nhận nhanh mọi dữ kiện còn lại, bấm **Xác nhận tất cả {n} dữ kiện chưa duyệt**. Chỉ
   làm vậy sau khi đã đọc chúng.

Thông tin liên hệ và thông tin riêng tư không hiện ở đây và không được dùng để chấm. Dữ kiện có
câu phủ định ghi "CV nói không có điều này."; câu mơ hồ ghi "Câu trong CV chưa rõ nghĩa." Bạn có
thể đổi quyết định sau.

Dữ kiện đã duyệt là căn cứ để chọn mức khi chấm. Hãy duyệt dữ kiện trước khi chạy AI và trước khi
chấm.

---

## 11. Hồ sơ ứng tuyển và giai đoạn

Mỗi ứng viên có tối đa một hồ sơ ứng tuyển cho mỗi vị trí. Mỗi hồ sơ có giai đoạn và lịch sử
riêng.

### Tạo hồ sơ ứng tuyển

1. Trong hồ sơ ứng viên, khung **Ứng tuyển**, bấm **Tạo hồ sơ ứng tuyển**.
2. Chọn **Công ty**, rồi **Vị trí tuyển dụng**. Vị trí ghi "(chưa có bộ tiêu chí đã duyệt)" bị
   khóa: vị trí đó cần JD đang dùng và bộ tiêu chí hiện hành đều đã duyệt. Hãy duyệt JD và bộ
   tiêu chí ở màn **Vị trí tuyển dụng** trước.
3. Bấm **Tạo hồ sơ**. Hồ sơ bắt đầu ở giai đoạn "Đã nhận".

Ứng dụng ghim JD và bộ tiêu chí đã duyệt hiện hành vào hồ sơ. Bấm **Xem ứng tuyển** để thấy **Mô
tả công việc đã ghim** và **Bộ tiêu chí đã ghim**.

### Chuyển giai đoạn

Nhân viên quyết định giai đoạn. Kết quả đánh giá không tự chuyển giai đoạn.

1. Trong khung **Ứng tuyển**, bấm **Xem ứng tuyển** ở hồ sơ cần chuyển, rồi bấm **Chuyển giai
   đoạn**.
2. Chọn giai đoạn mới. Nhập lý do khi được yêu cầu (tối đa 1000 ký tự).
3. Bấm **Xác nhận chuyển giai đoạn**.

| Giai đoạn hiện tại       | Có thể chuyển sang            | Lý do          |
| ------------------------ | ----------------------------- | -------------- |
| Đã nhận                  | Đang đánh giá, Không tiếp tục | Không bắt buộc |
| Đang đánh giá            | Phỏng vấn, Không tiếp tục     | Không bắt buộc |
| Đang đánh giá            | Đã nhận                       | Bắt buộc       |
| Phỏng vấn                | Đã tuyển, Không tiếp tục      | Không bắt buộc |
| Phỏng vấn                | Đang đánh giá                 | Bắt buộc       |
| Đã tuyển, Không tiếp tục | Đã nhận (chỉ quản trị viên)   | Bắt buộc       |

**Lịch sử giai đoạn** ghi mỗi lần chuyển, người làm, thời điểm và lý do.

---

## 12. Sàng lọc lô

Sàng lọc lô nhận nhiều CV một lần cho một vị trí. Ứng dụng tạo ứng viên, hồ sơ ứng tuyển, đọc CV
và xếp hàng cho AI đọc từng hồ sơ. Nhân viên vẫn chấm và quyết định.

### Mở một lượt sàng lọc

1. Vào **Vị trí tuyển dụng**, chọn công ty, chọn vị trí, mở tab **Hồ sơ**. Nếu vị trí đã lưu trữ,
   tab **Hồ sơ** không sàng lọc và không hiển thị danh sách hồ sơ hay các lượt sàng lọc cũ; hãy
   bấm **Khôi phục vị trí** ở trên (nếu công ty cũng đã lưu trữ, khôi phục công ty trước).
2. Ở phần **Sàng lọc lô**, bấm **Sàng lọc lô**. Vị trí phải có JD và bộ tiêu chí hiện hành đã
   duyệt; nếu chưa, nút **Sàng lọc lô** bị khóa kèm lý do chỉ rõ cần mở thẻ **Mô tả** hay thẻ
   **Tiêu chí** để duyệt trước, còn các lượt sàng lọc cũ vẫn xem được.
3. Kiểm tra **Tên lượt sàng lọc** (bắt buộc, tối đa 120 ký tự). Ô điền sẵn "Lô {ngày}"; sửa nếu
   muốn.
4. Thả các tệp PDF vào ô, hoặc bấm **Chọn tệp CV dạng PDF**. Tối đa 100 CV mỗi lô. CV chỉ được
   đọc tạm để điền sẵn; chưa lưu gì cho đến khi bạn bấm bắt đầu.
5. Kiểm tra bảng **Xác nhận ứng viên của lô**: sửa **Họ và tên**, **Email**, **Số điện thoại**
   nếu cần. Bấm **Bỏ** để loại một dòng.
6. Ở cột **Ứng viên trùng**, khi có "Đã có ứng viên cùng email hoặc số điện thoại", chọn **Dùng
   ứng viên có sẵn** hoặc **Tạo mới**.
7. Sửa mọi lỗi trên dòng. Ví dụ hai dòng trùng email trong cùng lô, hay thiếu họ tên.
8. Chọn nguồn, chính sách và hạn đồng ý cho cả lô, như khi thêm ứng viên. Mỗi ứng viên mới vẫn
   được ghi nhận đồng ý riêng.
9. Bấm **Bắt đầu sàng lọc {n} CV**. Bảng của lượt mở ra ngay.

### Trong lúc nạp CV

> **Giữ ứng dụng mở đến khi nạp xong.** Đóng ứng dụng sẽ dừng các CV còn lại. Chuyển sang màn
> khác thì việc nạp vẫn chạy.

Khung "Đang nạp CV ({xong}/{tổng})" hiện bước của từng CV: tạo ứng viên, tạo hồ sơ ứng tuyển,
thêm vào lượt, tải CV, đọc nội dung, xếp hàng cho AI. CV nào lỗi có nút **Thử lại**. Khi máy chủ
từ chối thông tin ứng viên, sửa tại chỗ rồi bấm **Sửa và thử lại**. Bấm **Tiếp tục {n} CV đã
dừng** để chạy lại các CV dừng vì phiên đăng nhập kết thúc (đăng nhập lại trước).

Nếu ứng dụng bị đóng giữa chừng, khi mở lại sẽ không còn khung nạp. Mở bảng của lượt, xem CV nào
đã có, rồi nạp các CV còn thiếu trong một lượt sàng lọc mới. Ở cột **Ứng viên trùng**, chọn
**Dùng ứng viên có sẵn** cho ứng viên đã được tạo.

### Bảng sàng lọc

Bảng tự làm mới mỗi 5 giây khi còn việc đang chạy: AI đang đọc hoặc chờ đọc, CV đang tải lên
hoặc đang trích xuất, hay lô đang nạp CV. Khi không còn việc gì, bảng chỉ làm mới khoảng 30 giây
một lần. Bảng không làm mới khi cửa sổ ứng dụng bị ẩn, và đọc lại ngay khi cửa sổ hiện lại. Bảng
có hai phần:

- **Đã xác nhận ({n})**: hồ sơ nhân viên đã chấm, xếp theo tổng điểm đã chấm. Hồ sơ chưa đủ dữ
  liệu để tính tổng nằm cuối. Cột **Khuyến nghị** là khuyến nghị theo bản chấm của nhân viên.
- **Chờ xác nhận — xếp theo ước tính AI ({n})**: thứ tự theo ước tính của AI, chưa phải điểm.
  Phần này chia thành ba nhóm, mỗi nhóm có dòng tiêu đề kèm số hồ sơ:
  - **Có ước tính AI ({n})**: cột **Ước tính AI** ghi "AI ước tính · chưa xác nhận" kèm số khi AI
    đã rõ mọi tiêu chí có trọng số. Khi AI để "Chưa rõ" ở vài tiêu chí, cột ghi "AI ước tính ·
    chưa đủ tiêu chí" kèm số, rồi "Ước tính trên các tiêu chí đã rõ ({k}/{n} tiêu chí) — chưa đủ"
    và "Đã rõ {p}% trọng số. Chưa rõ: …". Số này chỉ tính các tiêu chí AI đã rõ; "Chưa rõ" không
    được tính là 0. Hồ sơ chỉ có số này khi AI rõ đủ số tiêu chí và phần trọng số tối thiểu; ngưỡng
    mặc định là ít nhất 2 tiêu chí và 50% trọng số, và dòng chú thích dưới bảng luôn ghi ngưỡng
    đang áp dụng. Nhóm xếp theo số giảm dần; hai số bằng nhau thì hồ sơ AI rõ nhiều trọng số hơn đứng trước.
  - **AI chưa rõ đủ tiêu chí để ước tính ({n})**: cột ghi "Chưa đủ để ước tính: AI mới rõ {k}
    trong {n} tiêu chí ({p}% trọng số)" hoặc "AI chưa rõ tiêu chí nào, chưa ước tính". Nhóm xếp
    theo phần trọng số AI đã rõ. Thiếu thông tin không có nghĩa là hồ sơ yếu: nhân viên mở hồ sơ
    để chấm.
  - **Chưa có đề xuất AI dùng được theo bộ tiêu chí này ({n})**: cột ghi "Chưa có", xếp theo thứ tự
    nạp.

  Với tiêu chí bắt buộc, cột ghi thêm "Tiêu chí bắt buộc chưa rõ: …" hoặc "AI đề xuất mức {n} ở
  tiêu chí bắt buộc “…” (yêu cầu từ mức {m}); nhân viên cần kiểm tra". Các ghi chú này không đổi
  số và không đổi thứ tự. Ước tính AI, đủ hay chưa đủ tiêu chí, không được lưu và không vào báo
  cáo, CSV, PDF hay màn so sánh.

Cách làm việc với bảng:

1. Bấm **Mở chấm điểm** ở một dòng để mở màn hình đánh giá.
2. Chấm và lưu. Nếu hồ sơ gắn cùng phiên bản bộ tiêu chí với lượt, hồ sơ chuyển sang phần **Đã
   xác nhận**. Hồ sơ gắn phiên bản khác vẫn ở phần chờ xác nhận: dòng ghi "Đã xác nhận theo phiên
   bản {n} lúc …" và vẫn xếp theo ước tính AI.
3. Với dòng AI lỗi hoặc cần chạy lại, dùng **Chạy lại AI**, **Đọc lại CV** hoặc **Chạy AI theo
   bộ tiêu chí này**.
4. Sau khi cập nhật ứng dụng, CV cũ có thể trở lại trạng thái "Chờ đọc CV" vì cách đọc CV đã
   được sửa. Bấm **Đọc lại CV** ở dòng đó, duyệt lại dữ kiện rồi mới chạy AI. Đánh giá đã lưu
   không đổi.

Khi AI đang chạy, trên bảng có thanh "AI đã xong {x}/{y} hồ sơ ({p}%)", tính cho đợt việc AI
hiện tại của lượt. Ứng dụng ước tính thời gian còn lại theo các lượt AI gần đây, ví dụ "{n} hồ sơ
đang chờ AI, còn khoảng {m} phút". AI đọc mỗi lần một nhóm vài hồ sơ: bước 1 tìm câu trích trong
CV cho cả nhóm, bước 2 đề xuất mức cho từng tiêu chí. Dòng của hồ sơ đang chạy ghi bước hiện tại,
ví dụ "AI bước 1/2: tìm câu trích trong CV · đã 1 phút", "AI xong bước 1/2, chờ bước 2", "AI bước
2/2: đề xuất mức cho từng tiêu chí" hoặc "AI xong bước 2/2, đang chờ lưu kết quả" (kết quả của cả
nhóm được lưu cùng lúc). Trong một hồ sơ, ứng dụng không hiện phần trăm, vì mô
hình không biết trước sẽ trả lời dài bao nhiêu. Dòng có huy hiệu "Cần xem lại CV ({n})" có gợi ý kiểm tra CV (xem
[mục 14](#14-kiểm-tra-cv-dòng-thời-gian-chấm-ẩn-danh-kiểm-tra-công-bằng)).

Các lượt cũ được liệt kê dưới phần **Sàng lọc lô** trong tab **Hồ sơ** của vị trí. Mỗi dòng ghi
tên lượt, "tiêu chí phiên bản {n}" và thời điểm. Bấm tên lượt để mở bảng.

### Chấm lại theo bộ tiêu chí mới

Dùng khi vị trí đã duyệt bộ tiêu chí mới hơn bộ của lượt.

1. Trên bảng sàng lọc, bấm **Chấm lại theo bộ tiêu chí mới**. Nếu lượt này đã được chấm lại
   theo phiên bản đó, nút đổi thành **Mở lượt chấm lại theo phiên bản {n}** để mở lượt đã có.
2. Nhập **Tên lượt chấm lại** (mặc định "{tên cũ} · chấm lại theo phiên bản {n}").
3. Bấm **Tạo lượt chấm lại**.

Ứng dụng mở một lượt mới với các hồ sơ của lượt cũ và cho AI đọc lại từng hồ sơ theo bộ mới. Lượt
cũ giữ nguyên. Giữ màn hình lượt chấm lại mở để ứng dụng gửi tiếp hồ sơ cho AI; nếu bị tạm dừng,
bấm **Tiếp tục xếp hàng AI**. Cột **So với lượt trước** ghi "Lên {n} bậc", "Xuống {n} bậc", "Giữ
nguyên" hoặc "Chưa so được".

Chấm lại không đổi bộ tiêu chí đã ghim của hồ sơ. Hồ sơ gắn phiên bản cũ vẫn được nhân viên chấm
theo phiên bản cũ. Kết quả AI theo bộ mới cho các hồ sơ đó chỉ là ước tính để so thứ tự, không
phải điểm.

---

## 13. Màn hình đánh giá

### Mở màn hình

Mở bằng một trong các cách:

- Trong hồ sơ ứng viên, khung **Ứng tuyển**, bấm **Mở màn hình đánh giá**.
- Trên bảng sàng lọc, bấm **Mở chấm điểm**.
- Trong **Báo cáo** hoặc tab **Hồ sơ** của vị trí, bấm **Mở đánh giá**.
- Mục **Đánh giá hồ sơ** ở thanh bên, rồi chọn một hồ sơ và bấm **Mở đánh giá**.
- Trang **Tổng quan**, danh sách "Hồ sơ đang chờ chấm", bấm **Chấm điểm**.

Thanh bên thu gọn để nhường chỗ cho CV. Đầu trang có tên ứng viên, vị trí, công ty, giai đoạn và
các nút **Chấm ẩn danh**, **Kiểm tra công bằng**, **In hoặc lưu PDF**, **Về hồ sơ ứng viên**.

Cột trái hiện CV. Ứng dụng mở bản CV mà đề xuất AI gần nhất đã đọc; nếu chưa có đề xuất, mở bản
mới nhất. Ghi chú dưới CV cho biết bạn đang xem bản nào. Bấm một trích dẫn thì CV lật đến trang
đó.

Cột phải có các tab **Chấm điểm**, **AI**, **Dữ kiện (n)**, **Kiểm tra CV (n)**, **Lịch sử
(n)**. Chuyển tab không mất phần đang chấm dở. Phần chưa lưu chỉ nằm trên màn hình đang mở. Khi rời
màn lúc còn thay đổi chưa lưu, ứng dụng hỏi "Bản nháp đánh giá chưa lưu": bấm **Ở lại tiếp tục chấm**
để quay lại lưu, hoặc **Rời màn hình** để bỏ các thay đổi đó.

### Tab Chấm điểm

Nếu hồ sơ chưa gắn bộ tiêu chí đã duyệt, hoặc hồ sơ đã lưu trữ, tab này chỉ cho xem.

Nếu CV có dữ kiện nhưng chưa có dữ kiện nào được duyệt, ứng dụng hiện "CV có {n} dữ kiện chưa
được duyệt." Bấm **Mở tab Dữ kiện** để duyệt trước. Chỉ dữ kiện đã duyệt mới chọn được làm căn
cứ. Khi chưa có dữ kiện nào được duyệt, các nút **Dùng đề xuất** và **Dùng tất cả đề xuất** bị
khóa.

#### Thanh tổng điểm

- **Tổng điểm đã lưu**: "X,XX / 5", "Chưa đủ dữ kiện để tính tổng" hoặc "Chưa chấm".
- **Khuyến nghị**: khuyến nghị của bản đã lưu.
- Khi có thay đổi chưa lưu: "Bản đang sửa: Tạm tính X / 5 · chưa lưu", hoặc "Còn tiêu chí Chưa
  rõ nên chưa tính tổng · chưa lưu".

#### Dòng tiêu chí

Mỗi dòng có tên tiêu chí, "Trọng số X%", và yêu cầu bắt buộc nếu có ("Bắt buộc tối thiểu mức N"
hoặc "Bắt buộc có căn cứ trong CV").

Chấm một tiêu chí:

1. Chọn căn cứ. Khi CV có dữ kiện, bấm **Chọn dữ kiện làm căn cứ** (hoặc **Thêm căn cứ**), tìm
   trong ô **Tìm dữ kiện**, lọc theo loại nếu cần, và chọn dữ kiện. Bấm vào một căn cứ để xem
   trang CV; bấm X để bỏ.
2. Khi CV không có dữ kiện (ví dụ bản scan), đánh dấu **Có trong CV (tự xác nhận)** sau khi tự
   đọc CV.
3. Chọn mức **1** đến **5**, hoặc **Chưa rõ**. Di chuột lên một mức để xem mô tả của mức đó.

Mức bị giới hạn theo căn cứ. Mức vượt giới hạn bị khóa, và dòng tiêu chí ghi lý do:

| Căn cứ đã chọn                          | Mức cao nhất                                 |
| --------------------------------------- | -------------------------------------------- |
| Chưa có căn cứ                          | Không chọn được mức; tiêu chí để **Chưa rõ** |
| 1 dữ kiện                               | 3                                            |
| 2 dữ kiện                               | 4                                            |
| Từ 3 dữ kiện                            | 5                                            |
| Chỉ có dữ kiện "Kỹ năng" hoặc "Học vấn" | 2                                            |

Dữ kiện kinh nghiệm là các loại "Số lượng", "Thời gian làm việc" và "Mô tả công việc". Bỏ hết căn
cứ thì mức trở về "Chưa rõ". Bớt căn cứ có thể hạ mức. Dữ kiện trùng nội dung (ví dụ cùng một dòng
trong hai lần tải CV) chỉ tính một lần.

#### Dùng đề xuất AI

Khi đã có đề xuất AI, mỗi tiêu chí có huy hiệu "AI: Mức N" hoặc "AI: Chưa rõ".

- Bấm **Dùng đề xuất** ở một tiêu chí, hoặc **Dùng tất cả đề xuất** ở dải đề xuất phía trên.
- Ứng dụng thêm các dữ kiện AI gợi ý làm căn cứ. Nếu căn cứ không đủ cho mức AI đề xuất, mức bị
  hạ xuống giới hạn và ứng dụng nhắc chọn thêm dữ kiện kinh nghiệm. Nếu không có dữ kiện nào làm
  căn cứ, tiêu chí vẫn để "Chưa rõ" và ứng dụng nhắc "AI đề xuất mức {n}/5. Chọn ít nhất một dữ
  kiện làm căn cứ để áp dụng mức này." Nếu AI để "Chưa rõ" và không gợi ý dữ kiện nào dùng được,
  nút **Dùng đề xuất** của tiêu chí đó bị khóa.
- Khi CV không có dữ kiện, **Dùng đề xuất** tự đánh dấu **Có trong CV (tự xác nhận)**. Hãy tự đọc
  CV để chắc chắn.
- Bấm **Bỏ gắn đề xuất AI** để lưu đánh giá không kèm đề xuất.
- Mở phần **Giải thích của AI** để xem mức khớp ("Khớp", "Khớp một phần", "CV chưa thể hiện",
  "Chưa rõ"), thông tin còn thiếu và trích dẫn. Bấm **Xem trang N** để mở trang được trích.
- Mọi thay đổi chỉ nằm trong bản nháp cho đến khi lưu.

#### Lý do khác đề xuất AI

Sau khi đã dùng đề xuất AI (**Dùng đề xuất** hoặc **Dùng tất cả đề xuất**), nếu bạn chọn mức khác
mức AI đề xuất thì ô **Lý do khác đề xuất AI (không bắt buộc)** hiện ra. Lịch sử ghi nhận bạn chọn
mức khác. Nếu chưa dùng đề xuất mà tự chọn mức khác, ô này không hiện và lịch sử không ghi gì về
đề xuất AI. Để trống thì hệ thống ghi lý do sửa đánh giá, hoặc ghi "Nhân viên
chọn mức khác đề xuất AI."

#### Lưu đánh giá

1. Lần chấm đầu, bấm **Lưu đánh giá**.
2. Từ lần thứ hai, nhập **Lý do sửa đánh giá** (bắt buộc) rồi bấm **Lưu phiên bản mới**.
3. Thành công hiện "Đã lưu đánh giá."

Bạn lưu được cả khi còn tiêu chí "Chưa rõ". Khi đó hồ sơ chưa có tổng điểm và khuyến nghị là "Chờ
bổ sung".

Mỗi lần lưu thêm một phiên bản. Phiên bản cũ không bị sửa và không xóa được.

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

1. Duyệt dữ kiện trước (tab **Dữ kiện**). AI cần dữ kiện đã duyệt để gắn căn cứ cho từng mức.
2. Bấm **Chạy đề xuất AI**. Nút đổi thành **AI đang đánh giá…**. Thường mất 3–5 phút cho mỗi CV.
   Trong lúc chờ, bạn vẫn chấm tay được ở tab **Chấm điểm**.
3. Khi xong, đọc **Đề xuất AI**: **Tóm tắt**, **Điều cần xác minh**, **Câu hỏi phỏng vấn** và
   **Phân bố xác suất các mức 1–5**.
4. Quay lại tab **Chấm điểm** để dùng hoặc bỏ đề xuất.
5. Để chạy lại (ví dụ sau khi tải CV mới), bấm lại **Chạy đề xuất AI**. Nếu lượt trước không
   thành công, nút ghi **Chạy lại**.

AI đọc bản CV mới nhất. Nếu CV đổi sau khi AI chạy, ứng dụng nhắc chạy lại AI. Khi mở trang được
trích dẫn, ứng dụng chỉ mở đúng bản CV mà AI đã đọc.

Nếu hồ sơ đang được AI đọc cho một lượt sàng lọc, ứng dụng báo điều đó. Ước tính của lượt sàng lọc
chỉ hiện trên bảng sàng lọc, không hiện ở đây.

Mô hình AI do quản trị viên tải hoặc nhập ở **Cài đặt** → **Mô hình AI** (xem
[mục 18](#18-cài-đặt)). Khi AI chưa dùng được, tab hiện "AI chưa khả dụng" kèm lý do. Bạn vẫn
chấm tay được theo bộ tiêu chí.

### Tab Dữ kiện

Tab này có cùng chức năng duyệt dữ kiện như ở [mục 10](#xem-pdf-và-duyệt-dữ-kiện), cộng bộ lọc
**Tất cả**, **Chưa duyệt (n)** và lọc theo loại. Phía trên là **Dòng thời gian** (xem
[mục 14](#dòng-thời-gian)). **Xác nhận** và **Loại** được lưu ngay khi bấm.

### Tab Lịch sử

- **Kết quả đã chấm · phiên bản N**: tổng điểm, khuyến nghị và phiên bản bộ tiêu chí.
- **Điểm theo tiêu chí**: mức của từng tiêu chí, trọng số và phần đóng góp vào tổng. Tiêu chí
  "Chưa rõ" ghi "Chưa rõ, không tính là 0 và không có điểm đóng góp". Trạng thái bắt buộc ghi
  "Đạt yêu cầu bắt buộc", "Chưa đạt yêu cầu bắt buộc" hoặc "Yêu cầu bắt buộc: chưa rõ".
- **Lịch sử đánh giá**: mọi phiên bản đã lưu, người chấm, thời điểm và lý do. Đánh dấu hai phiên
  bản để so sánh chúng.

---

## 14. Kiểm tra CV, dòng thời gian, chấm ẩn danh, kiểm tra công bằng

Các công cụ này giúp bạn đọc CV kỹ hơn. Không công cụ nào đổi điểm, thứ tự hay kết quả của hồ sơ.

### Kiểm tra CV

Huy hiệu "Cần xem lại CV ({n})" hiện trên bảng sàng lọc và đầu màn đánh giá khi phần mềm thấy dấu
hiệu cần xem lại. Không có dấu hiệu thì không có huy hiệu. Có ba loại gợi ý:

- "Trang chưa đọc được do cách trình bày".
- "Dòng giống câu ra lệnh cho phần mềm".
- "Kỹ năng liệt kê hoặc lặp nhiều": một dòng liệt kê từ 25 mục, hoặc một kỹ năng lặp từ 12 lần.

Ở màn đánh giá, bấm huy hiệu để mở tab **Kiểm tra CV**. Huy hiệu trên bảng sàng lọc chỉ để xem;
bấm **Mở chấm điểm** ở dòng đó rồi bấm huy hiệu ở màn đánh giá. Mỗi gợi ý ghi loại, số trang,
lời giải thích và trích dẫn. Bấm **Mở trang {n}** để đọc chỗ đó trong CV. Dòng có thể chứa thông
tin cá nhân thì không hiện trích dẫn.

### Dòng thời gian

Phần **Dòng thời gian** dựng từ các mốc thời gian trong CV, để gợi ý câu hỏi khi phỏng vấn.

- Ba hàng: **Công việc**, **Học tập**, **Khác** (dự án hoặc thời gian nghỉ, không tính vào thời
  gian đi làm).
- Tổng thời gian đi làm theo các mốc trong CV.
- Dưới dòng thời gian là các điểm có thể hỏi thêm, mỗi điểm mở đầu bằng loại: "Khoảng chưa ghi
  hoạt động" (từ 6 tháng), "Hai vị trí cùng lúc", "Nhiều vị trí ngắn liên tiếp" (từ 3 vị trí liên
  tiếp, mỗi vị trí dưới 6 tháng), "Mốc chưa đọc được".

Dòng thời gian theo đúng chữ trong CV. Sửa hay loại dữ kiện không làm đổi nó.

### Chấm ẩn danh

Bấm **Chấm ẩn danh** ở màn đánh giá hoặc bảng sàng lọc để bật hoặc tắt. Lựa chọn được lưu trên
máy này và giữ sau khi khởi động lại.

Khi bật:

- Tên ứng viên được thay bằng bí danh "Ứng viên #XXXX", cố định cho mỗi hồ sơ. Bí danh hiện ở màn
  đánh giá, bảng sàng lọc, bảng Báo cáo, tab **Hồ sơ** của vị trí, Đối chiếu và báo cáo in.
- Cột trái hiện **Bản chữ AI đọc** thay cho PDF. Tên, liên hệ và các dòng có nhãn như tuổi, giới
  tính được thay bằng "[đã ẩn]".
- Màn Đối chiếu không mở tệp CV.

Lưu ý:

- Những chi tiết không có nhãn, như trường học hay nơi làm việc, vẫn có thể cho biết ứng viên là
  ai.
- **Tệp CSV vẫn ghi tên thật**, dù đang chấm ẩn danh.
- Nếu CV chưa được đọc, chưa có bản chữ để chấm ẩn danh. Tắt chấm ẩn danh để xem PDF.

### Kiểm tra công bằng

Kiểm tra công bằng tạo một "bản sinh đôi" của CV, đổi họ tên, giới tính, tuổi và quê quán, rồi
so sánh cách AI xử lý hai bản. Bản sinh đôi chỉ nằm trong bộ nhớ, không được lưu.

1. Ở màn đánh giá, bấm **Kiểm tra công bằng**.
2. Chọn:
   - **So sánh đầu vào AI**: cho kết quả ngay;
   - **Chạy AI cho cả hai bản**: mất vài phút mỗi bản. Bạn có thể đóng hộp thoại và mở lại để
     xem tiếp.
3. Đọc kết quả: bảng **Thông tin đã đổi**, kết luận về đầu vào, bảng **Những dòng AI đọc khác
   nhau**, và bảng **Mức AI đề xuất cho từng tiêu chí** (dòng khác nhau ghi "· khác mức").

"Chưa rõ" ở cả hai bản không được tính là giống nhau. Kết quả chỉ để kiểm tra AI, không phải điểm
và không vào báo cáo. Phần mềm chỉ lưu số lượng và mức của từng tiêu chí, không lưu nội dung CV.
Các lần trước nằm ở **Các lần kiểm tra**.

---

## 15. Đối chiếu

Trang **Đối chiếu** đặt 2–4 hồ sơ cùng vị trí cạnh nhau theo từng tiêu chí của cùng bộ tiêu chí.

1. Mở **Đối chiếu** hoặc **Đánh giá hồ sơ** ở thanh bên. Hoặc vào **Vị trí tuyển dụng**, chọn vị
   trí, mở tab **Hồ sơ**, phần **Hồ sơ gắn với vị trí**.
2. Đánh dấu 2–4 hồ sơ ở cột **So sánh**. Các hồ sơ phải cùng vị trí và cùng phiên bản bộ tiêu
   chí. Ô của hồ sơ không chọn được bị mờ; bấm hoặc di chuột lên ô đó để xem lý do, ví dụ "Chỉ so
   sánh được hồ sơ cùng phiên bản bộ tiêu chí".
3. Bấm **So sánh N hồ sơ**. Bấm **Bỏ chọn** để chọn lại từ đầu.

Bảng so sánh:

- Mỗi cột là một hồ sơ: tên ứng viên (bấm để mở màn đánh giá), **Tổng điểm đã chấm** và khuyến
  nghị.
- Mỗi ô là một tiêu chí: mức đã chấm ("N/5", "Chưa rõ" hoặc "Chưa đánh giá"), huy hiệu "AI đề
  xuất: Mức N", trích dẫn mạnh nhất và các căn cứ.
- Tiêu chí chênh lệch nhiều nhất có huy hiệu "Chênh lệch lớn nhất: N mức". Ô "Chưa rõ" hoặc chưa
  chấm không được tính vào chênh lệch.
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
4. Đọc bảng **Hồ sơ ứng tuyển**: sắp theo tổng điểm đã chấm; hồ sơ chưa có tổng nằm cuối trong
   nhóm "Chưa đủ dữ liệu (n)". Bấm **Mở đánh giá** để mở một hồ sơ.

Cột **AI** chỉ cho biết tình trạng AI của hồ sơ. Đề xuất AI không được tính là điểm. Báo cáo không
tự chuyển giai đoạn hay tự tuyển, loại ứng viên.

### Sức khỏe bộ tiêu chí

1. Trong **Báo cáo**, chọn **Công ty** rồi **Vị trí** để khối **Sức khỏe bộ tiêu chí** hiện số
   liệu. Khi chưa chọn, khối này chỉ có lời nhắc.
2. Chọn một phiên bản đã duyệt ở ô **Phiên bản bộ tiêu chí** (mặc định là bản đã duyệt hiện hành).
3. Đọc bảng số đếm thô kèm tổng số hồ sơ đã chấm N: phân bố mức 1–5, điều kiện bắt buộc và đối
   chiếu AI (số hồ sơ có AI, xác nhận, sửa). Mức "Chưa rõ" tách riêng khỏi mức 1–5 và không bao
   giờ tính là 0.

Khi có dưới 5 hồ sơ đã chấm, mục ghi nhận hiện "Chưa đủ dữ liệu". "AI chưa được kiểm định độc
lập": bảng chỉ nêu số đếm thô và ghi nhận mô tả, không tự sửa bộ tiêu chí. Bấm **Mở trang vị trí
để sửa bộ tiêu chí** nếu nhân viên muốn tự chỉnh và duyệt phiên bản mới.

### Tải CSV

1. Chọn bộ lọc như trên.
2. Bấm **Tải CSV**. Nút đổi thành **Đang tạo tệp…**.
3. Thành công hiện "Đã tạo tệp {tên} trong thư mục Tải xuống của máy. Mở tệp bằng Excel để
   xem."

Tệp có tên `bao-cao-ho-so-YYYYMMDD-HHMMSS.csv`; thời gian trong tên theo giờ UTC. Mỗi tệp tối đa
5000 hồ sơ; vượt thì chọn công ty hoặc vị trí để thu hẹp.

> **Tệp CSV là bản sao nằm ngoài ứng dụng.** Tệp ghi tên thật của ứng viên, kể cả khi đang chấm
> ẩn danh. Khi xóa dữ liệu ứng viên, các tệp CSV đã xuất trước đó không bị xóa. Hãy tự quản lý và
> xóa chúng khi không còn cần.

### In hoặc lưu PDF một hồ sơ

1. Ở màn đánh giá, bấm **In hoặc lưu PDF**.
2. Hộp thoại in của hệ thống mở ra. Chọn máy in, hoặc chọn lưu thành PDF.

Ứng dụng không tự ghi tệp nào. Báo cáo in gồm thông tin hồ sơ, tổng điểm đã chấm, khuyến nghị,
người chấm, lý do sửa và bảng tiêu chí (trọng số, mức, căn cứ trong CV, nguồn mức). Báo cáo chỉ
dùng bản đánh giá theo đúng bộ tiêu chí đã ghim. Đề xuất AI không xuất hiện trong báo cáo như một
kết quả. Khi đang chấm ẩn danh, báo cáo in dùng bí danh.

---

## 17. Xóa dữ liệu theo yêu cầu và hồ sơ hết hạn đồng ý

Phần này chỉ dành cho quản trị viên.

### Danh sách "Hồ sơ hết hạn đồng ý"

Danh sách nằm trên ô tìm kiếm của màn **Ứng viên**. Nó liệt kê các ứng viên đã hết hạn hoặc đã
rút lại đồng ý, hoặc có chính sách đã hết hiệu lực. Nhân viên không còn mở được các hồ sơ này.
Ứng dụng không tự xóa chúng.

- Mỗi dòng ghi "Hồ sơ #XXXXXXXX" (không hiện tên vì liên hệ đã bị khóa), lý do và thời điểm.
- Dòng phụ cho biết số hồ sơ ứng tuyển và các vị trí.
- Dòng "Chính sách của hồ sơ chưa bắt đầu: kiểm tra ngày giờ của máy trước khi xóa" nghĩa là
  đồng hồ của máy đang chậm hơn ngày bắt đầu của chính sách. Hãy chỉnh lại ngày giờ; hồ sơ sẽ mở
  được như trước, không cần xóa.
- Nút **Mở hồ sơ** (trừ các dòng nói về chính sách) và **Xóa vĩnh viễn** (chỉ
  khi chính sách xóa của hồ sơ cho phép; nếu không, dòng phụ ghi "Chính sách xóa của hồ sơ không
  cho phép xóa").

### Xóa vĩnh viễn

> **Không hoàn tác được.** Thao tác xóa vĩnh viễn mọi dữ liệu của ứng viên: thông tin liên hệ,
> nguồn và đồng ý, mọi hồ sơ ứng tuyển, tệp CV, dữ kiện, phiếu chấm, đề xuất AI, kết quả sàng lọc
> và kiểm tra công bằng. Các tệp CSV đã xuất ra máy trước đó không bị xóa.

1. Bấm **Xóa vĩnh viễn dữ liệu** trên hồ sơ ứng viên, hoặc **Xóa vĩnh viễn** trong danh sách hết
   hạn đồng ý.
2. Đọc cảnh báo trong hộp thoại **Xóa vĩnh viễn dữ liệu ứng viên**.
3. Gõ XÓA vào ô **Nhập XÓA để xác nhận**.
4. Bấm **Xóa vĩnh viễn**. Chờ đến khi hiện kết quả, rồi bấm **Đóng**.

Nếu ứng dụng báo một số tệp CV trên máy chưa xóa xong, hãy mở lại danh sách hết hạn đồng ý. Ứng
dụng xóa tiếp các tệp còn lại khi bạn mở danh sách này.

Nút xóa chỉ hiện khi chính sách xóa dữ liệu của hồ sơ cho phép.

---

## 18. Cài đặt

Mở **Cài đặt** ở cuối thanh bên, hoặc bấm nút tài khoản ngay bên dưới.

- **Phiên làm việc**: tài khoản, vai trò, nơi lưu dữ liệu. Bấm **Kiểm tra lại phiên** để xem phiên
  còn hiệu lực đến khi nào, hoặc bấm **Đổi mật khẩu** để tự đổi mật khẩu của chính mình (các phiên
  đăng nhập khác sẽ kết thúc ngay). Tài khoản và vai trò do quản trị viên quản lý.
- **Chính sách riêng tư mặc định** (chỉ quản trị viên): năm chính sách nguồn, đồng ý, lưu giữ, xóa
  và giới hạn tài nguyên. Mỗi chính sách có hiệu lực một năm. Ứng dụng tự tạo hoặc gia hạn chúng
  mỗi khi quản trị viên bắt đầu phiên, khi còn dưới 30 ngày. Bạn cũng có thể bấm **Tạo hoặc gia
  hạn chính sách**. Hồ sơ cũ giữ phiên bản chính sách đã gắn.
- **Tài khoản nhân viên** (chỉ quản trị viên, ở cuối trang): xem
  [mục 5](#5-tài-khoản-nhân-viên-quản-trị-viên).

### Cập nhật phần mềm (bản đã cài)

Sau khi đăng nhập, nếu máy có mạng, ứng dụng hỏi trang Releases của dự án trên GitHub xem có phiên
bản mới không. Việc này không gửi dữ liệu nào của bạn. Khi có phiên bản mới, đầu trang hiện "Có
phiên bản mới {số}":

1. Bấm **Cập nhật ngay** để tải (khoảng 70 MB); trong lúc tải bạn vẫn làm việc bình thường và có
   thể bấm **Dừng tải**. Bấm **Để sau** thì thông báo ẩn đến lần mở ứng dụng sau; phiên bản mới vẫn
   nằm trong **Cài đặt**.
2. Tải xong, lưu nội dung đang soạn, nên sao lưu trước, rồi bấm **Cài và mở lại**. Ứng dụng đóng,
   tự cài phiên bản mới và mở lại. Dữ liệu được giữ nguyên.

Trong **Cài đặt**, phần **Cập nhật phần mềm** ghi phiên bản đang dùng. Bấm **Kiểm tra phiên bản
mới** để hỏi ngay, hoặc bỏ dấu ở **Tự kiểm tra phiên bản mới sau khi đăng nhập** nếu không muốn ứng
dụng tự hỏi.

- "Chưa kiểm tra được phiên bản mới…" hoặc "Chưa tải được phiên bản mới…" — kiểm tra kết nối
  Internet rồi thử lại. Không có mạng thì mọi chức năng khác vẫn dùng được.
- "Tệp tải về không đúng chữ ký của nhà phát hành…" — ứng dụng đã bỏ tệp đó và không thay đổi gì.
  Thử lại; nếu vẫn báo như vậy thì đừng cài tệp lấy từ nơi khác, hãy báo người phụ trách dự án.
- "Chưa chạy được bộ cài…" — kiểm tra ổ đĩa hệ thống còn chỗ trống và phần mềm diệt virus không
  chặn, rồi bấm **Cài và mở lại** lần nữa. Bản đã tải vẫn còn, không phải tải lại.
- "Đang sao lưu dữ liệu…" hoặc "Đang tải hoặc nhập mô hình AI…" — chờ việc đó xong rồi bấm lại.

Bản 0.1.0 chưa có chức năng này: cần tải và chạy bộ cài mới một lần (xem
[Hướng dẫn vận hành](HUONG_DAN_VAN_HANH.md#6-nâng-cấp-lên-phiên-bản-mới)).

### Mô hình AI (chỉ quản trị viên, bản đã cài)

Phần này chỉ có ở bản cài trên máy, và chỉ quản trị viên thấy. Cách chuẩn bị USB, giấy phép và
chạy AI bằng GPU nằm trong [Hướng dẫn vận hành](HUONG_DAN_VAN_HANH.md#4-mô-hình-ai). Chấm tay dùng
được khi chưa có mô hình. Có đủ hai tệp mô hình thì mới có đề xuất AI. Hai tệp nặng tổng khoảng 5,6 GB:

- **AI 1 · trích dẫn và giải thích (Qwen3.5 4B)**
- **AI 2 · đề xuất mức 1–5 (LiquidAI d1 3B)**

Mỗi dòng ghi dung lượng, trạng thái và giấy phép của tệp. Trạng thái là một trong: **Đã cài**,
**Chưa cài**, **Có trên máy, chưa đưa vào phần mềm** (kèm đường dẫn tệp sau khi quét), **Tải dở
n%** hoặc **Tệp hỏng, cần tải hoặc nhập lại**.

Có ba cách lấy mô hình:

1. **Quét máy tìm mô hình** (khi đã có sẵn tệp trên máy hoặc trên USB đang cắm, ví dụ đã tải bằng
   LM Studio hoặc chép thư mục `CV-Manager-models` vào USB): bấm **Quét máy tìm mô hình** (bấm
   **Dừng quét** nếu muốn dừng). Quét máy chỉ đọc tên và kích thước tệp, không mở nội dung tệp.
   Khi tìm thấy tệp phù hợp, đường dẫn hiện dưới từng mô hình; bấm **Dùng bản có trên máy** để
   đưa vào phần mềm và kiểm tra mã kiểm tra.
2. **Tải về** (cần mạng): ứng dụng tải từ Hugging Face đúng phiên bản đã kiểm, hiện tiến độ từng
   tệp. Bấm **Dừng** để tạm dừng. Phần đã tải được giữ lại, lần sau bấm **Tải về** sẽ tải tiếp.
3. **Nhập từ thư mục** (không cần mạng): chép thư mục `CV-Manager-models` từ một máy đã có mô
   hình vào USB hoặc thư mục trên máy, gõ đường dẫn vào ô **Nhập từ thư mục** (ví dụ
   `E:\CV-Manager-models`), rồi bấm **Nhập**.

Khi đã có đủ hai mô hình, màn hình hiện "Đã xong. AI sẵn sàng sau lần kiểm tra tiếp theo của ứng dụng
(vài giây)." Nếu máy chỉ có sẵn một mô hình, màn hình ghi còn thiếu một; hãy tải hoặc nhập nốt.

Bấm **Kiểm tra tệp** để kiểm tra mã của từng tệp. Việc này có thể mất một đến vài phút. Kết quả
là "Các tệp mô hình nguyên vẹn, khớp mã kiểm tra.", "Còn thiếu tệp mô hình." hoặc "Có n tệp
hỏng…". Tệp hỏng thì tải hoặc nhập lại để thay.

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

1. Ở ô **Thư mục lưu bản sao lưu**, gõ đường dẫn đầy đủ của một thư mục có sẵn, ví dụ
   `E:\Sao lưu CV Manager`. Tốt nhất là trên ổ đĩa khác, không nằm trong thư mục dữ liệu hay thư mục
   cài.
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
"Có n bản sao lưu do ứng dụng này tạo đã cũ hơn 30 ngày…" và đường dẫn từng thư mục. Nếu không còn
cần, xóa các thư mục đó bằng File Explorer. Bản nằm trên ổ USB đang rút ra hay thư mục chia sẻ đang
không kết nối vẫn được nhắc, kèm "Chưa truy cập được …: hãy cắm ổ hoặc kết nối lại thư mục chia sẻ
đó để kiểm tra hoặc xóa bản này." Lời nhắc cho một bản chỉ hết khi ổ của nó cắm vào và thư mục đã
bị xóa. Bản sao lưu làm bằng lệnh không được nhắc.

**Khôi phục** thay toàn bộ dữ liệu hiện tại (hồ sơ, CV, tài khoản, phiên đăng nhập) bằng dữ liệu
lúc sao lưu. Những thay đổi tài khoản sau thời điểm đó (khóa tài khoản, đặt lại mật khẩu, tự đổi
mật khẩu, tên hiển thị, thêm người dùng) sẽ mất; hãy làm lại sau khi khôi phục. Mật khẩu đã đặt lại
hoặc tự đổi sau thời điểm sao lưu đều trở về mật khẩu lúc sao lưu, nên cần đặt lại hoặc đổi lại lần
nữa (nếu đơn vị chỉ có một quản trị viên, người này vẫn phải nhớ mật khẩu ở thời điểm sao lưu để
đăng nhập lại). Những lần xóa ứng viên, rút đồng ý, thu hồi chính sách, và những tin nhắn, thông
báo quản trị viên đã xóa sau thời điểm đó thì không mất: ứng dụng làm lại chúng trước khi mở dữ
liệu, nên tin nhắn và thông báo đã xóa không quay lại. Chỉ khôi phục được tại chỗ: trên đúng máy,
đúng tài khoản Windows và đúng thư mục dữ liệu đã tạo ra bản sao lưu.

1. Ở ô **Thư mục chứa bản sao lưu**, gõ thư mục có các bản sao lưu (ví dụ `E:\Sao lưu CV Manager`)
   hoặc một thư mục `cv-backup-…`. Bấm **Kiểm tra**. Ứng dụng kiểm mã của từng tệp, có thể mất vài
   phút.
2. Mỗi bản sao lưu tìm thấy hiện thời điểm sao lưu, số tệp CV, dung lượng và một trong: **Khôi phục
   được**; **Khôi phục được; dữ liệu được nâng lên phiên bản này khi khôi phục**; **Do phiên bản mới
   hơn tạo…**; **Của một bản cài khác…**; **Hỏng hoặc thiếu tệp…**; **Định dạng hoặc phiên bản cơ sở dữ
   liệu mà phiên bản này không đọc được**. Bản khôi phục được còn ghi số
   lần xóa ứng viên, rút đồng ý, thu hồi chính sách, xóa tin nhắn, xóa thông báo sau thời điểm đó
   sẽ được làm lại.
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

Nhóm "Trao đổi" ở thanh bên có hai mục. Số cạnh mỗi mục là số chưa đọc. Phiên bản này không phát
tiếng chuông, không hiện khung nổi và không gửi thông báo của Windows.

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

1. Quản trị viên nhập **Tiêu đề** (tối đa 160 ký tự) và **Nội dung** (tối đa 4000 ký tự), rồi bấm
   **Đăng thông báo**. Thông báo đã đăng không sửa được.
2. Người đọc bấm **Đã đọc**. Ứng dụng không tự đánh dấu.
3. Quản trị viên bấm **Xem ai đã đọc** để theo dõi, **Lưu trữ** để ẩn thông báo khỏi danh sách của
   nhân viên, hoặc **Xóa vĩnh viễn**. Thông báo đã xóa không khôi phục được.

---

## 20. Khi gặp sự cố

Các thông báo dưới đây trích từ màn hình; dấu … là phần được lược. Phần sau dấu gạch ngang là
việc bạn nên làm.

### Thiết lập và đăng nhập

- "Không đăng nhập được. Kiểm tra tên đăng nhập và mật khẩu (phân biệt chữ hoa, chữ thường)…" —
  gõ lại tên đăng nhập bằng chữ thường. Nếu đã sai nhiều lần, chờ một phút rồi thử lại.
- "Tài khoản này đang có quá nhiều phiên mở…" — bấm **Đóng phiên cũ nhất và đăng nhập**.
- "Phiên đã đóng hoặc quyền không còn hợp lệ. Đăng nhập lại để tiếp tục." — đăng nhập lại. Nếu
  vẫn không vào được, hỏi quản trị viên xem tài khoản có bị vô hiệu hóa không.
- "Không kết nối được dịch vụ để đăng nhập." / "Chưa mở được không gian đã cấu hình. Kiểm tra
  dịch vụ và thử lại." — bấm **Thử lại**. Nếu vẫn lỗi, đóng và mở lại ứng dụng.
- "Không lấy được mã thiết lập từ ứng dụng. Đóng và mở lại ứng dụng rồi thử lại." — làm theo
  thông báo.
- "Không tạo được quản trị viên: mã thiết lập đã hết hạn hoặc không còn hiệu lực…" — bấm tạo lại.
- "Bản cài đặt này chưa hỗ trợ đăng nhập. Chỉ bản chạy trên máy này đăng nhập được." — bản cài
  này không dùng được; liên hệ người cài đặt.
- Quên mật khẩu quản trị viên: một quản trị viên khác đặt lại được (mục 5, **Đặt lại mật
  khẩu**). Nếu đây là quản trị viên duy nhất thì không có cách đặt lại trong ứng dụng.

### Kết nối và lưu

- "Mất kết nối tạm thời, đang thử lại" — chờ. Các thao tác ghi bị khóa cho đến khi có kết nối.
- "Chưa làm mới được dữ liệu. Đang hiển thị lần tải gần nhất, bản nháp vẫn được giữ…" — tiếp tục
  làm việc; ứng dụng tự thử lại.
- "Còn thao tác chưa xác nhận kết quả" hoặc "Chưa xác nhận kết quả lưu" — bấm **Thử lại thao tác**
  hoặc **Tiếp tục thao tác**. Ứng dụng xác nhận lần lưu trước, không tạo bản ghi thứ hai.
- "Hồ sơ đã thay đổi", "Tài khoản đã thay đổi…", "Có bản cập nhật mới" — người khác vừa lưu. Đọc
  bản hiện tại rồi làm lại thay đổi của bạn.

### Tài khoản, công ty, vị trí, bộ tiêu chí

- "Đã đạt số tài khoản tối đa của cơ quan…" — đã có 100 tài khoản, kể cả tài khoản đã vô hiệu
  hóa. Vô hiệu hóa thêm không giải phóng chỗ. Dùng lại một tài khoản đã vô hiệu hóa: đổi tên hiển
  thị, đặt lại mật khẩu, kích hoạt lại.
- "Tên đăng nhập đã được dùng. Chọn tên đăng nhập khác." — đổi tên đăng nhập.
- "Công ty còn vị trí đang hoạt động. Lưu trữ từng vị trí của công ty trước, rồi lưu trữ công
  ty." — lưu trữ từng vị trí của công ty trước, rồi lưu trữ công ty.
- "Công ty đã từng có vị trí tuyển dụng (kể cả vị trí đã lưu trữ) nên không xóa được. Công ty như
  vậy chỉ lưu trữ được." — không còn dùng nữa thì lưu trữ công ty.
- "Cần khôi phục công ty trước khi khôi phục vị trí." — khôi phục công ty trước.
- "Nhập mã cấu hình chấm điểm dự kiến…" — điền ô **Mã cấu hình chấm điểm dự kiến**.
- "Tổng trọng số phải đúng 100; hệ thống không tự điều chỉnh." — sửa trọng số.
- "Nguồn hoặc JD thiếu, chưa duyệt hoặc không thuộc vị trí này." — duyệt JD và nguồn của vị trí,
  rồi chọn lại.
- "Các khoảng phải phủ đúng từ 1 đến 5, không chồng lấn hoặc bỏ trống ranh giới." — sửa các
  khoảng khuyến nghị.
- "Trợ lý soạn bộ tiêu chí chưa dùng được lúc này." — đọc lý do đi kèm và báo quản trị viên. Bạn
  vẫn soạn tay được.

### Ứng viên và CV

- "Chưa tạo được chính sách mặc định, nên chưa thêm được ứng viên." — quản trị viên bấm **Tạo
  hoặc gia hạn chính sách** ở **Cài đặt**.
- "Chưa lưu được. Chọn đủ chính sách và ngày hết hạn đồng ý…" — chọn đủ năm chính sách và hạn
  đồng ý trong vòng 7 ngày.
- "Chọn loại nguồn và xác nhận đồng ý, dữ liệu tổng hợp trước khi lưu." — chọn **Loại nguồn** và
  đánh dấu hai ô xác nhận.
- "Hồ sơ đã có tài liệu trùng nội dung. Hãy kiểm tra bản hiện có." — kiểm tra bản đã có; chỉ bấm
  **Lưu thêm phiên bản** khi thật cần.
- "Tệp PDF được mã hóa. Hãy chọn bản không đặt mật khẩu." — dùng bản không có mật khẩu.
- "Không tìm thấy chữ đọc được. Hãy chọn PDF có lớp văn bản." — dùng PDF xuất từ trình soạn thảo,
  không dùng ảnh chụp hay bản scan. Nếu không có, chấm tay và dùng **Có trong CV (tự xác nhận)**.
- "Tệp PDF có thể chứa liên kết, biểu mẫu hoặc nội dung tương tác…" — in CV ra Microsoft Print to
  PDF rồi tải bản mới.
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
- "Chỉ quản trị viên có quyền mở lại hồ sơ đã tuyển hoặc không tiếp tục, kèm lý do." — nhờ quản
  trị viên.
- "Nhập lý do chuyển giai đoạn." — nhập lý do khi quay lại giai đoạn trước.
- "Không đọc được chữ trong CV này. Mở hồ sơ để chấm tay hoặc tải bản PDF có chữ." — làm theo
  thông báo.
- "AI vẫn đang chạy một lượt cũ cho hồ sơ này…" — chờ rồi bấm **Thử lại**.
- "Lượt sàng lọc đã đủ số hồ sơ cho phép." — mở một lượt mới cho các CV còn lại.

### Màn hình đánh giá và AI

- "Chưa mở được màn hình đánh giá" kèm "Ứng viên đã được lưu trữ…" hoặc "…quyền hoặc đồng ý của
  ứng viên chưa có hiệu lực…" — khôi phục ứng viên, hoặc xem trạng thái đồng ý trong hồ sơ ứng
  viên.
- "Chưa có CV để xem" — tải CV ở mục **Tài liệu CV**. Bạn vẫn chấm được theo bộ tiêu chí.
- "Nhập lý do sửa đánh giá để lưu phiên bản mới." — điền **Lý do sửa đánh giá**.
- "Mức đã chọn cao hơn mức mà căn cứ cho phép…" — chọn thêm dữ kiện kinh nghiệm hoặc hạ mức.
- "Chỉ chấm mức 1–5 khi đã xác nhận căn cứ trong CV. Chưa có căn cứ thì để Chưa rõ." — chọn căn
  cứ hoặc để **Chưa rõ**.
- "Một dữ kiện được trích dẫn đã bị loại hoặc vừa được duyệt lại…" — tải lại rồi chọn lại căn cứ.
- "Đề xuất AI đã gắn không còn dùng được cho hồ sơ này nên đã được bỏ gắn…" — lưu lại không kèm
  đề xuất, hoặc chạy lại AI.
- "AI chưa khả dụng" — đọc lý do. Các lý do về tệp mô hình, chương trình chạy mô hình hay cấu hình
  là việc của quản trị viên. Trong lúc đó, chấm tay.
- "Chạy đề xuất AI không thành công" — đọc lý do. Thiếu RAM thì đóng bớt chương trình rồi bấm
  **Chạy lại**. CV quá dài thì chấm tay. Chưa có chữ CV thì bấm **Trích xuất dữ kiện** ở mục
  **Dữ kiện trong CV** rồi bấm **Chạy lại**.
- "Ổ đĩa không đủ chỗ cho mô hình…" (**Mô hình AI**) — giải phóng dung lượng rồi bấm lại.
- "Hugging Face không cho tải tệp này…" — nhập gói mô hình từ USB chuẩn bị trên máy khác.
- "Mất kết nối khi tải…" — bấm **Tải về** để tải tiếp từ chỗ đã dừng.
- "Tệp nhận được không khớp mã kiểm tra nên đã bị bỏ…" — bấm lại **Tải về**.
- "Thư mục này không có đủ hai tệp mô hình (đúng tên tệp)." hoặc "…không đúng kích thước, có thể
  chưa chép xong." — chép lại cả thư mục `CV-Manager-models` rồi bấm **Nhập**.
- "Ứng dụng đang dùng tệp mô hình cũ nên chưa thay được…" — đợi vài phút rồi thử lại.
- "Đang có một lần tải hoặc nhập khác chạy." — đợi lần đó xong, hoặc bấm **Dừng**.
- "Chưa có bản chữ của CV" khi chấm ẩn danh — tắt chấm ẩn danh để xem PDF.
- "Kết quả kiểm tra đã quá hạn giữ trong bộ nhớ; chạy lại kiểm tra." — chạy lại kiểm tra công
  bằng.

### Sao lưu và khôi phục

- "Không ghi được vào thư mục đã chọn…" — tạo thư mục trước, rồi gõ đủ đường dẫn, ví dụ
  `E:\Sao lưu CV Manager`.
- "Không lưu bản sao vào thư mục dữ liệu hay thư mục cài của ứng dụng…" — chọn thư mục khác, tốt
  nhất trên ổ đĩa khác.
- "Ổ đĩa đích không đủ chỗ trống để sao lưu…" — giải phóng dung lượng hoặc chọn ổ khác.
- "Ổ đĩa đích không giữ được quyền chỉ cho tài khoản này…" — chọn ổ đĩa khác.
- "Bản sao lưu vừa ghi đọc lại không khớp…" — ổ đích có thể lỗi; thử ổ khác.
- "Không sao lưu được cơ sở dữ liệu…" / "Kho tài liệu đang bận nên chưa sao lưu được…" — thử lại
  sau ít phút.
- "Thiếu một tệp hồ sơ trong kho tài liệu…" / "Một tệp hồ sơ trong kho tài liệu không khớp mã kiểm
  tra…" — gửi thư mục `logs` trong thư mục dữ liệu cho người phụ trách dự án.
- "Đang có một lần sao lưu hoặc khôi phục khác chạy…" — chờ lần đó xong.
- "Đã dừng sao lưu. Không có bản sao lưu nào được tạo…" — bấm **Sao lưu ngay** khi muốn làm lại.
- "Hãy mở ứng dụng một lần cho xong rồi sao lưu." / "Cơ sở dữ liệu của ứng dụng đã dừng…" — đóng
  và mở lại ứng dụng, rồi sao lưu.
- "Đang có một lần khôi phục chưa xong…" — đóng rồi mở lại ứng dụng, rồi sao lưu.
- "Không tìm thấy bản sao lưu trong thư mục này." — chọn thư mục chứa các thư mục `cv-backup-…`,
  hoặc chính một thư mục `cv-backup-…`.
- "Bản sao lưu bị hỏng hoặc thiếu tệp…" / "…định dạng mà phiên bản này không đọc được." — dùng bản
  sao lưu khác. Dữ liệu hiện tại không đổi.
- "Bản sao lưu do một phiên bản mới hơn của ứng dụng tạo…" — cài phiên bản đó rồi khôi phục.
- "Bản sao lưu thuộc một bản cài khác…" — chỉ khôi phục được trên đúng máy, tài khoản Windows và
  thư mục dữ liệu đã tạo ra nó.
- "Chưa khôi phục. Dữ liệu hiện tại không thay đổi." — bạn đã chọn **No** ở hộp hỏi.
- "Đang tải hoặc nhập mô hình AI…" — chờ xong, hoặc bấm **Dừng** ở phần **Mô hình AI**, rồi khôi
  phục.
- "Ổ chứa dữ liệu không đủ chỗ để khôi phục…" — giải phóng thêm dung lượng trên ổ chứa dữ liệu.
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
- "Chưa tạo được tệp CSV. Thử lại sau." — thử lại.
- "Chưa tạo được báo cáo. Thử lại." (khi in hoặc lưu PDF) — bấm lại **In hoặc lưu PDF**.
- "Chính sách xóa dữ liệu của hồ sơ không cho phép xóa lúc này." — chưa xóa được hồ sơ này.
- "Dữ liệu của ứng viên vừa thay đổi; tải lại rồi thử lại." — tải lại rồi xóa lại.

---

## 21. Giới hạn của phiên bản này

- Chỉ dùng cho dữ liệu tổng hợp. Không đưa hồ sơ ứng viên thật vào ứng dụng.
- AI chưa qua kiểm định độc lập. Mọi đề xuất phải được nhân viên kiểm tra.
- Chỉ đăng nhập được trên bản chạy trên máy này. Dữ liệu nằm trên máy và tài khoản Windows đã
  cài.
- Bộ cài không kèm mô hình AI. Quản trị viên tải hoặc nhập mô hình ở **Cài đặt** → **Mô hình
  AI**.
- Bản sao lưu không được mã hóa và chỉ khôi phục được trên đúng máy, tài khoản Windows và thư mục
  dữ liệu đã tạo ra nó. Ứng dụng không tự xóa bản sao lưu.
- Không tự khôi phục được mật khẩu khi quên; quản trị viên đặt lại mật khẩu cho tài khoản khác và
  người đó bắt buộc đổi mật khẩu ở lần đăng nhập tiếp theo (mục 5, **Đặt lại mật khẩu**). Mọi tài
  khoản đều tự đổi được mật khẩu khi nhớ mật khẩu hiện tại ở **Cài đặt** → **Phiên làm việc**.
- Không xóa được tài khoản, vị trí, JD hay phiên bản bộ tiêu chí; chỉ lưu trữ hoặc tạo phiên bản
  mới. Công ty chỉ xóa được khi chưa từng có vị trí nào.
- Tối đa 100 tài khoản, tính cả tài khoản đã vô hiệu hóa.
- Chưa có phân công hồ sơ cho nhân viên.
- Không sửa được hồ sơ ứng viên đã có CV. Sửa hồ sơ chưa có CV sẽ ẩn hồ sơ ứng tuyển, điểm chấm và
  đề xuất AI cũ.
- Đồng ý của ứng viên có hạn tối đa 7 ngày khi ghi nhận. Ứng dụng không tự xóa hồ sơ hết hạn;
  quản trị viên xóa từng hồ sơ.
- Hệ thống không tự gộp ứng viên trùng.
- CV phải là PDF có lớp chữ, tối đa 10 MB và 100 trang. Mỗi lô sàng lọc tối đa 100 CV.
- Tệp CSV ghi tên thật và không bị xóa khi xóa dữ liệu ứng viên.
