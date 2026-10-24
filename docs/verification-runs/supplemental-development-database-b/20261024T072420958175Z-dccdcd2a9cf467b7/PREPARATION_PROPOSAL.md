# Đề xuất chuẩn bị database phát triển sau B

Trạng thái: ĐỀ XUẤT, CHƯA THỰC HIỆN. Database hiện có được giữ nguyên.
B chưa chứng minh nâng cấp database có dữ liệu; Phase11 chưa được mở bằng kết quả này.

## Điều kiện còn thiếu

Để kiểm chứng nâng cấp có dữ liệu, cần một database hoặc bản sao lưu thuộc đúng dự
án, có schema ứng dụng, revision Alembic đã biết và dữ liệu có nguồn gốc được phép.
Phải xác minh quyền sở hữu, byte migration đã áp dụng, dữ liệu/lịch sử trước nâng
cấp, khả năng khôi phục và các thay đổi dự kiến. Không dùng database khác chỉ vì
cùng cụm hoặc tên tương tự. Dữ liệu mới tạo không thể được gọi là dữ liệu cũ.

Người dùng đã xác nhận không có cấu hình đích khác. Vì vậy lượt B hiện tại dừng ở
bằng chứng database trống, bảo toàn và khôi phục bản sao trống. Không thể bổ sung
chứng cứ nâng cấp có dữ liệu chỉ bằng cách đổi tên kết quả hoặc tạo dữ liệu giả.

## Phương án chuẩn bị cho các phase sau

1. Cung cấp một lượt chuẩn bị riêng để khởi tạo tiến bằng Alembic trên chính
   database trống hiện có. Kế hoạch phải pin source/head, kiểm tra lại danh tính,
   sao lưu trạng thái trống, giới hạn thao tác và vai trò migration. Không xóa,
   tạo lại, stamp hay sửa migration cũ. Lượt này cần được cho phép riêng trước
   khi thực hiện; B hiện tại không chạy lệnh khởi tạo.
2. Sau khi schema được xác minh, một bước riêng có quyền rõ ràng mới tạo bộ dữ liệu
   tổng hợp phục vụ phát triển. Ghi ngày tạo, nguồn, owner, purpose/consent, revision
   và danh sách fixture. Gọi đúng là baseline tổng hợp mới; không gọi đó là dữ
   liệu lịch sử có sẵn. Giữ AI chưa đạt và điểm chưa có ở trạng thái unavailable/null.
3. Kiểm chứng database/runtime/API và các quy tắc JSON/ngày/Unicode/quyền truy cập/
   revision/idempotency trên baseline mới, với nhật ký thô, reviewer và verifier
   theo chính sách nhóm. Bản sao lưu database vẫn không thay thế kiểm chứng khôi
   phục đầy đủ ứng dụng/tài liệu ở owner sau.
4. Nếu cần một phép thử nâng cấp có dữ liệu tái lập, lập fixture cách ly riêng tại
   revision tiền nhiệm đã pin, tạo dữ liệu tổng hợp có ngày riêng, rồi nâng cấp
   tiến và so sánh bảo toàn. Báo đúng là thử nghiệm nâng cấp tổng hợp mới; kết quả
   đó không chứng minh database phát triển từng có lịch sử cũ.
5. Cập nhật rõ điều kiện B/Phase11 bằng prompt hoặc sửa đổi được người dùng cung cấp:
   hoặc vẫn cần một baseline có dữ liệu phù hợp, hoặc chấp nhận một gate mới dành
   cho khởi tạo/baseline phát triển mới với phạm vi công khai. Chỉ sau khi các gate
   mới thực sự đạt, có review/verifier và bàn giao Git theo quyền đã cấp mới tiếp
   tục Phase11 bằng prompt riêng.

Đề xuất này không cấp quyền khởi tạo, seed, thay đổi gate, chạy Phase11 hoặc thao
tác Git. Bản sao lưu trống và globals của lượt B được giữ trong vùng riêng có bảo
vệ; vị trí và checksum nằm trong manifest riêng của lượt để dùng cho kế hoạch sau.
